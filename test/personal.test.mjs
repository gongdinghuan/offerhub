import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { initPersonal, currentUser, handlePersonal } from '../lib/personal.mjs';

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  initPersonal(db);
  db.exec("CREATE TABLE jobs (id TEXT PRIMARY KEY); INSERT INTO jobs VALUES ('j1')");
  return { db, async request(path, method = 'GET', body, cookie = '') {
    const req = { url: path, method, headers: { cookie } };
    const reply = {};
    const res = { setHeader(key, value) { reply[key] = value; } };
    const send = (_, status, data) => Object.assign(reply, { status, data });
    try {
      await handlePersonal(req, res, { db, user: currentUser(req, db), send, readJson: async () => body });
    } catch (e) {
      if (!e.status) throw e;
      send(res, e.status, e.message);
    }
    return reply;
  }};
}

const account = { name: '测试用户', password: 'my-test-password-1' };

test('an account persists its progress across sessions and keeps it private', async t => {
  const { request } = fixture(t);
  assert.equal((await request('/api/tracks/j1', 'PATCH', { saved:true })).status, 401);
  const register = await request('/api/auth/register', 'POST', account);
  assert.equal(register.status, 201);
  assert.match(register['Set-Cookie'], /HttpOnly/);
  const cookie = register['Set-Cookie'].split(';')[0];
  await request('/api/tracks/j1', 'PATCH', { saved:true }, cookie);
  await request('/api/tracks/j1', 'PATCH', { stage:'已投递', note:'已邮件投递', channel:'招聘官网', feedbackDate:'2026-12-03' }, cookie);
  await request('/api/tracks/j1', 'PATCH', { saved:false }, cookie);
  await request('/api/profile', 'PATCH', { city:'杭州', role:'数据分析', salary:'15000' }, cookie);
  assert.equal((await request('/api/me', 'GET', null, cookie)).data.history.length, 1);
  await request('/api/auth/logout', 'POST', {}, cookie);
  assert.equal((await request('/api/me', 'GET', null, cookie)).data.user, null);
  const second = await request('/api/auth/register', 'POST', { ...account, name:'另一用户' });
  assert.deepEqual((await request('/api/me', 'GET', null, second['Set-Cookie'])).data.tracks, []);
  const login = await request('/api/auth/login', 'POST', account);
  const me = (await request('/api/me', 'GET', null, login['Set-Cookie'])).data;
  assert.equal(me.tracks[0].stage, '已投递');
  assert.equal(me.tracks[0].saved, false);
  assert.equal(me.tracks[0].feedbackDate, '2026-12-03');
  assert.equal(me.profile.city, '杭州');
});

test('invalid track changes cannot overwrite valid reminders or create phantom records', async t => {
  const { request } = fixture(t);
  const cookie = (await request('/api/auth/register', 'POST', account))['Set-Cookie'];
  assert.equal((await request('/api/tracks/missing', 'PATCH', { saved:true }, cookie)).status, 404);
  await request('/api/tracks/j1', 'PATCH', { remindAt:'2026-12-03T09:30:00+08:00', remindKind:'custom' }, cookie);
  assert.equal((await request('/api/tracks/j1', 'PATCH', { feedbackDate:'2026-02-30' }, cookie)).status, 400);
  const me = (await request('/api/me','GET',null,cookie)).data;
  assert.equal(me.tracks.length, 1);
  assert.equal(Date.parse(me.tracks[0].remindAt), Date.parse('2026-12-03T09:30:00+08:00'));
  assert.equal((await request('/api/auth/login', 'POST', {...account,password:'incorrect password'})).status, 401);
});

test('notice acknowledgements only affect the signed-in account', async t => {
  const { db, request } = fixture(t);
  const first=await request('/api/auth/register','POST',account);
  const second=await request('/api/auth/register','POST',{...account,name:'其他用户'});
  for (const owner of [first,second]) {
    db.prepare('INSERT INTO notifications(user_id,job_id,event_key,body) VALUES (?,?,?,?)')
      .run(owner.data.user.id,'j1','notice-1','报名延期');
  }
  await request('/api/notifications/read','PATCH',{},first['Set-Cookie']);
  const theirs=await request('/api/me','GET',null,second['Set-Cookie']);
  const mine=await request('/api/me','GET',null,first['Set-Cookie']);
  assert.equal(mine.data.notifications[0].read,true);
  assert.equal(theirs.data.notifications[0].read,false);
});
