export function chinaDay(date = new Date()) {
  return new Date(date.getTime() + 8 * 3600000).toISOString().slice(0, 10);
}
export function isEnded(job) {
  const deadline = job.deadline || '';
  if (deadline && (deadline.length === 10 ? deadline < chinaDay() : Date.parse(deadline) <= Date.now())) return true;
  return Boolean(job.sources?.length && job.sources.every(source=>source.status === 'closed'));
}
const text = value => (Array.isArray(value) ? value.join(' ') : String(value ?? '')).toLocaleLowerCase();
// Title hits outrank employer, city, tag and category hits, which outrank mentions inside the description.
export function relevance(job, terms) {
  const info = job.publicInfo || {};
  const heading = text(job.title), identity = text([job.company, job.category, job.city, job.district, ...(job.tags || [])]);
  const description = text([job.industry, job.education, job.experience, info.major, info.code, ...(job.duties || []), ...(job.requirements || [])]);
  return terms.reduce((score, term) => score + (heading.includes(term) ? 4 : 0) + (identity.includes(term) ? 2 : 0) + (description.includes(term) ? 1 : 0), 0);
}
export function listJobs(jobs, filter = {}) {
  const terms = String(filter.q || '').trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const matches = [];
  for (const job of jobs) {
    const info = job.publicInfo || {};
    if (!filter.ended && isEnded(job)) continue;
    if (filter.type && job.type !== filter.type) continue;
    if (filter.city && job.city !== filter.city) continue;
    if (filter.experience && job.experience !== filter.experience) continue;
    if (filter.education && job.education !== filter.education) continue;
    if (filter.major && !String(info.major || '').includes(filter.major)) continue;
    if (filter.audience && !String(info.audience || '').includes(filter.audience)) continue;
    if (filter.unit && !job.company.includes(filter.unit)) continue;
    if (filter.until && (!job.deadline || job.deadline.slice(0,10)>filter.until)) continue;
    if (filter.salary && !(Number(job.salaryMax) >= Number(filter.salary))) continue;
    if (filter.realOnly && job.demo) continue;
    // Every term has to appear somewhere, as before; the per-term weights only decide the order.
    const scores = terms.map(term => relevance(job, [term]));
    if (scores.some(score => !score)) continue;
    matches.push({ job, score: scores.reduce((sum, score) => sum + score, 0) });
  }
  const byTime = (a,b) => (b.updatedAt || '').localeCompare(a.updatedAt || '');
  const order = compare => matches.sort((a,b)=>compare(a.job,b.job)).map(m=>m.job);
  if (filter.sort === 'deadline') return order((a,b)=>(a.deadline || '9999').localeCompare(b.deadline || '9999'));
  if (filter.sort === 'salary') return order((a,b)=>Number(b.salaryMax || 0)-Number(a.salaryMax || 0));
  if (filter.sort === 'updated') return order(byTime);
  // The default order puts the closest textual matches first and breaks ties by recency.
  return matches.sort((a,b)=>b.score - a.score || byTime(a.job, b.job)).map(m=>m.job);
}
