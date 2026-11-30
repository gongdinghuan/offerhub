import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.mjs';

// Starts the real HTTP server on an in-memory database; each request goes through every server-level check.
async function start(t, options = {}) {
  // The daily schedule is switched off unless a test asks for it, so no timer outlives the server.
  const { server, db } = createApp({ database: ':memory:', syncAt: 'off', ...options });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  const request = (path, { method = 'GET', body, cookie, headers = {} } = {}) => fetch(base + path, {
    method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const register = async name => {
    const response = await request('/api/auth/register', { method: 'POST', body: { name, password: 'integration-password-1' } });
    assert.equal(response.status, 201);
    return response.headers.get('set-cookie').split(';')[0];
  };
  return { request, register, db };
}

test('the console answers only to promoted accounts over HTTP and accepts larger platform snapshots', async t => {
  const { request, register, db } = await start(t);
  assert.equal((await request('/api/admin/state')).status, 401);
  const cookie = await register('运维');
  assert.equal((await request('/api/admin/state', { cookie })).status, 403);
  // Promotion happens out of band, on the server; the same session gains access on its next request.
  db.prepare("UPDATE users SET is_admin=1 WHERE name='运维'").run();
  const promoted = await request('/api/admin/state', { cookie });
  assert.equal(promoted.status, 200);
  assert.equal((await promoted.json()).counts.jobs, 13);
  const post = { jobId: 'https001', jobName: '电商运营', companyName: '样本公司', location: '杭州·西湖区', salary: '8-12K', degree: '本科', experience: '1-3年', tags: ['本科', '1-3年', '抖音'] };
  const imported = await request('/api/admin/import', { method: 'POST', cookie, body: { platform: 'boss', jobs: [post] } });
  assert.equal(imported.status, 200);
  assert.deepEqual((await imported.json()).counts, { added: 1, updated: 0, pending: 0, unchanged: 0 });
  const catalog = await (await request('/api/catalog')).json();
  assert.equal((await (await request('/api/catalog/version')).json()).version,catalog.version);
  const archive = await (await request('/api/admin/state?queue=feeds', {cookie})).json();
  assert.ok(archive.partitions.some(part => part.observations > 0));
  const job = catalog.jobs.find(item => item.id === 'boss-https001');
  assert.deepEqual([job.city, job.district, job.salaryMax, job.sources[0].url], ['杭州', '西湖区', 12000, 'https://www.zhipin.com/job_detail/https001.html']);
  assert.equal((await request('/api/admin/import', { method: 'POST', cookie, body: { platform: 'other', jobs: [] } })).status, 400);
  // A snapshot may exceed the ordinary body limit; other routes keep it.
  const big = new Array(700).fill({ jobId: 'x'.repeat(160), jobName: '会被跳过的行' });
  assert.equal((await request('/api/admin/import', { method: 'POST', cookie, body: { platform: 'boss', jobs: big } })).status, 200);
  assert.equal((await request('/api/tracks/analyst', { method: 'PATCH', cookie, body: { note: 'n'.repeat(70000) } })).status, 413);
  assert.deepEqual((await (await request('/api/admin/state', { cookie })).json()).schedule, { enabled: false, at: '', nextAt: null, last: null, running: false });
});

test('the console reports the daily schedule the server was started with', async t => {
  const { request, register, db } = await start(t, { syncAt: '07:15' });
  const cookie = await register('定时管理员');
  db.prepare("UPDATE users SET is_admin=1 WHERE name='定时管理员'").run();
  const schedule = (await (await request('/api/admin/state', { cookie })).json()).schedule;
  assert.deepEqual([schedule.enabled, schedule.at, schedule.last, schedule.running], [true, '07:15', null, false]);
  const next = new Date(schedule.nextAt);
  assert.equal(new Date(next.getTime() + 8 * 3600000).toISOString().slice(11, 16), '07:15', 'expressed in Beijing time');
  assert.ok(next.getTime() > Date.now() && next.getTime() - Date.now() <= 86400000, 'within the coming day');
  assert.equal((await request('/api/admin/sync', { method: 'POST', cookie, body: { board: 'nobody' } })).status, 400);
});

test('static files are served with the policy headers and the source tree stays unreachable', async t => {
  const { request } = await start(t);
  const page = await request('/');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<title>岗位发现 · OfferHub<\/title>/);
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  for (const path of ['/../server.mjs', '/..%2fserver.mjs', '/lib/catalog.mjs', '/runtime/offerhub.sqlite', '/missing.js']) {
    assert.equal((await request(path)).status, 404, path);
  }
  assert.equal((await request('/api/nothing')).status, 404);
  assert.equal((await request('/', { method: 'POST', body: {} })).status, 405);
});

test('state-changing requests must be JSON from the site itself, including malformed Origin values', async t => {
  const { request } = await start(t);
  const attempt = { method: 'POST', body: { name: '来源检查', password: 'integration-password-1' } };
  assert.equal((await request('/api/auth/register', { ...attempt, headers: { origin: 'https://elsewhere.example' } })).status, 403);
  assert.equal((await request('/api/auth/register', { ...attempt, headers: { origin: 'null' } })).status, 403);
  assert.equal((await request('/api/auth/register', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' })).status, 415);
  const local = await request('/api/auth/register', { ...attempt, headers: { origin: (await request('/')).url.replace(/\/$/, '') } });
  assert.equal(local.status, 201);
});

test('a signed-in account saves, lists and removes its own follow-up record only', async t => {
  const { request, register } = await start(t);
  assert.equal((await request('/api/tracks/analyst', { method: 'PATCH', body: { saved: true } })).status, 401);
  const mine = await register('跟进甲'), theirs = await register('跟进乙');
  await request('/api/tracks/analyst', { method: 'PATCH', cookie: mine, body: { saved: true, stage: '已投递', channel: '企业招聘页', note: '已邮件投递' } });
  const mineBefore = (await (await request('/api/me', { cookie: mine })).json());
  assert.equal(mineBefore.tracks[0].channel, '企业招聘页');
  assert.equal(mineBefore.history.length, 1);
  const foreign = await request('/api/tracks/analyst', { method: 'DELETE', cookie: theirs, body: {} });
  assert.equal(foreign.status, 200);
  assert.equal((await foreign.json()).tracks.length, 0);
  assert.equal((await (await request('/api/me', { cookie: mine })).json()).tracks.length, 1, 'another account cannot remove it');
  const removed = await request('/api/tracks/analyst', { method: 'DELETE', cookie: mine, body: {} });
  assert.equal(removed.status, 200);
  const after = await removed.json();
  assert.deepEqual(after.tracks, []);
  assert.deepEqual(after.history, []);
  assert.equal((await request('/api/tracks/analyst', { method: 'DELETE', cookie: mine, body: {} })).status, 200, 'repeating the removal is harmless');
});

test('repeated sign-in attempts and a burst of posts are refused with a retry delay', async t => {
  const limits = { authAccount: { limit: 3, windowMs: 60000 }, write: { limit: 2, windowMs: 60000 } };
  const { request, register } = await start(t, { limits });
  const cookie = await register('限流用户');
  const attempt = password => request('/api/auth/login', { method: 'POST', body: { name: '限流用户', password } });
  for (let n = 0; n < 3; n++) assert.equal((await attempt('wrong password')).status, 401);
  const blocked = await attempt('wrong password');
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('retry-after'), '60');
  assert.match((await blocked.json()).error, /尝试次数过多/);
  assert.equal((await attempt('integration-password-1')).status, 429, 'the right password does not bypass a locked window');
  const review = { jobId: 'analyst', type: '面试', body: '两轮业务面试，当天收到结果。', date: '2026-11-20' };
  assert.equal((await request('/api/reviews', { method: 'POST', cookie, body: review })).status, 201);
  assert.equal((await request('/api/reviews', { method: 'POST', cookie, body: review })).status, 201);
  const burst = await request('/api/reports', { method: 'POST', cookie, body: { jobId: 'analyst', sourceId: 'demo-analyst-employer', reason: '链接已失效' } });
  assert.equal(burst.status, 429);
  assert.match((await burst.json()).error, /过于频繁/);
  assert.equal((await request('/api/tracks/analyst', { method: 'PATCH', cookie, body: { saved: true } })).status, 200, 'ordinary follow-up saves are not limited');
});
