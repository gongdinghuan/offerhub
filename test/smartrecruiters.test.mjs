import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { initCatalog, getCatalog } from '../lib/catalog.mjs';
import { syncBosch } from '../lib/import-smartrecruiters.mjs';

function posting(id) {
  return {id, name: '电力电子工程师 ' + id, company:{identifier:'BoschGroup'}, location:{city:'Wuxi',country:'cn'},
    releasedDate:'2026-11-27T08:49:56Z', customField:[{fieldLabel:'Legal Entity',valueLabel:'用人单位甲'}]};
}
function listing(ids, total, offset = 0) {
  return {ok:true, json:async()=>({content:ids.map(posting), totalFound:total, offset})};
}

test('博世分页面向中国岗位，完整读取后才关停缺失记录', async t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  initCatalog(db);
  const load=async url=>{
    assert.equal(url.searchParams.get('country'),'cn');
    const offset=Number(url.searchParams.get('offset'));
    return offset===0 ? listing(['10001'],2) : listing(['10002'],2,1);
  };
  assert.equal((await syncBosch(db,load)).added,2);
  const job=()=>getCatalog(db).jobs.find(j=>j.id==='sr-bosch-cn-10001');
  assert.equal(job().company,'用人单位甲');
  assert.equal(job().city,'无锡');
  assert.match(job().sources[0].url,/BoschGroup\/10001$/);
  await assert.rejects(syncBosch(db,async url=>Number(url.searchParams.get('offset')) ? listing([],2,1):listing(['10002'],2)),/分页/);
  assert.equal(job().sources[0].status,'open');
  const next = await syncBosch(db,async()=>listing(['10002'],1));
  assert.equal(next.unchanged,1);
  assert.equal(next.closed,1);
  assert.equal(job().sources[0].status,'closed');
});

test('下架的博世重复项不能从旧审核队列再次发布', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  initCatalog(db);
  const batch = ids => async () => Response.json({offset:0,totalFound:ids.length,
    content:ids.map(id => ({...posting(id), name:'同城同单位岗位'}))});
  assert.equal((await syncBosch(db,batch(['20001','20002']))).pending,1);
  await syncBosch(db,batch(['20001']));
  assert.equal(db.prepare("SELECT count(*) AS n FROM duplicate_candidates WHERE incoming='sr-bosch-cn-20002'").get().n,0);
});

test('博世详情复用成功结果，单条详情故障可重试', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  initCatalog(db);
  let attempts = 0;
  const load = async url => {
    if (url.searchParams.has('limit')) return listing(['30001'],1);
    if (++attempts === 1) return new Response(null,{status:503});
    return Response.json({id:'30001',company:{identifier:'BoschGroup'},jobAd:{sections:{
      jobDescription:{text:'<p>完成台架试验。</p>'}, qualifications:{text:'<p>机械相关专业。</p>'}
    }}});
  };
  assert.equal((await syncBosch(db,load)).detailsFailed,1);
  assert.equal((await syncBosch(db,load)).detailsFetched,1);
  assert.equal((await syncBosch(db,load)).detailsFetched,0);
  const job = getCatalog(db).jobs.find(j=>j.id==='sr-bosch-cn-30001');
  assert.deepEqual([job.duties,job.requirements],[['完成台架试验。'],['机械相关专业。']]);
  assert.equal(attempts,2);
});
