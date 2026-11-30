import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { interviewFacts, transaction } from './catalog.mjs';
import { snapshotWriter } from './import-snapshot.mjs';

function invalid(message) {
  throw Object.assign(new Error(message), { status: 400 });
}

function field(value, name, limit) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > limit) {
    invalid(`${name}应为 1 至 ${limit} 字的文本`);
  }
  return value.trim();
}

function experienceDate(value) {
  const date = field(value, '经历日期', 10);
  if (!/^\d{4}-(0[1-9]|1[0-2])(?:-\d{2})?$/.test(date)) invalid('经历日期应为 YYYY-MM 或 YYYY-MM-DD');
  const day = date.length === 7 ? date + '-01' : date;
  const parsed = new Date(day + 'T00:00:00Z');
  const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day || day > today) {
    invalid('经历日期无效或晚于今天');
  }
  return date;
}

// The link is shown to readers. Importing a snapshot never sends a request to this URL.
function originalLink(value) {
  const address = field(value, '原文链接', 2048);
  if (!URL.canParse(address)) invalid('原文链接无效');
  const url = new URL(address);
  const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
  if (url.protocol !== 'https:' || url.username || url.password || !hostname.includes('.') ||
      isIP(hostname) || /\.(?:localhost|local|internal)$/.test(hostname)) {
    invalid('原文链接应为公开网站的 HTTPS 地址');
  }
  return url.href;
}

function normalize(input, job, sourceId, sourceName) {
  const externalId = field(input.externalId, '外部评价编号', 200);
  for (const [key, name] of [['company', '用人单位'], ['city', '城市'], ['category', '岗位类别']]) {
    if (field(input[key], name, 200) !== job[key]) invalid(name + '与该岗位不匹配');
  }
  if (!['面试', '在职'].includes(input.type)) invalid('体验类型应为面试或在职');
  const body = field(input.body, '评价正文', 3000);
  if (body.length < 5) invalid('评价正文至少 5 字');
  const digest = createHash('sha256').update(JSON.stringify([sourceId, externalId])).digest('hex');
  return {
    id: 'partner-' + digest, jobId: job.id, company: job.company, city: job.city,
    category: job.category, type: input.type, date: experienceDate(input.date), body,
    source: sourceName, sourceId, externalId, sourceUrl: originalLink(input.sourceUrl),
    demo: Boolean(job.demo || input.demo === true),
    ...(input.type === '面试' ? interviewFacts(input) : {}),
  };
}

// Snapshots are incremental: an omitted review keeps its existing content and moderation state.
export function importPartnerReviews(db, payload) {
  const run = db.prepare("INSERT INTO catalog_runs(feed,checked_at,result) VALUES('partner-reviews',?,?)");
  const checkedAt = new Date().toISOString();
  try {
    return transaction(db, () => {
      const snapshot = snapshotWriter(db, 'partner-reviews', payload?.capturedAt, checkedAt);
      const counts = writeReviews(db, payload, snapshot);
      run.run(snapshot.when, JSON.stringify(counts));
      return counts;
    });
  } catch (error) {
    run.run(checkedAt, '失败：' + error.message.slice(0, 300));
    throw error;
  }
}

function writeReviews(db, payload, snapshot) {
  if (!Array.isArray(payload?.reviews) || payload.reviews.length > 500) {
    invalid('评价快照需包含 reviews 数组，每批最多 500 条');
  }
  const sourceId = field(payload.sourceId, '来源标识', 64);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(sourceId)) invalid('来源标识应由小写字母、数字或短横线组成');
  const sourceName = field(payload.sourceName, '来源名称', 120);
  const readJob = db.prepare('SELECT data FROM jobs WHERE id=?');
  const readReview = db.prepare('SELECT owner, data FROM reviews WHERE id=?');
  const insertReview = db.prepare("INSERT INTO reviews(id,job_id,owner,status,data) VALUES (?,?,NULL,'pending',?)");
  const updateReview = db.prepare("UPDATE reviews SET job_id=?,status='pending',data=? WHERE id=? AND owner IS NULL");

  const counts = { added: 0, updated: 0, unchanged: 0, pending: 0 };
  const seen = new Map();
  const observations = [];
  for (const [index, row] of payload.reviews.entries()) {
    try {
      const jobId = field(row?.jobId, '岗位编号', 200);
      const job = readJob.get(jobId);
      if (!job) invalid('找不到对应岗位 ' + jobId);
      const review = normalize(row, JSON.parse(job.data), sourceId, sourceName);
      const data = JSON.stringify(review);
      if (seen.has(review.id) && seen.get(review.id) !== data) invalid('同批次出现外部编号相同但内容冲突的评价');
      if (!seen.has(review.id)) observations.push({id:review.id,kind:'review',data:review});
      seen.set(review.id, data);
      const existing = readReview.get(review.id);
      if (existing) {
        const previous = JSON.parse(existing.data);
        if (existing.owner !== null || previous.sourceId !== sourceId || previous.externalId !== review.externalId) {
          invalid('评价编号已被另一来源使用');
        }
      }
      if (!snapshot.advance(review.id, counts)) continue;
      if (existing) {
        if (existing.data === data) {
          counts.unchanged++;
          continue;
        }
        updateReview.run(review.jobId, data, review.id);
        counts.updated++;
      } else {
        insertReview.run(review.id, review.jobId, data);
        counts.added++;
      }
      counts.pending++;
    } catch (error) {
      if (error.status !== 400) throw error;
      invalid(`第 ${index + 1} 条评价：${error.message}`);
    }
  }
  snapshot.archive(observations);
  return counts;
}
