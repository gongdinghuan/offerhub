import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { initPersonal } from '../lib/personal.mjs';
import { initCatalog } from '../lib/catalog.mjs';
import { boards, feedHealth, lastAttempt, refresh } from '../lib/feeds.mjs';
import { fromBoss, importBoss } from '../lib/import-boss.mjs';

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
  if (target.includes('smartrecruiters.com')) return Response.json({content:[],offset:0,totalFound:0});
  if (target.includes('rsj.sh.gov.cn')) return new Response('<ul class="list-date"><li><a href="/tzpgg_17408/20261118/t0035_1444802.html" title="上海国际问题研究院2026年冬季招聘">上海国际问题研究院2026年冬季招聘</a><span class="time">2026-11-19</span></li></ul>');
  if (target.includes('greenhouse')) {
    if (failing && target.includes(failing)) return { ok: false, status: 503 };
    const post = { id: 5288093008, title: 'Full-Stack Engineer', location: { name: 'Shanghai, China' }, absolute_url: 'https://job-boards.greenhouse.io/zennioptical/jobs/5288093008' };
    return { ok: true, json: async () => ({ jobs: [post], meta: { total: 1 } }) };
  }
  return { ok: true, json: async () => [] };
};

test('one refresh walks every board, logs each outcome and exposes per-board health', async t => {
  const db = database(t);
  assert.deepEqual(boards(), ['zennioptical', 'scopely', 'veeva', 'bosch-cn', 'sh-public']);
  const results = await refresh(db, '', fetcher());
  assert.deepEqual(results.map(row => row.board), boards());
  assert.ok(results.every(row => !row.error));
  assert.equal(db.prepare('SELECT count(*) AS n FROM catalog_runs').get().n, boards().length);
  assert.ok(lastAttempt(db));
  const health = feedHealth(db);
  assert.deepEqual(health.filter(row => !row.automatic).map(row => row.board), ['boss', 'partner-reviews']);
  assert.ok(health.filter(row => row.automatic).every(row => row.lastSuccessAt && row.lastError === null));
  assert.equal(health.find(row => row.board === 'boss').lastSuccessAt, null);
});

test('BOSS 薪资保留原文，月薪范围正确处理千、万和额外发薪月数', () => {
  const examples = [
    ['8千-1.2万',8000,12000], ['1-2万',10000,20000], ['15-25K·14薪',15000,25000],
    ['8000-12000元/月',8000,12000], ['200-300元/天',null,null], ['12-8K',null,null]
  ];
  for (const [salary,min,max] of examples) {
    const [job] = fromBoss([{jobId:'some-job',jobName:'工程师',salary}]);
    assert.deepEqual([job.salary,job.salaryMin,job.salaryMax],[salary,min,max]);
  }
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
  await refresh(db, 'scopely', fetcher());
  assert.equal(feedHealth(db).find(row => row.board === 'scopely').lastError, null);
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
  assert.equal(lastAttempt(db), null, 'an imported snapshot cannot suppress a missed automatic refresh');
});

test('freshness follows the last successful check and a retry only reads the requested boards', async t => {
  const db = database(t);
  const record = db.prepare('INSERT INTO catalog_runs(feed,checked_at,result) VALUES(?,?,?)');
  record.run('scopely','2026-11-28T11:59:00.000Z','{}');
  record.run('scopely','2026-11-29T11:59:00.000Z','失败：HTTP 503');
  record.run('zennioptical','2026-11-29T11:00:00.000Z','{}');
  record.run('boss','2026-11-01T00:00:00.000Z','{}');
  const states = Object.fromEntries(feedHealth(db,Date.parse('2026-11-29T12:00:00Z')).map(row=>[row.board,row.freshness]));
  assert.deepEqual([states.scopely,states.zennioptical,states.boss,states.veeva],['overdue','recent','manual','never']);
  assert.deepEqual((await refresh(db,['veeva','veeva'],fetcher())).map(row=>row.board),['veeva']);
});
