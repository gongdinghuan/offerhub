import { feeds, syncGreenhouse } from './import-greenhouse.mjs';
import { syncVeeva } from './import-lever.mjs';

// Boards the server can fetch by itself. Platform snapshots pasted in the console (BOSS 直聘)
// arrive by a different road and are only recorded in the same run log.
export const boards = () => [...Object.keys(feeds), 'veeva'];
export const snapshotFeeds = ['boss'];
let active = false;

// Feeds are fetched in sequence so that one slow board does not hide the outcome of the others.
// The daily schedule and the console both come through here, so two refreshes never overlap.
export async function refresh(db, board = '', fetcher = fetch) {
  if (active) throw Object.assign(new Error('已有一次刷新正在进行，请稍后再试'), { status: 409 });
  if (board && !boards().includes(board)) throw Object.assign(new Error('未配置的企业招聘板'), { status: 400 });
  active = true;
  const results = [];
  try {
    for (const name of board ? [board] : boards()) {
      try { results.push({ board: name, ...await (name === 'veeva' ? syncVeeva(db, fetcher) : syncGreenhouse(db, name, fetcher)) }); }
      catch (error) { results.push({ board: name, error: error.message }); }
    }
  } finally { active = false; }
  return results;
}

export function recordSnapshot(db, feed, counts, checkedAt = new Date().toISOString()) {
  db.prepare('INSERT INTO catalog_runs(feed,checked_at,result) VALUES(?,?,?)').run(feed, checkedAt, JSON.stringify(counts));
}

// Per-feed health from the run log: the newest success, the newest attempt and the latest failure text.
export function feedHealth(db) {
  return [...boards(), ...snapshotFeeds].map(board => ({
    board,
    automatic: boards().includes(board),
    lastSuccessAt: db.prepare("SELECT max(checked_at) AS t FROM catalog_runs WHERE feed=? AND result LIKE '{%'").get(board).t || null,
    lastAttemptAt: db.prepare('SELECT max(checked_at) AS t FROM catalog_runs WHERE feed=?').get(board).t || null,
    lastError: db.prepare("SELECT result AS r FROM catalog_runs WHERE feed=? AND result LIKE '失败%' ORDER BY id DESC LIMIT 1").get(board)?.r.slice(3) || null,
  }));
}

// The newest attempt of any kind; the schedule uses it to notice a day that passed without a run.
export function lastAttempt(db) {
  return db.prepare('SELECT max(checked_at) AS t FROM catalog_runs').get().t || null;
}
