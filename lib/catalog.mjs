import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { initHistory, archiveObservations } from './history.mjs';

const seed = new URL('../data/catalog.json', import.meta.url);
const stamp = () => new Date().toISOString();
const sqlJson = row => JSON.parse(row.data);
// Every error raised here describes rejected input, so callers can answer 400 without guessing.
const invalid = message => { throw Object.assign(new Error(message), { status: 400 }); };

export function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function initCatalog(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS companies (name TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY, company TEXT NOT NULL REFERENCES companies(name), title TEXT NOT NULL, city TEXT NOT NULL, data TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS jobs_match ON jobs(company,title,city);
    CREATE TABLE IF NOT EXISTS job_sources (
      id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES jobs(id), data TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sources_job ON job_sources(job_id);
    CREATE TABLE IF NOT EXISTS job_changes (
      job_id TEXT NOT NULL REFERENCES jobs(id), event_key TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(job_id,event_key)
    );
    CREATE TABLE IF NOT EXISTS reviews (
      id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES jobs(id), owner INTEGER, status TEXT NOT NULL, data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS source_reports (
      id INTEGER PRIMARY KEY, source_id TEXT NOT NULL REFERENCES job_sources(id), user_id INTEGER, reason TEXT NOT NULL,
      created_at TEXT NOT NULL, resolved INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS duplicate_candidates (
      incoming TEXT PRIMARY KEY, target TEXT NOT NULL REFERENCES jobs(id), data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS job_aliases (alias TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES jobs(id));
    CREATE TABLE IF NOT EXISTS catalog_runs (id INTEGER PRIMARY KEY, feed TEXT NOT NULL, checked_at TEXT NOT NULL, result TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS runs_feed_time ON catalog_runs(feed,checked_at DESC,id DESC);
    CREATE TABLE IF NOT EXISTS catalog_meta (name TEXT PRIMARY KEY);
  `);
  transaction(db,()=>{
    initHistory(db);
    initCatalogVersion(db);
    if (!db.prepare("SELECT 1 FROM catalog_meta WHERE name='initial-seed'").get()) {
      writeCatalog(db,JSON.parse(readFileSync(seed,'utf8')));
      db.prepare("INSERT INTO catalog_meta VALUES ('initial-seed')").run();
    }
    if (!db.prepare("SELECT 1 FROM catalog_meta WHERE name='history-baseline-v1'").get()) {
      archiveBaseline(db);
      db.prepare("INSERT INTO catalog_meta VALUES ('history-baseline-v1')").run();
    }
  });
}

function initCatalogVersion(db) {
  db.exec('CREATE TABLE IF NOT EXISTS catalog_version (id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL); INSERT OR IGNORE INTO catalog_version VALUES(1,1)');
  // Every published job edit also writes its channel. Review moderation may change the catalog independently.
  for (const [table, event, condition] of [
    ['job_sources','INSERT',''], ['job_sources','UPDATE',''], ['job_sources','DELETE',''],
    ['reviews','INSERT',"WHEN NEW.status='published'"], ['reviews','DELETE',"WHEN OLD.status='published'"],
    ['reviews','UPDATE',"WHEN OLD.status='published' OR NEW.status='published'"]
  ]) {
    db.exec(`CREATE TRIGGER IF NOT EXISTS version_${table}_${event} AFTER ${event} ON ${table} ${condition}
      BEGIN UPDATE catalog_version SET version=version+1 WHERE id=1; END`);
  }
}

export function catalogVersion(db) {
  return db.prepare('SELECT version FROM catalog_version WHERE id=1').get().version;
}

// Imported databases may contain manually split notices or other curated channels.
// Keep their original source names in the payload without inventing a past crawl.
function baselineFeed(id) {
  const prefixes = [['gh-zennioptical-', 'zennioptical'], ['gh-scopely-', 'scopely'], ['lever-veeva-sh-', 'veeva'],
    ['sr-bosch-cn-', 'bosch-cn'], ['sh-public-', 'sh-public'], ['boss-', 'boss']];
  return prefixes.find(([prefix]) => id.startsWith(prefix))?.[1] || 'catalog';
}

function archiveBaseline(db) {
  const groups = new Map();
  const when = stamp();
  function add(feed, id, kind, data) {
    if (!groups.has(feed)) groups.set(feed, []);
    groups.get(feed).push({id, kind, data});
  }
  function addJob(job) {
    if (job.demo) return;
    for (const source of job.sources) add(baselineFeed(source.id), source.id, 'baseline-job', {...job, sources:[source]});
  }
  for (const job of getCatalog(db).jobs) addJob(job);
  for (const row of db.prepare('SELECT data FROM duplicate_candidates').all()) addJob(sqlJson(row));
  for (const row of db.prepare("SELECT data FROM reviews WHERE owner IS NULL AND json_extract(data,'$.sourceId') IS NOT NULL").all()) {
    const review = sqlJson(row);
    add('partner-reviews', review.id, 'baseline-review', review);
  }
  for (const [feed, rows] of groups) archiveObservations(db, feed, when, rows);
}

export function getCatalog(db, includeVersion = false) {
  // Jobs, sources and reviews must come from the same committed snapshot when a CLI sync runs concurrently.
  db.exec('SAVEPOINT read_catalog');
  try {
    const data = readCatalog(db);
    if (includeVersion) data.version = catalogVersion(db);
    return data;
  }
  finally { db.exec('RELEASE read_catalog'); }
}

function readCatalog(db) {
  const jobs=db.prepare('SELECT data FROM jobs ORDER BY rowid').all().map(sqlJson);
  const byId=new Map(jobs.map(j=>[j.id,j]));
  for (const j of jobs) { j.sources=[]; j.changes=[]; }
  for (const row of db.prepare('SELECT job_id,data FROM job_sources ORDER BY rowid').all()) byId.get(row.job_id).sources.push(sqlJson(row));
  for (const row of db.prepare('SELECT job_id,data FROM job_changes ORDER BY rowid DESC').all()) byId.get(row.job_id).changes.push(sqlJson(row));
  const reviews=db.prepare("SELECT data FROM reviews WHERE status='published' ORDER BY rowid DESC").all().map(sqlJson);
  return {jobs,reviews};
}

function required(value,name) {
  if (typeof value !== 'string' || !value.trim()) invalid('缺少有效字段 '+name);
  return value.trim();
}
// Interview details are optional: absent values pass, anything present must be well formed.
export function interviewFacts(input) {
  const facts = {};
  if (input.rounds !== undefined && input.rounds !== null && input.rounds !== '') {
    if (!Number.isInteger(input.rounds) || input.rounds < 1 || input.rounds > 20) invalid('面试轮次需为 1 至 20 的整数');
    facts.rounds = input.rounds;
  }
  const takeHome = typeof input.takeHome === 'string' ? input.takeHome.trim() : '';
  if (takeHome.length > 40) invalid('作业耗时最多 40 字');
  if (takeHome) facts.takeHome = takeHome;
  if (input.responseDays !== undefined && input.responseDays !== null && input.responseDays !== '') {
    if (!Number.isInteger(input.responseDays) || input.responseDays < 0 || input.responseDays > 365) invalid('反馈用时需为 0 至 365 的整数（天）');
    facts.responseDays = input.responseDays;
  }
  return facts;
}
function safeLink(url,allowEmpty=false) {
  if (allowEmpty && !url) return;
  const target=new URL(url);
  if (!['http:','https:'].includes(target.protocol) || target.username || target.password) invalid('来源链接无效');
}
function writeSource(db,job,s) {
  required(s.id,'source.id');
  safeLink(s.url,job.demo);
  if (!['open','closed','unknown'].includes(s.status)) invalid('无效渠道状态');
  const prev=db.prepare('SELECT job_id,data FROM job_sources WHERE id=?').get(s.id);
  if(prev && prev.job_id!==job.id) invalid('来源编号与另一岗位冲突');
  let data=s;
  if (s.checkError && prev) {
    const last=sqlJson(prev);
    data={...last,checkError:s.checkError,attemptedAt:s.attemptedAt||stamp()};
  }
  db.prepare(`INSERT INTO job_sources VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data`).run(s.id,job.id,JSON.stringify(data));
  // A fresh check updates provenance without counting it as a change to the posting.
  const content = ({checkedAt,capturedAt,attemptedAt,checkError,detailCheckedAt,detailAttemptedAt,detailError,...fields}) => fields;
  return !prev || !isDeepStrictEqual(content(data), content(sqlJson(prev)));
}
function applyChanges(db,job,previous,changes) {
  for (const update of changes) {
    const key=required(update.id,'change.id');
    const body=required(update.body,'change.body');
    // A supplementary notice may be published on the original page, so its link is optional for every job.
    safeLink(update.url,true);
    const before={}, after={};
    for (const field of ['deadline','major','method','audience','code','start','conditions','attachmentUrl','contact']) {
      const oldValue=field==='deadline'?previous?.deadline:previous?.publicInfo?.[field];
      const newValue=field==='deadline'?job.deadline:job.publicInfo?.[field];
      if (JSON.stringify(oldValue)!==JSON.stringify(newValue)) {
        before[field]=oldValue??''; after[field]=newValue??'';
      }
    }
    const event={...update,before:update.before??before,after:update.after??after};
    const saved=db.prepare('INSERT OR IGNORE INTO job_changes VALUES(?,?,?)').run(job.id,key,JSON.stringify(event));
    if (!saved.changes || !previous) continue;
    db.prepare(`INSERT OR IGNORE INTO notifications(user_id,job_id,event_key,body,created_at)
      SELECT user_id,job_id,?,?,? FROM tracks WHERE job_id=? AND saved=1`).run(key,body,stamp(),job.id);
    if (before.deadline!==undefined) {
      const deadline=job.deadline||'';
      const remindAt=deadline.length===10?deadline+'T23:59:59+08:00':deadline;
      db.prepare("UPDATE tracks SET remind_at=? WHERE job_id=? AND remind_kind='deadline'").run(remindAt,job.id);
    }
  }
}

export function writeJob(db,input,allowSeparate=false,observedAt=null) {
  let {id,sources,changes=[],...data}=input;
  for(const [k,v] of Object.entries({id,title:data.title,company:data.company,city:data.city})) required(v,k);
  if(!['public','enterprise'].includes(data.type) || !Array.isArray(sources) || !sources.length) invalid('岗位类型或来源无效');
  // Some manual channels show a day-only check date. Keep their exact capture time for comparisons after a merge.
  if (observedAt) sources = sources.map(s => s.checkedAt === observedAt ? s : {...s,capturedAt:observedAt});
  if(data.publicInfo?.attachmentUrl) safeLink(data.publicInfo.attachmentUrl);
  if(data.deadline && !Number.isFinite(Date.parse(data.deadline))) invalid('报名截止日期无效');
  const alias=db.prepare('SELECT job_id FROM job_aliases WHERE alias=?').get(id);
  const owners=new Set(sources.map(s=>db.prepare('SELECT job_id FROM job_sources WHERE id=?').get(s.id)?.job_id).filter(Boolean));
  if (owners.size>1 || (alias && owners.size && !owners.has(alias.job_id))) invalid('来源分属不同岗位，需人工核对');
  const canonical=alias?.job_id || [...owners][0] || id;
  if(canonical!==id && db.prepare('SELECT 1 FROM jobs WHERE id=?').get(id)) invalid('岗位编号与来源冲突');
  const prev=db.prepare('SELECT data FROM jobs WHERE id=?').get(canonical);
  const previous=prev && sqlJson(prev);
  if(!previous && !allowSeparate) {
    const match=db.prepare('SELECT id FROM jobs WHERE company=? AND city=? AND title=? LIMIT 1').get(data.company,data.city,data.title);
    if(match) {
      db.prepare('INSERT OR REPLACE INTO duplicate_candidates VALUES (?,?,?)').run(id,match.id,JSON.stringify({...input,sources}));
      return 'pending';
    }
  }
  if(previous && (data.company!==previous.company || data.type!==previous.type)) invalid('用人单位或岗位类型不匹配');
  if (changes.length && previous && changes.every(e=>db.prepare('SELECT 1 FROM job_changes WHERE job_id=? AND event_key=?').get(canonical,e.id))) return 'unchanged';
  let job={...data,id:canonical};
  if (observedAt && previous) {
    const incomingIds = new Set(sources.map(s => s.id));
    const channels = db.prepare('SELECT id,data FROM job_sources WHERE job_id=?').all(canonical);
    if (channels.some(row => {
      if (incomingIds.has(row.id)) return false;
      const source = sqlJson(row);
      return Date.parse(source.capturedAt || source.checkedAt) > Date.parse(observedAt);
    })) job = previous;
  }
  db.prepare('INSERT OR IGNORE INTO companies VALUES (?)').run(job.company);
  db.prepare(`INSERT INTO jobs VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,city=excluded.city,data=excluded.data`)
    .run(canonical,job.company,job.title,job.city,JSON.stringify(job));
  const changedSources = sources.map(s => writeSource(db,job,s));
  if(canonical!==id) db.prepare('INSERT OR IGNORE INTO job_aliases VALUES(?,?)').run(id,canonical);
  applyChanges(db,job,previous,changes);
  if (!previous) return 'added';
  return changes.length || changedSources.includes(true) || !isDeepStrictEqual(job, previous) ? 'updated' : 'unchanged';
}

// A public-notice correction is filed against one job: the new values overwrite the live record,
// while applyChanges keeps the previous values, the notice text and the supplementary link as one event.
export function recordChange(db,jobId,change,patch={}) {
  return transaction(db,()=>{
    const row=db.prepare('SELECT data FROM jobs WHERE id=?').get(jobId);
    if(!row) throw Object.assign(new Error('岗位不存在'),{status:404});
    const current=sqlJson(row);
    // Channels live in their own table and are written back unchanged alongside the corrected values.
    const sources=db.prepare('SELECT data FROM job_sources WHERE job_id=? ORDER BY rowid').all(jobId).map(sqlJson);
    if(!sources.length) invalid('该岗位没有来源记录');
    const previous={...current,sources};
    const date=change.date||'';
    if(date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)))) invalid('变更日期无效');
    const next={...previous,...patch,deadline:patch.deadline??previous.deadline,
      publicInfo:{...(previous.publicInfo||{}),...(patch.publicInfo||{})},
      changes:[{id:required(change.id,'变更编号'),date,body:required(change.body,'变更说明'),url:change.url||''}]};
    return writeJob(db,next);
  });
}

export function mergeCandidate(db,incoming,decision) {
  if(!['merge','separate'].includes(decision)) invalid('选择 merge 或 separate');
  return transaction(db,()=>{
    const row=db.prepare('SELECT * FROM duplicate_candidates WHERE incoming=?').get(incoming);
    if(!row) invalid('没有该待核对项');
    if(decision==='merge') db.prepare('INSERT INTO job_aliases VALUES(?,?)').run(incoming,row.target);
    const candidate = sqlJson(row);
    const times = candidate.sources.map(s => Date.parse(s.capturedAt || s.checkedAt)).filter(Number.isFinite);
    writeJob(db,candidate,true,times.length ? new Date(Math.max(...times)).toISOString() : null);
    db.prepare('DELETE FROM duplicate_candidates WHERE incoming=?').run(incoming);
  });
}
function writeCatalog(db,payload,observedAt=null) {
  if (!Array.isArray(payload.jobs) && !Array.isArray(payload.reviews)) invalid('导入文件需要 jobs 或 reviews 数组');
  const counts={added:0,updated:0,pending:0,unchanged:0};
  for(const j of payload.jobs||[]) counts[writeJob(db,j,false,observedAt)]++;
  for(const r of payload.reviews||[]) {
    required(r.id,'review.id'); required(r.body,'review.body'); required(r.source,'review.source');
    if(!['面试','在职'].includes(r.type)) invalid('不支持的评价类型');
    const j=db.prepare('SELECT data FROM jobs WHERE id=?').get(r.jobId);
    if(!j) invalid('找不到评价对应的岗位');
    const job=sqlJson(j);
    const {rounds,takeHome,responseDays,...rest}=r;
    const data={...rest,...(r.type==='面试'?interviewFacts(r):{}),company:job.company,category:job.category,city:job.city,demo:Boolean(job.demo||r.demo)};
    db.prepare(`INSERT INTO reviews VALUES(?,?,NULL,'published',?)
      ON CONFLICT(id) DO UPDATE SET data=excluded.data,job_id=excluded.job_id WHERE owner IS NULL`)
      .run(r.id,r.jobId,JSON.stringify(data));
  }
  return counts;
}
export function importCatalog(db,payload) {return transaction(db,()=>writeCatalog(db,payload));}
export function applyFeedSnapshot(db,board,jobs,when,prefix='gh-'+board+'-',metrics={}) {
  return transaction(db,()=>{
    const observed = jobs.flatMap(job => job.sources.map(source => ({
      id:source.id, kind:'job', data:{...job, sources:[source]}
    })));
    archiveObservations(db,board,when,observed);
    const latest=db.prepare('SELECT max(checked_at) AS latest FROM catalog_runs WHERE feed=? AND result LIKE ?').get(board,'{%');
    if(latest.latest>=when) return {stale:true};
    const counts={...writeCatalog(db,{jobs},when),...metrics};
    const liveIds=new Set(jobs.flatMap(job=>job.sources.map(s=>s.id)));
    const removed = [];
    counts.closed = closeMissing(db,prefix,liveIds,when,removed);
    if (removed.length) archiveObservations(db,board,when,removed);
    db.prepare('INSERT INTO catalog_runs(feed,checked_at,result) VALUES(?,?,?)').run(board,when,JSON.stringify(counts));
    return counts;
  });
}
function closeMissing(db,prefix,liveIds,when,removed) {
  let closed = 0;
  for(const row of db.prepare("SELECT id,job_id,data FROM job_sources WHERE id GLOB ?").all(prefix+'*')) {
    if(liveIds.has(row.id)) continue;
    const s=sqlJson(row);
    if(s.status==='closed' && !s.checkError) continue;
    if(s.status!=='closed') {
      closed++;
      removed.push({id:s.id, kind:'closed', data:{jobId:row.job_id, status:'closed', url:s.url}});
    }
    db.prepare('UPDATE job_sources SET data=? WHERE id=?').run(JSON.stringify({...s,status:'closed',checkedAt:when,checkError:''}),row.id);
  }
  for (const row of db.prepare('SELECT incoming,data FROM duplicate_candidates WHERE incoming GLOB ?').all(prefix+'*')) {
    const sources = sqlJson(row).sources;
    if (sources.every(s => s.id.startsWith(prefix) && !liveIds.has(s.id))) {
      for (const s of sources) removed.push({id:s.id,kind:'closed',data:{candidateId:row.incoming,status:'closed',url:s.url}});
      db.prepare('DELETE FROM duplicate_candidates WHERE incoming=?').run(row.incoming);
    }
  }
  return closed;
}
export function moderate(db,id,status) {
  if(!['published','rejected'].includes(status)) invalid('审核结果无效');
  const r=db.prepare("UPDATE reviews SET status=? WHERE id=? AND status='pending'").run(status,id);
  if(!r.changes) invalid('该条评价不在待审核队列');
}

export async function handleCatalog(req,res,{db,user,pathname,readJson,send}) {
  const mine=pathname==='/api/reviews/mine' && req.method==='GET';
  const create=pathname==='/api/reviews' && req.method==='POST';
  const report=pathname==='/api/reports' && req.method==='POST';
  const edited=pathname?.match(/^\/api\/reviews\/([\w-]+)$/);
  if (!mine && !create && !report && !(edited && ['DELETE','PATCH'].includes(req.method))) return false;
  const answer=(code,value)=>{send(res,code,value);return true;};
  if (!user) return answer(401,{error:'请先登录'});
  if (mine) {
    const rows=db.prepare('SELECT status,data FROM reviews WHERE owner=? ORDER BY rowid DESC').all(user.id);
    return answer(200,{reviews:rows.map(r=>({...sqlJson(r),status:r.status}))});
  }
  if(report) {
    const b=await readJson(req);
    if(!b || typeof b.reason!=='string'||!b.reason.trim()||b.reason.length>1600) return answer(400,{error:'请填写报错原因（最多 1600 字）'});
    if(!db.prepare('SELECT 1 FROM job_sources WHERE id=? AND job_id=?').get(String(b.sourceId),String(b.jobId))) return answer(404,{error:'未找到该渠道'});
    db.prepare('INSERT INTO source_reports(source_id,user_id,reason,created_at) VALUES(?,?,?,?)').run(b.sourceId,user.id,b.reason.trim(),stamp());
    return answer(201,{ok:true});
  }
  const old=edited && db.prepare('SELECT * FROM reviews WHERE id=? AND owner=?').get(edited[1],user.id);
  if(edited && (!old || old.status==='withdrawn')) return answer(404,{error:'找不到该投稿'});
  if(req.method==='DELETE') {
    db.prepare("UPDATE reviews SET status='withdrawn' WHERE id=? AND owner=?").run(edited[1],user.id);
    return answer(200,{ok:true});
  }
  const b=await readJson(req);
  if(!b || typeof b.body!=='string' || b.body.trim().length<5 || b.body.length>3000 || !['在职','面试'].includes(b.type)) return answer(400,{error:'请选择体验类型，并填写 5 至 3000 字的经历'});
  if(typeof b.date!=='string'||!/^\d{4}-\d{2}(?:-\d{2})?$/.test(b.date)||!Number.isFinite(Date.parse(b.date))) return answer(400,{error:'请选择有效的体验时间'});
  const row=db.prepare('SELECT data FROM jobs WHERE id=?').get(old?.job_id||String(b.jobId));
  if(!row) return answer(404,{error:'岗位不存在'});
  let facts={};
  try { facts=b.type==='面试'?interviewFacts(b):{}; }
  catch (error) { return answer(400,{error:error.message}); }
  const j=sqlJson(row), id=old?.id||randomUUID();
  const data={id,jobId:j.id,company:j.company,category:j.category,city:j.city,type:b.type,date:b.date,body:b.body.trim(),source:'本站匿名投稿',demo:j.demo,...facts};
  db.prepare(`INSERT INTO reviews VALUES(?,?,?,'pending',?) ON CONFLICT(id) DO UPDATE SET status='pending',data=excluded.data`)
    .run(id,j.id,user.id,JSON.stringify(data));
  return answer(old?200:201,{id,status:'pending'});
}
