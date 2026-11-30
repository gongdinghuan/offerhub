import { mergeCandidate, moderate, recordChange } from './catalog.mjs';
import { boards, refresh, feedHealth } from './feeds.mjs';
import { importBoss } from './import-boss.mjs';
import { importPartnerReviews } from './import-reviews.mjs';
import { listPartitions } from './history.mjs';

const json = row => JSON.parse(row.data);
const brief = job => job && { id: job.id, title: job.title, company: job.company, city: job.city, type: job.type, demo: Boolean(job.demo) };
const invalid = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
const listLimit = 100;

export function adminState(db, schedule = null, queue = '', requestedPage = 1) {
  const count = (sql, ...args) => db.prepare(sql).get(...args).n;
  const jobOf = id => { const row = db.prepare('SELECT data FROM jobs WHERE id=?').get(id); return row ? brief(json(row)) : null; };
  const field = name => `json_extract(data,'$.${name}')`;
  const counts = {
      jobs: count('SELECT count(*) AS n FROM jobs'),
      openSources: count(`SELECT count(*) AS n FROM job_sources WHERE ${field('status')}='open'`),
      closedSources: count(`SELECT count(*) AS n FROM job_sources WHERE ${field('status')}='closed'`),
      failingSources: count(`SELECT count(*) AS n FROM job_sources WHERE ${field('checkError')}<>''`),
      pendingReviews: count("SELECT count(*) AS n FROM reviews WHERE status='pending'"),
      reports: count('SELECT count(*) AS n FROM source_reports WHERE resolved=0'),
      duplicates: count('SELECT count(*) AS n FROM duplicate_candidates'),
      users: count('SELECT count(*) AS n FROM users'),
  };
  const queueCount = { reviews: counts.pendingReviews, duplicates: counts.duplicates, reports: counts.reports };
  const total = Object.hasOwn(queueCount, queue) ? queueCount[queue] : 0;
  const pages = Math.max(1, Math.ceil(total / listLimit));
  const page = Number.isSafeInteger(requestedPage) ? Math.max(1, Math.min(pages, requestedPage)) : 1;
  const offset = key => key === queue ? (page - 1) * listLimit : 0;
  return {
    counts,
    pagination: { page, pages, limit: listLimit },
    boards: boards(),
    ...(queue === 'feeds' ? {partitions:listPartitions(db)} : {}),
    health: feedHealth(db),
    schedule,
    runs: db.prepare('SELECT feed, checked_at AS checkedAt, result FROM catalog_runs ORDER BY id DESC LIMIT 30').all(),
    failing: db.prepare(`SELECT id, job_id AS jobId, ${field('name')} AS name, ${field('checkError')} AS error,
      ${field('attemptedAt')} AS attemptedAt, ${field('checkedAt')} AS checkedAt FROM job_sources
      WHERE ${field('checkError')}<>'' ORDER BY id DESC LIMIT 50`).all().map(row => ({ ...row, job: jobOf(row.jobId) })),
    pendingReviews: db.prepare(`SELECT id, job_id AS jobId, ${field('type')} AS type, ${field('date')} AS date,
      ${field('body')} AS body, ${field('rounds')} AS rounds, ${field('takeHome')} AS takeHome, ${field('responseDays')} AS responseDays,
      ${field('source')} AS source, ${field('sourceUrl')} AS sourceUrl
      FROM reviews WHERE status='pending' ORDER BY rowid LIMIT ? OFFSET ?`).all(listLimit, offset('reviews')).map(row => ({ ...row, job: jobOf(row.jobId) })),
    duplicates: db.prepare('SELECT incoming,target,data FROM duplicate_candidates ORDER BY rowid LIMIT ? OFFSET ?').all(listLimit, offset('duplicates'))
      .map(row => {
        const job = json(row);
        const channels = (job.sources || []).map(({name, url}) => ({name, url}));
        return { incoming: row.incoming, target: jobOf(row.target), candidate: brief(job), sources: channels.length, channels };
      }),
    reports: db.prepare(`SELECT r.id, r.reason, r.created_at AS createdAt, s.job_id AS jobId, s.id AS sourceId,
      json_extract(s.data,'$.name') AS sourceName FROM source_reports r JOIN job_sources s ON s.id=r.source_id
      WHERE r.resolved=0 ORDER BY r.id LIMIT ? OFFSET ?`).all(listLimit, offset('reports')).map(row => ({ ...row, job: jobOf(row.jobId) })),
    // The correction form lists public jobs with their current values so the editor sees what is being replaced.
    publicJobs: db.prepare("SELECT data FROM jobs WHERE json_extract(data,'$.type')='public' ORDER BY rowid").all()
      .map(json).map(job => ({ ...brief(job), deadline: job.deadline, publicInfo: job.publicInfo })),
  };
}

export async function handleAdmin(req, res, { db, user, pathname, readJson, send, schedule }) {
  if (!pathname.startsWith('/api/admin/')) return false;
  const answer = (code, value) => { send(res, code, value); return true; };
  if (!user) return answer(401, { error: '请先登录' });
  if (!user.admin) return answer(403, { error: '需要管理员权限' });
  const query = new URL(req.url, 'http://localhost').searchParams;
  const state = () => adminState(db, schedule?.() ?? null, query.get('queue'), Number(query.get('page') || 1));
  if (req.method === 'GET' && pathname === '/api/admin/state') return answer(200, state());
  const key = req.method + ' ' + pathname;
  if (!['POST /api/admin/reviews', 'POST /api/admin/duplicates', 'POST /api/admin/reports', 'POST /api/admin/changes',
    'POST /api/admin/import', 'POST /api/admin/sync'].includes(key)) return answer(404, { error: '找不到该后台接口' });
  const body = await readJson(req);
  if (!body || typeof body !== 'object' || Array.isArray(body)) invalid('提交内容无效');
  try {
    if (key === 'POST /api/admin/reviews') moderate(db, String(body.id), body.status);
    else if (key === 'POST /api/admin/duplicates') mergeCandidate(db, String(body.incoming), body.decision);
    else if (key === 'POST /api/admin/reports') {
      if (!db.prepare('UPDATE source_reports SET resolved=1 WHERE id=? AND resolved=0').run(Number(body.id)).changes) invalid('没有该待处理反馈', 404);
    } else if (key === 'POST /api/admin/changes') recordChange(db, String(body.jobId), body.change || {}, body.patch || {});
    else if (key === 'POST /api/admin/import') {
      let counts;
      if (body.platform === 'boss') counts = importBoss(db, body.snapshot ?? body.jobs);
      else if (body.platform === 'partner-reviews') counts = importPartnerReviews(db, body.snapshot);
      else invalid('暂不支持该平台的快照');
      return answer(200, { ok: true, counts, state: state() });
    } else if (key === 'POST /api/admin/sync') {
      // refresh() refuses an unknown board and a run already in flight with a status of its own.
      return answer(200, { ok: true, results: await refresh(db, body.board || ''), state: state() });
    }
  } catch (error) {
    // Operator input problems are reported as they are written; anything else is still logged.
    if (!error.status) console.error(error);
    return answer(error.status || 400, { error: error.message });
  }
  return answer(200, { ok: true, state: state() });
}
