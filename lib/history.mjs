import { createHash } from 'node:crypto';

const shanghaiOffset = 8 * 3600000;
const monthPattern = /^\d{4}-(?:0[1-9]|1[0-2])$/;

function partitionName(month) {
  if (typeof month !== 'string' || !monthPattern.test(month)) throw new Error('分片月份应为 YYYY-MM');
  // This validated value is the only dynamic identifier interpolated into SQL.
  return 'crawl_observations_' + month.replace('-', '');
}

function observationTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
    throw new Error('采集时间应为带时区的 ISO 日期和时间');
  }
  const instant = Date.parse(value);
  const day = new Date(value.slice(0,10) + 'T00:00:00Z');
  if (!Number.isFinite(instant) || !Number.isFinite(day.getTime()) || day.toISOString().slice(0,10) !== value.slice(0,10)) {
    throw new Error('采集时间无效');
  }
  return {observedAt:new Date(instant).toISOString(), month:new Date(instant + shanghaiOffset).toISOString().slice(0,7)};
}

export function initHistory(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS crawl_partitions (
      month TEXT PRIMARY KEY, observations INTEGER NOT NULL CHECK(observations >= 0)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS crawl_payloads (
      hash BLOB PRIMARY KEY, body TEXT NOT NULL
    ) WITHOUT ROWID;
  `);
}

function ensurePartition(db, month) {
  const table = partitionName(month);
  db.exec(`
    CREATE TABLE IF NOT EXISTS ${table} (
      feed TEXT NOT NULL, record_id TEXT NOT NULL, kind TEXT NOT NULL, observed_at TEXT NOT NULL,
      payload BLOB NOT NULL REFERENCES crawl_payloads(hash),
      PRIMARY KEY(feed,record_id,kind,observed_at)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS ${table}_time ON ${table}(observed_at DESC,feed,record_id,kind);
    CREATE INDEX IF NOT EXISTS ${table}_feed_time ON ${table}(feed,observed_at DESC,record_id,kind);
  `);
  return table;
}

// Serialize source timestamps equal to the observation time by reference. The
// separate index list distinguishes an omitted field from a real timestamp.
function encodePayload(data, observedAt) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('历史记录缺少 JSON 对象正文');
  const folded = [];
  let body = data;
  if (Array.isArray(data.sources)) {
    body = {...data, sources:data.sources.map((source, index) => {
      if (source?.checkedAt !== observedAt) return source;
      folded.push(index);
      const {checkedAt, ...rest} = source;
      return rest;
    })};
  }
  return JSON.stringify([folded, body], (_, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
}

// The caller owns the write transaction, which includes current catalog rows,
// run status and this immutable history. Replay keeps the first observation at
// a given feed/id/kind/instant. An empty batch creates no monthly partition.
export function archiveObservations(db, feed, when, rows) {
  if (typeof feed !== 'string' || !feed.trim()) throw new Error('缺少采集来源');
  const {observedAt, month} = observationTime(when);
  let insertObservation;
  let findObservation;
  let inserted = 0;
  const saveBody = db.prepare('INSERT INTO crawl_payloads(hash,body) VALUES(?,?) ON CONFLICT(hash) DO NOTHING');
  for (const row of rows) {
    if (typeof row?.id !== 'string' || !row.id.trim() || typeof row.kind !== 'string' || !row.kind.trim()) {
      throw new Error('历史记录缺少编号或类型');
    }
    if (!insertObservation) {
      const table = ensurePartition(db, month);
      findObservation = db.prepare(`SELECT 1 FROM ${table} WHERE feed=? AND record_id=? AND kind=? AND observed_at=?`);
      insertObservation = db.prepare(`INSERT INTO ${table}(feed,record_id,kind,observed_at,payload) VALUES(?,?,?,?,?)`);
    }
    if (findObservation.get(feed, row.id, row.kind, observedAt)) continue;
    const body = encodePayload(row.data, observedAt);
    const hash = createHash('sha256').update(body).digest();
    saveBody.run(hash, body);
    insertObservation.run(feed, row.id, row.kind, observedAt, hash);
    inserted++;
  }
  if (inserted) {
    db.prepare(`INSERT INTO crawl_partitions(month,observations) VALUES(?,?)
      ON CONFLICT(month) DO UPDATE SET observations=observations+excluded.observations`).run(month,inserted);
  }
  return inserted;
}

export function listPartitions(db) {
  return db.prepare('SELECT month,observations FROM crawl_partitions ORDER BY month DESC').all().map(row => ({...row}));
}

// Reads exactly one physical partition. Optional filters use bound parameters.
export function readHistory(db, {month, feed, id, limit = 100}) {
  const table = partitionName(month);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) throw new Error('查询条数应为 1 至 1000 的整数');
  if (!db.prepare('SELECT 1 FROM crawl_partitions WHERE month=?').get(month)) return [];
  const clauses = [];
  const bindings = [];
  for (const [column, value] of [['feed',feed],['record_id',id]]) {
    if (value === undefined || value === null) continue;
    if (typeof value !== 'string' || !value.trim()) throw new Error('查询条件应为非空文本');
    clauses.push('o.' + column + '=?');
    bindings.push(value);
  }
  const where = clauses.length ? 'WHERE ' + clauses.join(' AND ') : '';
  const rows = db.prepare(`SELECT o.feed,o.record_id AS id,o.kind,o.observed_at AS observedAt,p.body
    FROM ${table} o JOIN crawl_payloads p ON p.hash=o.payload ${where}
    ORDER BY o.observed_at DESC,o.feed,o.record_id,o.kind LIMIT ?`).all(...bindings,limit);
  return rows.map(({body,...meta}) => {
    const [folded,data] = JSON.parse(body);
    for (const index of folded) data.sources[index].checkedAt = meta.observedAt;
    return {...meta,data};
  });
}
