import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { getCatalog, initCatalog } from '../lib/catalog.mjs';
import { initPersonal, currentUser, setAdmin } from '../lib/personal.mjs';
import { handleAdmin } from '../lib/admin.mjs';
import { fromBoss, importBoss } from '../lib/import-boss.mjs';

// The console reads every table, so these tests run against the full schema rather than a trimmed one.
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('PRAGMA foreign_keys=ON');
  initPersonal(db);
  initCatalog(db);
  const account = (name, admin) => Number(db.prepare('INSERT INTO users(name,name_key,salt,password_hash,is_admin) VALUES (?,?,?,?,?)')
    .run(name, name.toLowerCase(), 'salt', 'hash', Number(admin)).lastInsertRowid);
  account('管理员', true);
  account('普通人', false);
  const users = { admin: { id: 1, name: '管理员', admin: true }, member: { id: 2, name: '普通人', admin: false }, guest: null };
  const call = async (method, path, who, body) => {
    let result;
    const req = { method, url: path, headers: {} };
    try {
      await handleAdmin(req, {}, { db, user: users[who], pathname: new URL(path, 'http://localhost').pathname, readJson: () => body, send: (_, status, data) => { result = { status, data }; } });
    } catch (error) { if (!error.status) throw error; result = { status: error.status, data: { error: error.message } }; }
    return result;
  };
  return { db, account, call };
}

const snapshot = [
  { jobId: 'abc123DEF-_x', jobName: '外贸业务员', salary: '6-11K', companyName: '迈兹', location: '金华·义乌市·佛堂镇', experience: '经验不限', degree: '大专', tags: ['经验不限', '大专', '英语', '接受无外贸销售经验'] },
  { jobId: 'second0000000', jobName: '捏捏包装员', salary: '', companyName: '南栀电子商务', location: '金华·义乌市·北苑', experience: '经验不限', degree: '学历不限', tags: ['经验不限', '学历不限', '长白班', '包吃住'] },
  { jobId: 'bad entry!', jobName: '编号不合法', companyName: 'x', location: '', tags: [] },
  null,
];

test('the console is closed to guests and ordinary accounts on every route', async t => {
  const { call, db } = fixture(t);
  assert.equal((await call('GET', '/api/admin/state', 'guest')).status, 401);
  assert.equal((await call('GET', '/api/admin/state', 'member')).status, 403);
  assert.equal((await call('POST', '/api/admin/reviews', 'member', { id: 'x', status: 'published' })).status, 403);
  assert.equal((await call('GET', '/api/admin/state', 'admin')).status, 200);
  assert.equal((await call('POST', '/api/admin/unknown', 'admin', {})).status, 404);
  // Through a real session: promotion and revocation are read per request, so no re-login is involved.
  const token = 'a'.repeat(64);
  db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(createHash('sha256').update(token).digest('hex'), 2, Date.now() + 60000);
  const request = { headers: { cookie: 'oh_session=' + token } };
  assert.equal(currentUser(request, db).admin, false);
  assert.equal(setAdmin(db, ' 普通人 ', true), true);
  assert.equal(currentUser(request, db).admin, true);
  setAdmin(db, '普通人', false);
  assert.equal(currentUser(request, db).admin, false, 'revoking takes effect without a new session');
  assert.throws(() => setAdmin(db, '不存在的人', true), /没有该用户/);
});

test('review moderation, duplicate resolution and report handling come back in the same state', async t => {
  const { db, call } = fixture(t);
  db.prepare(`INSERT INTO reviews VALUES ('r1','analyst',7,'pending','{"id":"r1","type":"面试","body":"两轮面试","date":"2026-11-01"}')`).run();
  db.prepare("INSERT INTO source_reports(source_id,user_id,reason,created_at) VALUES ('demo-analyst-feed',2,'链接失效','2026-11-29')").run();
  let state = (await call('GET', '/api/admin/state', 'admin')).data;
  assert.equal(state.counts.pendingReviews, 1);
  assert.equal(state.pendingReviews[0].job.title, '商业数据分析师');
  assert.equal(state.reports[0].sourceName, '合作职位库');
  assert.equal((await call('POST', '/api/admin/reviews', 'admin', { id: 'r1', status: 'maybe' })).status, 400);
  state = (await call('POST', '/api/admin/reviews', 'admin', { id: 'r1', status: 'published' })).data.state;
  assert.equal(state.counts.pendingReviews, 0);
  assert.ok(getCatalog(db).reviews.some(review => review.id === 'r1'));
  state = (await call('POST', '/api/admin/reports', 'admin', { id: 1 })).data.state;
  assert.equal(state.counts.reports, 0);
  assert.equal((await call('POST', '/api/admin/reports', 'admin', { id: 1 })).status, 404, 'a report can only be handled once');

  const original = getCatalog(db).jobs.find(job => job.id === 'product');
  const incoming = { ...original, id: 'partner-product', sources: [{ ...original.sources[0], id: 'partner-product-new' }] };
  db.prepare('INSERT INTO duplicate_candidates VALUES (?,?,?)').run('partner-product', 'product', JSON.stringify(incoming));
  state = (await call('GET', '/api/admin/state', 'admin')).data;
  assert.equal(state.duplicates[0].target.title, '高级产品经理');
  assert.equal(state.duplicates[0].candidate.company, '弧光科技');
  state = (await call('POST', '/api/admin/duplicates', 'admin', { incoming: 'partner-product', decision: 'merge' })).data.state;
  assert.equal(state.counts.duplicates, 0);
  assert.equal(getCatalog(db).jobs.find(job => job.id === 'product').sources.length, 3);
});

