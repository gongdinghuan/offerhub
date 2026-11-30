import { feeds, syncGreenhouse } from './import-greenhouse.mjs';
import { syncVeeva } from './import-lever.mjs';
import { syncBosch } from './import-smartrecruiters.mjs';
import { syncPublic } from './import-public.mjs';

// Boards the server can fetch by itself. Platform snapshots pasted in the console (BOSS 直聘)
// arrive by a different road and are only recorded in the same run log.
const sources = new Map(Object.keys(feeds).map(name => [name, (db, fetcher) => syncGreenhouse(db, name, fetcher)]));
sources.set('veeva', syncVeeva);
sources.set('bosch-cn', syncBosch);
sources.set('sh-public', syncPublic);
export const boards = () => [...sources.keys()];
export const snapshotFeeds = ['boss', 'partner-reviews'];
let active = false;

// Feeds are fetched in sequence so that one slow board does not hide the outcome of the others.
// The daily schedule and the console both come through here, so two refreshes never overlap.
export async function refresh(db, board = '', fetcher = fetch) {
  if (active) throw Object.assign(new Error('已有一次刷新正在进行，请稍后再试'), { status: 409 });
  const selected = Array.isArray(board) ? [...new Set(board)] : board ? [board] : boards();
  if (selected.some(name => !sources.has(name))) throw Object.assign(new Error('未配置的数据来源'), { status: 400 });
  active = true;
  const results = [];
  try {
    for (const name of selected) {
      try { results.push({ board: name, ...await sources.get(name)(db, fetcher) }); }
      catch (error) { results.push({ board: name, error: error.message }); }
    }
  } finally { active = false; }
  return results;
}

// Per-feed health from the run log: the newest success, the newest attempt and the latest failure text.
export function feedHealth(db, now = Date.now()) {
  const latest = db.prepare('SELECT checked_at,result FROM catalog_runs WHERE feed=? ORDER BY checked_at DESC,id DESC LIMIT 1');
  const success = db.prepare("SELECT max(checked_at) AS t FROM catalog_runs WHERE feed=? AND result LIKE '{%'");
  return [...boards(), ...snapshotFeeds].map(board => {
    const run = latest.get(board);
    const lastSuccessAt = success.get(board).t;
    const automatic = sources.has(board);
    const age = now - Date.parse(lastSuccessAt);
    const freshness = !lastSuccessAt ? 'never' : !automatic ? 'manual' : age >= 86400000 ? 'overdue' : 'recent';
    return { board, automatic, lastSuccessAt, freshness,
      lastAttemptAt: run?.checked_at ?? null, lastError: run?.result.startsWith('失败：') ? run.result.slice(3) : null };
  });
}

// At startup a manual snapshot or a single board refresh cannot stand in for the other boards.
export function lastAttempt(db) {
  const lookup = db.prepare('SELECT max(checked_at) AS t FROM catalog_runs WHERE feed=?');
  const times = boards().map(board => lookup.get(board).t);
  return times.includes(null) ? null : times.sort()[0];
}
