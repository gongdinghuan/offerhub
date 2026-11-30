import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { initCatalog, getCatalog, recordChange } from '../lib/catalog.mjs';
import { initPersonal } from '../lib/personal.mjs';
import { syncPublic } from '../lib/import-public.mjs';

const base = 'https://rsj.sh.gov.cn/tzpgg_17408/';
const first = '20261113/t0035_1444699.html';
const second = '20261116/t0035_1444751.html';
const seed = '20261118/t0035_1444802.html';
function index(paths) {
  const entries = paths.map(path => '<li><a href="/tzpgg_17408/' + path + '" title="测试招聘公告">测试招聘公告</a><span class="time">2026-11-19</span></li>');
  return '<ul class="uli14 nowrapli list-date no-margin-bottom">' + entries.join('') + '</ul>';
}
function article(title = '测试单位招聘公告', body = '') {
  return '<meta name="ArticleTitle" content="' + title + '"><meta name="ColumnName" content="招聘公告"><h2 id="ivs_title">' + title + '</h2>' + body + '<p align="right">测试招聘单位</p><p align="right">2026年11月19日</p>';
}
function fromPages(paths, details = {}) {
  return async url => {
    const path = String(url).slice(base.length);
    if (path === 'index.html') return new Response(index(paths));
    assert.ok(Object.hasOwn(details, path), 'unexpected detail request ' + path);
    return new Response(details[path]);
  };
}
function database(t) {
  const db = new DatabaseSync(':memory:');
  initCatalog(db);
  t.after(() => db.close());
  return db;
}

test('rolling notices use authoritative details and skip an announcement already split into verified jobs', async t => {
  const db = database(t);
  const detail = article('测试单位2026年公开招聘', '<p>居住证计算截止时间为2027年12月31日。</p><p>报名截止时间：2026年12月8日17:00。</p><a href="/cmsres/example/jobs.xlsx">附件1 岗位表</a>');
  const sync = () => syncPublic(db, fromPages([first, seed], { [first]: detail }));
  const initial = await sync();
  assert.equal(initial.added, 1);
  const entry = getCatalog(db).jobs.find(j => j.sources.some(s => s.url === base + first));
  assert.equal(entry.company, '测试招聘单位');
  assert.equal(entry.category, '招聘公告');
  assert.equal(entry.sources[0].status, 'unknown');
  assert.equal(entry.sources[0].publishedAt, '2026-11-19');
  assert.equal(entry.publicInfo.attachmentUrl, 'https://rsj.sh.gov.cn/cmsres/example/jobs.xlsx');
  assert.equal(entry.deadline, '2026-12-08T17:00:00+08:00');
  assert.equal((await sync()).added, 0);

  await syncPublic(db, fromPages([second], { [second]: article('另一批招聘公告') }));
  const later = getCatalog(db).jobs.find(j => j.id === entry.id);
  assert.equal(later.sources[0].status, 'unknown');
  assert.equal(later.deadline, entry.deadline);
  assert.equal(getCatalog(db).jobs.filter(j=>j.sources.some(s=>s.url===base+seed)).length,4);
});
test('broken listing or an error page is logged without inventing notices or retiring any rows', async t => {
  const db = database(t);
  const before = getCatalog(db);
  await assert.rejects(syncPublic(db, async () => new Response('<html>网站维护</html>')), /公告列表/);
  await assert.rejects(syncPublic(db, fromPages([first], { [first]: '<html>维护</html>' })), /公告正文/);
  assert.deepEqual(getCatalog(db), before);
  assert.equal(db.prepare('SELECT count(*) AS n FROM catalog_runs WHERE feed=?').get('sh-public').n, 2);
});

test('only explicit row-level positions and deadlines are mapped, and a date used for qualifications is ignored', async t => {
  const db = database(t);
  const table = '<table><tr><th>岗位名称</th><th>岗位代码</th><th>专业要求</th></tr><tr><td>统计岗</td><td>AB01</td><td>统计学</td></tr><tr><td>科研岗</td><td>AB02</td><td>物理</td></tr></table>';
  const result = await syncPublic(db, fromPages([first], {[first]:article('测试招聘公告',table+'<p>居住证计算截止时间为2027年12月31日。</p>')}));
  assert.equal(result.added, 2);
  const jobs = getCatalog(db).jobs.filter(j => j.sources.some(s => s.url === base+first));
  assert.deepEqual(jobs.map(j=>[j.title,j.publicInfo.code,j.publicInfo.major,j.deadline]),[['统计岗','AB01','统计学',''],['科研岗','AB02','物理','']]);
});

test('an official UUID URL and a registration interval with omitted year retain the right deadline; editor corrections survive a refresh', async t => {
  const db = database(t);
  initPersonal(db);
  const path = '20261113/abcdef1234567890abcdef1234567890.html';
  const load = fromPages([path], {[path]:article('某单位公开招聘', '<p>网上报名时间从2026年11月11日10:00 －11月18日12:00止。</p>')});
  await syncPublic(db,load);
  const entry = () => getCatalog(db).jobs.find(j=>j.sources.some(s=>s.url===base+path));
  assert.equal(entry().deadline,'2026-11-18T12:00:00+08:00');
  recordChange(db,entry().id,{id:'extend',body:'经核对延长报名'},{deadline:'2026-11-23',publicInfo:{major:'统计'}});
  await syncPublic(db,load);
  assert.equal(entry().deadline,'2026-11-23');
  assert.equal(entry().publicInfo.major,'统计');
  await assert.rejects(syncPublic(db,fromPages([path,first],{[path]:article('另一标题'),[first]:'网络维护'})),/公告正文/);
  assert.equal(entry().title,'某单位公开招聘');
});