test('a public correction filed from the console keeps the old values and notifies savers once', async t => {
  const { db, call } = fixture(t);
  const id = 'siis-2026-ai';
  db.prepare('INSERT INTO tracks(user_id,job_id,saved,remind_at,remind_kind,updated_at) VALUES (2,?,1,?,?,?)').run(id, '2026-12-04', 'deadline', '2026-11-29');
  db.prepare('INSERT INTO tracks(user_id,job_id,saved,remind_at,remind_kind,updated_at) VALUES (1,?,1,?,?,?)').run('siis-2026-sea', '2026-12-04', 'deadline', '2026-11-29');
  const change = { id: 'supplement-01', date: '2026-11-30', body: '专业与截止日期调整' };
  assert.equal((await call('POST', '/api/admin/changes', 'admin', { jobId: 'missing', change, patch: {} })).status, 404);
  assert.equal((await call('POST', '/api/admin/changes', 'admin', { jobId: id, change: { ...change, date: '2026-13-40' }, patch: {} })).status, 400);
  assert.equal((await call('POST', '/api/admin/changes', 'admin', { jobId: id, change: { ...change, url: 'javascript:alert(1)' }, patch: {} })).status, 400, 'a notice link must still be a web address when given');
  const patch = { deadline: '2026-12-11', publicInfo: { major: '调整后的专业', contact: '021-00000000' } };
  const state = (await call('POST', '/api/admin/changes', 'admin', { jobId: id, change, patch })).data.state;
  const job = getCatalog(db).jobs.find(job => job.id === id);
  assert.equal(job.deadline, '2026-12-11');
  assert.equal(job.publicInfo.major, '调整后的专业');
  assert.equal(job.publicInfo.method, getCatalog(db).jobs.find(job => job.id === 'siis-2026-sea').publicInfo.method, 'untouched fields survive the merge');
  assert.deepEqual([job.changes[0].before.deadline, job.changes[0].after.deadline], ['2026-12-04', '2026-12-11']);
  assert.equal(db.prepare('SELECT count(*) AS n FROM notifications').get().n, 1);
  assert.equal(db.prepare('SELECT remind_at FROM tracks WHERE user_id=2').get().remind_at.slice(0, 10), '2026-12-11');
  await call('POST', '/api/admin/changes', 'admin', { jobId: id, change, patch });
  assert.equal(db.prepare('SELECT count(*) AS n FROM notifications').get().n, 1, 'filing the same correction again is a no-op');
  assert.equal(state.publicJobs.find(job => job.id === id).deadline, '2026-12-11');
});

test('operators can inspect the original source of candidates beyond the first hundred', async t => {
  const { db, call } = fixture(t);
  const original = getCatalog(db).jobs.find(job => job.id === 'product');
  const insert = db.prepare('INSERT INTO duplicate_candidates VALUES (?,?,?)');
  for (let i = 1; i <= 101; i++) {
    insert.run('candidate-'+i, original.id, JSON.stringify({...original, id:'candidate-'+i,
      sources:[{...original.sources[0], id:'incoming-'+i, url:'https://example.com/jobs/'+i, name:'职位原文'}]}));
  }
  const get = async page => (await call('GET', '/api/admin/state?queue=duplicates&page='+page, 'admin')).data;
  assert.equal((await get(1)).duplicates.length, 100);
  const second = await get(2);
  assert.equal(second.counts.duplicates, 101);
  assert.deepEqual(second.pagination, {page:2, pages:2, limit:100});
  assert.equal(second.duplicates[0].channels[0].url, 'https://example.com/jobs/101');
  assert.equal((await call('POST','/api/admin/duplicates','admin',{incoming:'candidate-101',decision:'separate'})).status, 200);
  assert.equal((await get(2)).pagination.page, 1, 'the last page still works after resolving its last item');
});

