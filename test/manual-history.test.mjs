import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { getCatalog, importCatalog, initCatalog, moderate } from '../lib/catalog.mjs';
import { fromBoss, importBoss } from '../lib/import-boss.mjs';
import { importPartnerReviews } from '../lib/import-reviews.mjs';
import { readHistory } from '../lib/history.mjs';

function setup(t) {
  const db = new DatabaseSync(':memory:');
  initCatalog(db);
  t.after(() => db.close());
  return db;
}
const earlier = '2025-08-31T23:59:59+08:00', newer = '2025-09-01T00:00:00+08:00';
const job = (jobId,salary) => ({jobId,jobName:'测试'+jobId,companyName:'测试单位',location:'上海',salary});
const review = (externalId,body) => ({externalId,sourceUrl:'https://partner.example/item/'+externalId,
  jobId:'analyst',company:'云栖数科',city:'杭州',category:'数据分析',type:'面试',date:'2025-01',body});
const envelope = (capturedAt,reviews) => ({capturedAt,reviews,sourceId:'one',sourceName:'合作方'});

test('跨月补录只改变本批次中较新的 BOSS 岗位，同时保留旧薪酬和采集时间', t => {
  const db = setup(t);
  importBoss(db,{capturedAt:newer,jobs:[job('A','12K')]});
  const file = {capturedAt:earlier,jobs:[job('A','8K'),job('B','9K')]};
  assert.equal(importBoss(db,file).added,1);
  assert.deepEqual(importBoss(db,file),{added:0,updated:0,pending:0,unchanged:1,archivedOnly:1});
  assert.equal(getCatalog(db).jobs.find(j=>j.id==='boss-A').salary,'12K');
  assert.equal(getCatalog(db).jobs.find(j=>j.id==='boss-B').salary,'9K');
  const list = readHistory(db,{month:'2025-08',feed:'boss'});
  assert.equal(list.length,2);
  assert.equal(list.find(item=>item.id==='boss-A').data.salary,'8K');
  const last = db.prepare("SELECT max(checked_at) AS t FROM catalog_runs WHERE feed='boss' AND result LIKE '{%'").get().t;
  assert.equal(last,'2025-08-31T16:00:00.000Z');
  for (const bad of ['2025-02-30T00:00:00Z','2025-01-01','2100-01-01T00:00:00Z']) {
    assert.throws(()=>importBoss(db,{capturedAt:bad,jobs:[job('A','变化')]}),/capturedAt/);
  }
});

test('原有 BOSS 来源与旧版评价也能抵御更早的文件', t => {
  const db = setup(t);
  const imported = fromBoss([job('legacy','15K')],new Map(),'2025-09-01T09:01:22.000Z');
  importCatalog(db,{jobs:imported});
  db.prepare("INSERT INTO catalog_runs(feed,checked_at,result) VALUES('boss',?,'{}')").run('2025-09-01T09:01:22.000Z');
  const result = importBoss(db,{capturedAt:'2025-09-01T08:00:00Z',jobs:[job('legacy','9K')]});
  assert.equal(result.archivedOnly,1);
  assert.equal(getCatalog(db).jobs.find(j=>j.id==='boss-legacy').salary,'15K');
  const row = review('legacy','已核对的旧版评价。');
  const newerFile = envelope(newer,[row]);
  importPartnerReviews(db,newerFile);
  // Recreate the metadata available in a database predating capture-time watermarks.
  db.prepare("DELETE FROM snapshot_watermarks WHERE feed='partner-reviews'").run();
  db.prepare("DELETE FROM catalog_meta WHERE name='snapshot-watermarks-v1-partner-reviews'").run();
  const lateFile = envelope(earlier,[{...row,body:'这份文件较早送达。'}]);
  assert.equal(importPartnerReviews(db,lateFile).archivedOnly,1);
  assert.equal(JSON.parse(db.prepare("SELECT data FROM reviews WHERE json_extract(data,'$.sourceId')='one'").get().data).body,row.body);
});

test('迟到的评价保留原文和既有审核决定，缺失记录可补入，失败批次完整回滚', t => {
  const db = setup(t);
  const apply = (when,rows) => importPartnerReviews(db,envelope(when,rows));
  apply(newer,[review('A','这是较新的原文。')]);
  const id = db.prepare("SELECT id FROM reviews WHERE status='pending'").get().id;
  moderate(db,id,'published');
  apply(earlier,[review('A','这是较早的原文。'),review('B','补入的一条评价。')]);
  assert.equal(getCatalog(db).reviews.find(r=>r.id===id).body,'这是较新的原文。');
  const history = month => readHistory(db,{feed:'partner-reviews',month});
  assert.equal(history('2025-08').find(r=>r.id===id).data.body,'这是较早的原文。');
  assert.throws(()=>apply('2025-10-10T00:00:00Z',[review('new','不应写入的数据。'),review('bad','短')]),/第 2 条/);
  assert.equal(history('2025-10').length,0);
  assert.equal(db.prepare("SELECT count(*) AS n FROM reviews WHERE status='pending'").get().n,1);
});
