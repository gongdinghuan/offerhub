import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { getCatalog, initCatalog } from '../lib/catalog.mjs';
import { syncGreenhouse } from '../lib/import-greenhouse.mjs';
import { syncVeeva } from '../lib/import-lever.mjs';

function database(t) {
  const db = new DatabaseSync(':memory:');
  initCatalog(db);
  t.after(() => db.close());
  return db;
}

test('Greenhouse requests rich content and respects role, qualification and benefit boundaries', async t => {
  const db = database(t);
  const markup = '<h3>You Will</h3><ul><li>Build <b>APIs</b> &amp; integrations.</li></ul>' +
    '<h3>You Have</h3><ul><li>Knowledge of SQL.</li></ul><h3>Benefits</h3><p>Lunch.</p>' +
    '<script>discard this text</script>';
  const post = { id: 5288093008, title:'Full-Stack Engineer', updated_at:'2026-11-15T08:00:00Z',
    location:{name:'Shanghai, China'},absolute_url:'https://example.com/jobs/5288093008',
    content:markup.replaceAll('<','&lt;').replaceAll('>','&gt;') };
  async function run() {
    await syncGreenhouse(db,'zennioptical',async url => {
      assert.equal(new URL(url).searchParams.get('content'),'true');
      return {ok:true,json:async()=>({jobs:[post],meta:{total:1}})};
    });
    return getCatalog(db).jobs.find(j=>j.id==='gh-zennioptical-5288093008');
  }
  let job = await run();
  assert.deepEqual(job.duties, ['Build APIs & integrations.']);
  assert.deepEqual(job.requirements, ['Knowledge of SQL.']);
  assert.equal(job.title, '全栈工程师');
  post.title = 'Cloud Reliability Engineer';
  job = await run();
  assert.equal(job.title, post.title);
  assert.equal(job.updatedAt, post.updated_at);
});

test('Lever imports labelled lists and preserves foreign annual salary denomination on updates', async t => {
  const db = database(t);
  const original = {id:'data-engineer', text:'Data Engineer', hostedUrl:'https://jobs.lever.co/veeva/data-engineer',
    createdAt:Date.UTC(2026,3,8), categories:{location:'China - Shanghai'},
    salaryRange:{min:80000,max:95000,currency:'USD',interval:'per-year'},
    lists:[{text:'What You’ll Do',content:'<li>Design models.</li><li>Maintain pipelines.</li>'},
      {text:'Requirements',content:'<li>Experience with ETL.</li>'},
      {text:'Nice to Have',content:'<li>Python.</li>'}, {text:'Perks',content:'<li>Lunch.</li>'}]};
  async function run(post) {
    await syncVeeva(db,async()=>({ok:true,json:async()=>[post]}));
    return getCatalog(db).jobs.find(j=>j.id==='lever-veeva-sh-data-engineer');
  }
  let job = await run(original);
  assert.deepEqual(job.duties,['Design models.','Maintain pipelines.']);
  assert.deepEqual(job.requirements,['Experience with ETL.','加分项：Python.']);
  assert.equal(job.sources[0].createdAt,'2026-04-08T00:00:00.000Z');
  assert.match(job.salary,/USD/);
  assert.match(job.salary,/年/);
  assert.equal(job.salaryMin,null);
  assert.equal(job.salaryMax,null);
  const monthly = {...original, text:'Senior Data Engineer',salaryRange:{min:14000,max:18000,currency:'CNY',interval:'per-month'}};
  job = await run(monthly);
  assert.equal(job.title,monthly.text);
  assert.equal(job.salaryMax,18000);
  assert.equal(job.sources[0].salary,job.salary);
  delete monthly.salaryRange;
  job = await run(monthly);
  assert.equal(job.salary,'未披露');
  assert.equal(job.salaryMax,null);
});
