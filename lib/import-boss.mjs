import { getCatalog, transaction, writeJob } from './catalog.mjs';
import { isDeepStrictEqual } from 'node:util';
import { snapshotWriter } from './import-snapshot.mjs';

// Shapes are what the boss-zp connector returns for the page open in the signed-in browser:
// jobId, jobName, companyName, salary, location "金华·义乌市·北苑", experience, degree, tags.
// The connector exposes neither the description nor a link, so the card carries the list fields only.
export const bossHost = 'https://www.zhipin.com/job_detail/';
const categories = [
  [['销售', '业务员', '客户经理', '商务'], '销售'],
  [['工程师', '开发', '程序员', '架构', '运维', '测试', '算法'], '研发'],
  [['设计师', '设计'], '设计'],
  [['客服'], '客服'],
  [['运营', '主播', '电商'], '运营'],
  [['产品经理', '产品总监'], '产品经理'],
  [['会计', '财务', '出纳'], '财务'],
  [['人事', '人力', '行政', '文员', '招聘'], '人事'],
  [['教师', '老师', '教研'], '教育'],
  [['数据分析', '数据挖掘'], '数据分析'],
];
const categoryOf = title => (categories.find(([words]) => words.some(word => title.includes(word))) || [,'其他'])[1];
// "8-12K" and "8千-1.2万" style ranges feed the salary filter; anything else stays unparsed.
function salaryRange(text) {
  const match = /^(\d+(?:\.\d+)?)(K|千|万|元)?\s*[-~～至]\s*(\d+(?:\.\d+)?)(K|千|万|元)?(?:\/月)?(?:\s*[·•]\s*\d{1,2}薪)?$/i.exec(text);
  if (!match) return [null, null];
  const unit = value => value === '万' ? 10000 : /^(千|k)$/i.test(value) ? 1000 : 1;
  const low = Math.round(Number(match[1]) * unit(match[2] || match[4]));
  const high = Math.round(Number(match[3]) * unit(match[4] || match[2]));
  return low > 0 && high >= low && (match[2] || match[4]) ? [low, high] : [null, null];
}

export function fromBoss(posts, existing = new Map(), checkedAt = new Date().toISOString()) {
  if (!Array.isArray(posts)) throw new Error('快照需要是职位数组');
  const day = checkedAt.slice(0, 10);
  const seen = new Map();
  for (const post of posts) {
    if (!post || !/^[\w-]+$/.test(String(post.jobId || '')) || typeof post.jobName !== 'string' || !post.jobName.trim()) continue;
    const key = String(post.jobId);
    if (seen.has(key) && !isDeepStrictEqual(seen.get(key),post)) throw new Error('同一快照的职位信息冲突：' + key);
    seen.set(key, post);
  }
  return [...seen.values()].map(post => {
    const id = 'boss-' + post.jobId;
    // Earlier imports may carry fields an editor filled in by hand; the feed only owns the fields it shows.
    const prev = existing.get(id), last = prev?.sources?.find(source => source.id === id);
    const [city, ...rest] = String(post.location || '').split('·').map(part => part.trim()).filter(Boolean);
    const company = String(post.companyName || '').trim() || '用人单位未披露';
    const salary = String(post.salary || '').trim() || '未披露';
    const [salaryMin, salaryMax] = salaryRange(salary);
    const tags = (Array.isArray(post.tags) ? post.tags : []).map(tag => String(tag).trim())
      .filter(tag => tag && tag !== post.experience && tag !== post.degree).slice(0, 8);
    const category = categoryOf(post.jobName);
    const feed = { title: post.jobName.trim(), company, city: city || '城市未披露', district: rest.join(' · '),
      education: post.degree || '未披露', experience: post.experience || '未披露', salary, salaryMin, salaryMax, tags };
    // The update time moves only when something the feed shows actually changed, so the list stays stable.
    const changed = !prev || Object.keys(feed).some(key => JSON.stringify(feed[key]) !== JSON.stringify(prev[key]));
    return {
      id, type: 'enterprise', ...feed,
      industry: prev?.industry || '未披露', category: prev?.category && prev.category !== '其他' ? prev.category : category,
      deadline: '', logo: prev?.logo || company.slice(0, 1), color: prev?.color || '#3f7fd6',
      duties: prev?.duties || ['职责与要求请查阅 BOSS 直聘上的岗位原文。'], requirements: prev?.requirements || [],
      demo: false, publicInfo: null, updatedAt: changed ? day : prev.updatedAt, changes: [],
      sources: [{ ...last, id, name: 'BOSS 直聘', publisher: company, url: bossHost + post.jobId + '.html', salary, status: 'open',
        baseSalary: last?.baseSalary || '未披露', publishedAt: last?.publishedAt || '', checkedAt: day, checkError: '', sourceTitle: post.jobName.trim() }],
    };
  });
}

// The connector reports one visible page, not a complete board, so a listing missing from a new
// snapshot is never closed; only records that appear are added or refreshed.
export function importBoss(db, payload) {
  const checkedAt = new Date().toISOString();
  const run = db.prepare("INSERT INTO catalog_runs(feed,checked_at,result) VALUES('boss',?,?)");
  try {
    return transaction(db, () => {
      const snapshot = snapshotWriter(db, 'boss', payload?.capturedAt, checkedAt);
      const posts = Array.isArray(payload) ? payload : payload?.jobs;
      const observed = fromBoss(posts, new Map(), snapshot.when);
      if (!observed.length) throw new Error('快照里没有有效的职位');
      snapshot.archive(observed.map(job => ({id:job.id, kind:'job', data:job})));
      const existing = new Map(getCatalog(db).jobs.flatMap(job => job.sources.map(source => [source.id, job])));
      const jobs = fromBoss(posts, existing, snapshot.when);
      const counts = {added:0, updated:0, pending:0, unchanged:0};
      for (const job of jobs) {
        if (snapshot.advance(job.id, counts)) counts[writeJob(db, job,false,snapshot.when)]++;
      }
      run.run(snapshot.when, JSON.stringify(counts));
      return counts;
    });
  } catch (error) {
    run.run(checkedAt, '失败：' + error.message.slice(0, 300));
    throw error;
  }
}
