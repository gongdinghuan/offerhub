import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { archiveObservations, initHistory, listPartitions, readHistory } from '../lib/history.mjs';

function setup(t) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON');
  initHistory(db);
  t.after(() => db.close());
  return db;
}

function snapshot(observedAt) {
  return {id:'p1',kind:'job',data:{title:'设计师',sources:[
    {name:'原文',checkedAt:observedAt}, {name:'人工',checkedAt:'2026-03-01'}, {name:'待核验'}
  ]}};
}

test('上海月界前后进入独立表，查询还原各来源的原始核验时间', t => {
  const db = setup(t);
  const first = '2026-11-30T15:59:59.999Z', next = '2026-11-30T16:00:00.000Z';
  db.exec('BEGIN');
  archiveObservations(db,'feed-a',first,[snapshot(first)]);
  archiveObservations(db,'feed-a','2026-12-01T00:00:00+08:00',[snapshot(next)]);
  archiveObservations(db,'feed-b',next,[{id:'p1',kind:'closed',data:{status:'closed'}}]);
  assert.equal(archiveObservations(db,'feed-a',next,[{...snapshot(next),data:{title:'重复写入'}}]),0);
  db.exec('COMMIT');
  assert.deepEqual(listPartitions(db), [{month:'2026-12',observations:2},{month:'2026-11',observations:1}]);
  assert.deepEqual(readHistory(db,{month:'2026-12',feed:'feed-a',id:'p1'}), [
    {feed:'feed-a',id:'p1',kind:'job',observedAt:next,data:snapshot(next).data}
  ]);
  assert.deepEqual(readHistory(db,{month:'2026-11'})[0].data,snapshot(first).data);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM crawl_payloads').get().n,2);
  assert.equal(readHistory(db,{month:'2026-12',id:'p1',limit:1}).length,1);
  assert.deepEqual(readHistory(db,{month:'2027-01'}),[]);
  assert.deepEqual(readHistory(db,{month:'2026-12',feed:"feed-a' OR 1=1 --"}),[]);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('失败批次回滚正文、月份和分片，拒绝模糊时间及非法分片名', t => {
  const db = setup(t);
  const stamp = '2026-12-01T12:42:00.000Z';
  db.exec('BEGIN');
  archiveObservations(db,'some',stamp,[snapshot(stamp)]);
  assert.throws(()=>archiveObservations(db,'some',stamp,[{kind:'review',data:{}}]),/编号/);
  db.exec('ROLLBACK');
  assert.deepEqual(listPartitions(db),[]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM crawl_payloads').get().n,0);
  assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE name='crawl_observations_202612'").get(),undefined);
  for (const invalid of ['2026-12-01','2026-02-30T00:00:00Z','2026-03-01T10:00:00']) {
    assert.throws(()=>archiveObservations(db,'test',invalid,[]),/采集时间/);
  }
  assert.throws(()=>readHistory(db,{month:'2026-13'}),/分片月份/);
  assert.throws(()=>readHistory(db,{month:'2026-11; DROP TABLE crawl_partitions'}),/分片月份/);
  assert.throws(()=>readHistory(db,{month:'2026-12',limit:-1}),/查询条数/);
});
