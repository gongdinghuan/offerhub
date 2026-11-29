import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { initPersonal } from '../lib/personal.mjs';
import { initCatalog } from '../lib/catalog.mjs';
import { boards, feedHealth, lastAttempt, refresh } from '../lib/feeds.mjs';
import { importBoss } from '../lib/import-boss.mjs';

function database(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  initPersonal(db);
  initCatalog(db);
  return db;
}
// A stand-in for the public board APIs: Greenhouse answers with one posting, Lever with an empty page,
// and a chosen board can be made to fail.
const fetcher = (failing = '', gate = null) => async url => {
  if (gate) await gate;
  const target = String(url);
  if (target.includes('greenhouse')) {
    if (failing && target.includes(failing)) return { ok: false, status: 503 };
    const post = { id: 5288093008, title: 'Full-Stack Engineer', location: { name: 'Shanghai, China' }, absolute_url: 'https://job-boards.greenhouse.io/zennioptical/jobs/5288093008' };
    return { ok: true, json: async () => ({ jobs: [post], meta: { total: 1 } }) };
  }
  return { ok: true, json: async () => [] };
};

test('one refresh walks every board, logs each outcome and exposes per-board health', async t => {
  const db = database(t);
  assert.deepEqual(boards(), ['zennioptical', 'scopely', 'veeva']);
  const results = await refresh(db, '', fetcher());
  assert.deepEqual(results.map(row => row.board), boards());
  assert.ok(results.every(row => !row.error));
  assert.equal(db.prepare('SELECT count(*) AS n FROM catalog_runs').get().n, 3);
  assert.ok(lastAttempt(db));
  const health = feedHealth(db);
  assert.equal(health.length, 4, 'the snapshot platform is listed beside the automatic boards');
  assert.ok(health.filter(row => row.automatic).every(row => row.lastSuccessAt && row.lastError === null));
  assert.deepEqual([health[3].board, health[3].automatic, health[3].lastSuccessAt], ['boss', false, null]);
});

test('a failing board is reported with its reason while the others still succeed', async t => {
  const db = database(t);
  const results = await refresh(db, '', fetcher('scopely'));
  assert.match(results.find(row => row.board === 'scopely').error, /503/);
  assert.equal(results.filter(row => row.error).length, 1);
  const health = Object.fromEntries(feedHealth(db).map(row => [row.board, row]));
  assert.equal(health.scopely.lastSuccessAt, null);
  assert.match(health.scopely.lastError, /HTTP 503/);
  assert.ok(health.scopely.lastAttemptAt, 'the failed attempt is still an attempt');
  assert.ok(health.zennioptical.lastSuccessAt);
});

test('an unknown board is refused and two refreshes never run at once', async t => {
  const db = database(t);
  await assert.rejects(refresh(db, 'nobody', fetcher()), error => error.status === 400 && /未配置/.test(error.message));
  let open;
  const gate = new Promise(resolve => { open = resolve; });
  const slow = refresh(db, 'zennioptical', fetcher('', gate));
  await assert.rejects(refresh(db, '', fetcher()), error => error.status === 409 && /正在进行/.test(error.message));
  open();
  await slow;
  assert.equal((await refresh(db, 'veeva', fetcher()))[0].board, 'veeva', 'the guard is released afterwards');
});

test('a platform snapshot is logged like a feed run so its last import time is visible', t => {
  const db = database(t);
  importBoss(db, [{ jobId: 'run0000001', jobName: '销售专员', companyName: '样本公司', location: '金华·义乌市', salary: '8-12K', tags: [] }]);
  const boss = feedHealth(db).find(row => row.board === 'boss');
  assert.ok(boss.lastSuccessAt, 'the snapshot counts as a successful run');
  assert.equal(boss.automatic, false);
  assert.ok(lastAttempt(db));
});
