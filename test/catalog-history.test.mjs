import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { applyFeedSnapshot, catalogVersion, getCatalog, initCatalog, mergeCandidate } from '../lib/catalog.mjs';
import { listPartitions, readHistory } from '../lib/history.mjs';

function setup(t) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys=ON');
  initCatalog(db);
  t.after(() => db.close());
  return db;
}

const early = '2026-10-31T15:59:59.500Z';
const late = '2026-10-31T16:00:00.500Z';
const end = '2026-11-01T08:00:00.000Z';
const id = 'gh-history-test-53';
function posting(title, when) {
  return {id,company:'归档测试单位',city:'上海',title,type:'enterprise',sources:[
    {id,name:'测试来源',url:'https://example.org/jobs/53',status:'open',checkedAt:when}
  ]};
}

test('跨月迟到批次保留原观测，只有最新成功结果进入目录，下架事件可追溯', t => {
  const db = setup(t);
  const board = 'history-test';
  const apply = (when,jobs) => applyFeedSnapshot(db,board,jobs,when);
  const history = month => readHistory(db,{month,feed:board,id,limit:10});
  const row = () => getCatalog(db).jobs.find(job => job.id === id);
  apply(late,[posting('较新标题',late)]);
  const version = catalogVersion(db);
  assert.equal(apply(early,[posting('旧标题',early)]).stale,true);
  assert.equal(row().title,'较新标题');
  assert.equal(catalogVersion(db),version);
  assert.equal(history('2026-10')[0].data.title,'旧标题');
  apply(late,[posting('较新标题',late)]);
  assert.equal(history('2026-11').length,1);
  assert.equal(apply(end,[]).closed,1);
  assert.equal(row().sources[0].status,'closed');
  assert.equal(history('2026-11').find(item => item.kind==='closed').observedAt,end);
  assert.ok(catalogVersion(db)>version);
});

test('未能提交的采集不会留下分片版本或推进前台版本号，升级基线只建一次', t => {
  const db = setup(t);
  const partitions = listPartitions(db);
  const version = catalogVersion(db);
  initCatalog(db);
  assert.deepEqual(listPartitions(db),partitions);
  const invalid = {...posting('错误记录',early),city:''};
  assert.throws(() => applyFeedSnapshot(db,'history-test',[invalid],early));
  assert.equal(catalogVersion(db),version);
  assert.deepEqual(listPartitions(db),partitions);
  assert.equal(getCatalog(db,true).version,version);
});

test('合并渠道时保留最新岗位字段，迟到的第二渠道仍可核验', t => {
  const db = setup(t);
  const second = 'other-source';
  const older = {...posting('公开岗位',early), id:second, salary:'旧薪酬',
    sources:[{id:second,name:'其他渠道',url:'https://example.org/other',status:'open',checkedAt:early}]};
  applyFeedSnapshot(db,'history-test',[{...posting('公开岗位',late),salary:'新薪酬'}],late);
  applyFeedSnapshot(db,'other',[older],early,'other-');
  mergeCandidate(db,second,'merge');
  const job = getCatalog(db).jobs.find(j => j.id === id);
  assert.equal(job.salary,'新薪酬');
  assert.equal(job.sources.length,2);
  assert.equal(readHistory(db,{month:'2026-10',feed:'other',id:second})[0].data.salary,'旧薪酬');
});