test('a BOSS 直聘 snapshot maps list fields, skips bad rows and never closes listings missing later', t => {
  const { db } = fixture(t);
  const jobs = fromBoss(snapshot, new Map(), '2026-11-29T08:00:00.000Z');
  assert.deepEqual(jobs.map(job => job.title), ['外贸业务员', '捏捏包装员']);
  const [seller, packer] = jobs;
  assert.deepEqual([seller.city, seller.district, seller.category], ['金华', '义乌市 · 佛堂镇', '销售']);
  assert.deepEqual([seller.salaryMin, seller.salaryMax], [6000, 11000]);
  assert.deepEqual(seller.tags, ['英语', '接受无外贸销售经验'], 'tags already shown as experience and degree are dropped');
  assert.deepEqual([packer.salaryMin, packer.salaryMax, packer.sources[0].url], [null, null, 'https://www.zhipin.com/job_detail/second0000000.html']);
  assert.equal(seller.sources[0].name, 'BOSS 直聘');
  assert.equal(seller.demo, false);
  assert.throws(() => fromBoss({ jobs: [] }), /快照需要是职位数组/);

  assert.deepEqual(importBoss(db, snapshot), { added: 2, updated: 0, pending: 0, unchanged: 0 });
  const first = getCatalog(db).jobs.find(job => job.id === 'boss-abc123DEF-_x');
  assert.match(first.updatedAt, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(first.sources[0].checkedAt, first.updatedAt);
  // A hand-written description and category survive a re-import; an unchanged record keeps its update time.
  db.prepare('UPDATE jobs SET data=? WHERE id=?').run(JSON.stringify({ ...first, duties: ['人工补全的职责'], category: '外贸' }), first.id);
  importBoss(db, snapshot.map(post => post && post.jobId === 'abc123DEF-_x' ? post : null));
  const again = getCatalog(db).jobs.find(job => job.id === 'boss-abc123DEF-_x');
  assert.deepEqual(again.duties, ['人工补全的职责']);
  assert.equal(again.category, '外贸');
  assert.equal(again.updatedAt, first.updatedAt);
  assert.equal(getCatalog(db).jobs.find(job => job.id === 'boss-second0000000').sources[0].status, 'open', 'a listing absent from the new snapshot stays open');
  const changed = importBoss(db, [{ ...snapshot[0], salary: '8-12K' }]);
  assert.equal(changed.updated, 1);
  assert.equal(getCatalog(db).jobs.find(job => job.id === 'boss-abc123DEF-_x').salaryMax, 12000);
});

test('administrators can import, inspect and moderate attributed partner reviews', async t => {
  const { db, call } = fixture(t);
  const { id: jobId, company, city, category } = getCatalog(db).jobs.find(job => job.id === 'product');
  const row = { jobId, company, city, category, sourceUrl: 'https://example.com/interviews/13',
    externalId: '13', type: '面试', date: '2025-04', body: '面试时讨论了此前项目中的具体决策。' };
  const snapshot = { sourceId: 'sample-feed', sourceName: '测试来源', reviews: [row] };
  const body = { platform: 'partner-reviews', snapshot };
  const send = who => call('POST', '/api/admin/import', who, body);
  assert.equal((await send('guest')).status, 401);
  assert.equal((await send('member')).status, 403);
  const imported = await send('admin');
  assert.equal(imported.status, 200);
  assert.deepEqual(imported.data.counts, { added: 1, updated: 0, pending: 1, unchanged: 0 });
  const [pending] = imported.data.state.pendingReviews;
  assert.equal(pending.sourceUrl, row.sourceUrl);
  assert.equal(pending.source, snapshot.sourceName);
  assert.equal(pending.job.id, jobId);
  assert.equal(getCatalog(db).reviews.some(review => review.id === pending.id), false);
  assert.equal((await call('POST', '/api/admin/reviews', 'admin', { id: pending.id, status: 'published' })).status, 200);
  assert.equal((await send('admin')).data.counts.unchanged, 1);
  assert.equal(getCatalog(db).reviews.find(review => review.id === pending.id).sourceUrl, row.sourceUrl);
});
