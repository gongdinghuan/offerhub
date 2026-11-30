import { archiveObservations } from './history.mjs';

// Manual files may arrive out of order and may contain disjoint sets of items.
// Persist the capture time per source identity, including still-pending duplicates.
export function snapshotWriter(db, feed, capturedAt, receivedAt) {
  db.exec(`CREATE TABLE IF NOT EXISTS snapshot_watermarks (
    feed TEXT NOT NULL, external_id TEXT NOT NULL, captured_at TEXT NOT NULL,
    PRIMARY KEY(feed, external_id)
  ) WITHOUT ROWID`);
  const marker = 'snapshot-watermarks-v1-' + feed;
  if (!db.prepare('SELECT 1 FROM catalog_meta WHERE name=?').get(marker)) {
    const beforeImport = Date.parse(receivedAt) - 1;
    const latestRun = db.prepare("SELECT max(checked_at) AS t FROM catalog_runs WHERE feed=? AND result LIKE '{%'").get(feed).t;
    const seed = db.prepare('INSERT OR IGNORE INTO snapshot_watermarks VALUES(?,?,?)');
    if (feed === 'partner-reviews') {
      for (const row of db.prepare("SELECT id FROM reviews WHERE owner IS NULL AND json_extract(data,'$.sourceId') IS NOT NULL").all()) {
        seed.run(feed, row.id, latestRun || new Date(beforeImport).toISOString());
      }
    } else {
      const sources = db.prepare("SELECT data FROM job_sources WHERE id GLOB 'boss-*'").all().map(r => JSON.parse(r.data));
      for (const row of db.prepare("SELECT data FROM duplicate_candidates WHERE incoming GLOB 'boss-*'").all()) {
        sources.push(...JSON.parse(row.data).sources.filter(s => s.id.startsWith('boss-')));
      }
      const lastOnDay = db.prepare("SELECT max(checked_at) AS t FROM catalog_runs WHERE feed='boss' AND checked_at >= ? AND checked_at < ? AND result LIKE '{%'");
      for (const source of sources) {
        const stamp = source.checkedAt;
        let time = Date.parse(stamp);
        if (/^\d{4}-\d{2}-\d{2}$/.test(stamp)) {
          const run = lastOnDay.get(stamp, stamp + 'Z').t;
          time = run ? Date.parse(run) : Math.min(Date.parse(stamp + 'T23:59:59.999Z'), beforeImport);
        }
        seed.run(feed, source.id, Number.isFinite(time) ? new Date(time).toISOString() : latestRun || new Date(beforeImport).toISOString());
      }
    }
    db.prepare('INSERT INTO catalog_meta(name) VALUES(?)').run(marker);
  }
  let when = receivedAt;
  if (capturedAt !== undefined) {
    const match = typeof capturedAt === 'string' && /^(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(capturedAt);
    const day = match && new Date(match[1] + 'T00:00:00Z');
    const stamp = Date.parse(capturedAt);
    if (!day || !Number.isFinite(+day) || day.toISOString().slice(0,10) !== match[1] || !Number.isFinite(stamp) || stamp > Date.parse(receivedAt)) {
      throw Object.assign(new Error('capturedAt 必须是含时区且不晚于当前时间的 ISO 日期时间'), {status:400});
    }
    when = new Date(stamp).toISOString();
  } else {
    // A second legacy upload in the same millisecond is a separate observation.
    const latest = db.prepare("SELECT max(checked_at) AS t FROM catalog_runs WHERE feed=? AND result LIKE '{%'").get(feed).t;
    if (latest && latest >= when) when = new Date(Date.parse(latest) + 1).toISOString();
  }
  const read = db.prepare('SELECT captured_at FROM snapshot_watermarks WHERE feed=? AND external_id=?');
  const upsert = db.prepare(`INSERT INTO snapshot_watermarks VALUES(?,?,?)
    ON CONFLICT(feed,external_id) DO UPDATE SET captured_at=excluded.captured_at`);
  return {
    when,
    archive(rows) { archiveObservations(db,feed,when,rows); },
    advance(id, counts) {
      const latest = read.get(feed,id)?.captured_at;
      if (latest > when) {
        counts.archivedOnly = (counts.archivedOnly || 0) + 1;
        return false;
      }
      if (latest === when) {
        counts.unchanged++;
        return false;
      }
      upsert.run(feed,id,when);
      return true;
    },
  };
}
