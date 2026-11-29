import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { getCatalog, initCatalog, importCatalog, handleCatalog, moderate, mergeCandidate } from '../lib/catalog.mjs';
import { syncGreenhouse } from '../lib/import-greenhouse.mjs';

function database() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE tracks(user_id INTEGER, job_id TEXT, saved INTEGER, remind_at TEXT, remind_kind TEXT);
    CREATE TABLE notifications(user_id INTEGER, job_id TEXT, event_key TEXT, body TEXT, created_at TEXT,
    UNIQUE(user_id,job_id,event_key));`);
  initCatalog(db);
  return db;
}

test('reimport preserves separate sources; a failed check keeps last verified information', () => {
  const db = database();
  const j = getCatalog(db).jobs.find(j => j.id === 'analyst');
  assert.equal(j.sources.length, 2);
  const s = j.sources[0];
  importCatalog(db, {jobs:[{...j,id:'partner-alias',sources:[{...s,checkError:'timeout',checkedAt:'2027-01-01'}]}]});
  const catalog = getCatalog(db);
  assert.equal(catalog.jobs.some(j=>j.id==='partner-alias'),false);
  const after = catalog.jobs.find(j=>j.id==='analyst').sources;
  assert.equal(after.length,2);
  assert.equal(after[0].checkedAt,s.checkedAt);
  assert.equal(after[0].checkError,'timeout');
  db.close();
});

test('one public correction is applied to the target and to deadline-bound reminders once', () => {
  const db=database(), id='siis-2026-ai';
  const j=getCatalog(db).jobs.find(j=>j.id===id);
  db.prepare('INSERT INTO tracks VALUES (1,?,1,?,?)').run(id,'2026-12-04','deadline');
  db.prepare('INSERT INTO tracks VALUES (2,?,0,?,?)').run(id,'2026-12-09','manual');
  const changed={...j,deadline:'2026-12-11',publicInfo:{...j.publicInfo,major:'调整后的专业',method:'调整后的报名入口'},changes:[
    {id:'supplement-01',date:'2026-11-30',body:'专业、截止日期与报名方式调整',url:j.sources[0].url}
  ]};
  for(let n=0;n<2;n++) importCatalog(db,{jobs:[changed]});
  const result=getCatalog(db).jobs;
  const entry=result.find(j=>j.id===id).changes[0];
  assert.equal(entry.before.deadline,'2026-12-04');
  assert.equal(entry.after.deadline,changed.deadline);
  assert.equal(result.find(j=>j.id==='siis-2026-sea').deadline,'2026-12-04');
  assert.equal(db.prepare('SELECT count(*) AS n FROM notifications').get().n,1);
  assert.equal(db.prepare('SELECT remind_at FROM tracks WHERE user_id=1').get().remind_at.slice(0,10),changed.deadline);
  db.close();
});

test('public reviews are moderated, private revisions require their author', async()=>{
  const db=database();
  const call=async (method,path,user,body) => {
    let result;
    await handleCatalog({method,url:path},{},{db,user,pathname:path,readJson:()=>body,send:(_,status,data)=>{result={status,data};}});
    return result;
  };
  const body={jobId:'gh-zennioptical-5288093008',type:'面试',body:'我参加了技术团队组织的两轮项目面试。',date:'2026-01-03'};
  const {data}=await call('POST','/api/reviews',{id:10},body);
  assert.equal(getCatalog(db).reviews.some(r=>r.id===data.id),false);
  moderate(db,data.id,'published');
  assert.ok(getCatalog(db).reviews.some(r=>r.id===data.id));
  assert.equal((await call('DELETE','/api/reviews/'+data.id,{id:11})).status,404);
  await call('PATCH','/api/reviews/'+data.id,{id:10},{...body,body:'补正：第二轮由研发负责人组织。'});
  assert.equal(getCatalog(db).reviews.some(r=>r.id===data.id),false);
  await call('DELETE','/api/reviews/'+data.id,{id:10});
  const {data:mine}=await call('GET','/api/reviews/mine',{id:10});
  assert.equal(mine.reviews[0].status,'withdrawn');
  db.close();
});

test('similar names wait for human resolution; confirmed merge retains both channels',()=>{
  const db=database(), original=getCatalog(db).jobs.find(j=>j.id==='product');
  const incoming={...original,id:'partner-product',sources:[{...original.sources[0],id:'partner-product-new'}]};
  assert.equal(importCatalog(db,{jobs:[incoming]}).pending,1);
  assert.equal(getCatalog(db).jobs.some(j=>j.id===incoming.id),false);
  mergeCandidate(db,incoming.id,'merge');
  importCatalog(db,{jobs:[incoming]});
  assert.equal(getCatalog(db).jobs.find(j=>j.id==='product').sources.length,3);
  db.close();
});

test('interview details are optional, validated on every path and dropped when the type changes',async()=>{
  const db=database();
  const call=async (method,path,user,body) => {
    let result;
    await handleCatalog({method,url:path},{},{db,user,pathname:path,readJson:()=>body,send:(_,status,data)=>{result={status,data};}});
    return result;
  };
  const body={jobId:'analyst',type:'面试',body:'两轮业务面试，书面作业约两小时。',date:'2026-11-20',rounds:2,takeHome:'约 2 小时',responseDays:0};
  assert.match((await call('POST','/api/reviews',{id:10},{...body,rounds:'两轮'})).data.error,/面试轮次/);
  assert.match((await call('POST','/api/reviews',{id:10},{...body,responseDays:400})).data.error,/反馈用时/);
  const {status,data}=await call('POST','/api/reviews',{id:10},body);
  assert.equal(status,201);
  moderate(db,data.id,'published');
  const saved=getCatalog(db).reviews.find(r=>r.id===data.id);
  assert.deepEqual([saved.rounds,saved.takeHome,saved.responseDays],[2,'约 2 小时',0]);
  await call('PATCH','/api/reviews/'+data.id,{id:10},{...body,type:'在职'});
  const edited=JSON.parse(db.prepare('SELECT data FROM reviews WHERE id=?').get(data.id).data);
  assert.equal(edited.type,'在职');
  assert.deepEqual([edited.rounds,edited.takeHome,edited.responseDays],[undefined,undefined,undefined]);
  const imported={id:'imported-facts',jobId:'product',type:'面试',source:'测试数据',date:'2026-11-01',body:'三轮面试，一周后反馈。',rounds:3,responseDays:7};
  importCatalog(db,{reviews:[imported]});
  assert.equal(getCatalog(db).reviews.find(r=>r.id===imported.id).rounds,3);
  assert.throws(()=>importCatalog(db,{reviews:[{...imported,id:'bad-facts',takeHome:'x'.repeat(41)}]}),/作业耗时/);
  db.close();
});

test('a partial board records an error and preserves listings; authoritative full feed closes only missing channels',async()=>{
  const db=database();
  const response=(jobs,total)=>async()=>({ok:true,json:()=>({jobs,meta:{total}})});
  await assert.rejects(syncGreenhouse(db,'zennioptical',response([],5)),/清单不完整/);
  let s=getCatalog(db).jobs.find(j=>j.id==='gh-zennioptical-5288093008').sources[0];
  assert.equal(s.status,'open');
  assert.equal(s.checkedAt,'2026-11-29');
  assert.ok(s.checkError);
  const post={id:5288093008,title:'Full-Stack Engineer',location:{name:'Shanghai, China'},absolute_url:s.url,updated_at:'2026-11-28'};
  await syncGreenhouse(db,'zennioptical',response([post],1));
  const jobs=getCatalog(db).jobs;
  s=jobs.find(j=>j.id==='gh-zennioptical-5288093008').sources[0];
  assert.equal(s.status,'open');
  assert.equal(s.checkError,'');
  assert.equal(jobs.find(j=>j.id==='gh-zennioptical-5189138008').sources[0].status,'closed');
  assert.equal(jobs.find(j=>j.id==='gh-scopely-5196206008').sources[0].status,'open');
  db.close();
});
