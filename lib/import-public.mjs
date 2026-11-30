import { createHash } from 'node:crypto';
import { transaction, writeJob } from './catalog.mjs';
import { archiveObservations } from './history.mjs';

const base = 'https://rsj.sh.gov.cn/tzpgg_17408/';
const board = 'sh-public';
const prefix = 'sh-public-';
const office = '上海市人社局';

function plain(html) {
  return html.replace(/<[^>]+>/g, '').replace(/&(?:nbsp|emsp|ensp);|&#160;/gi, ' ').replace(/&[mn]dash;/gi,'—')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ').trim();
}

async function readPage(fetcher, url) {
  const response = await fetcher(url, { headers: {accept:'text/html'}, redirect:'error', signal:AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error('公告来源返回 HTTP ' + response.status);
  return response.text();
}

function listNotices(html) {
  const list = html.match(/<ul\b[^>]*class=["'][^"']*\blist-date\b[^"']*["'][^>]*>([\s\S]*?)<\/ul>/i);
  if (!list) throw new Error('未识别官方公告列表');
  const notices = new Map();
  for (const [row] of list[1].matchAll(/<li\b[^>]*>[\s\S]*?<\/li>/gi)) {
    const href = row.match(/<a\b[^>]*\bhref=["']([^"']+)["']/i)?.[1];
    const date = row.match(/<span\b[^>]*class=["']time["'][^>]*>\s*(\d{4}-\d{2}-\d{2})\s*<\/span>/i)?.[1];
    const url = href && new URL(href, base);
    const match = url?.href.match(/^https:\/\/rsj\.sh\.gov\.cn\/tzpgg_17408\/\d{8}\/(?:t\d+_(\d+)|([0-9a-f]{32}))\.html$/);
    if (!match || !date) throw new Error('公告列表条目缺少官方原文链接或发布日期');
    notices.set(url.href, {id:prefix + (match[1] || match[2]), url:url.href, publishedAt:date});
  }
  if (!notices.size || notices.size > 100) throw new Error('公告列表数量异常');
  return [...notices.values()];
}

// Only an explicit registration end date can drive reminders. Multiple deadlines
// in one notice are left for individual verification against its original text.
function deadlineOf(text) {
  const dates = new Set();
  const ending = '(\\d{4})年(\\d{1,2})月(\\d{1,2})日(?:\\s*(\\d{1,2})[：:](\\d{2}))?';
  const fromToday = '(?:即日起?|(?:该|本)?公告发布之日起|发布之日起)\\s*(?:至|到|[—－-])';
  const patterns = [
    new RegExp('报名截止(?:时间|日期)?[为至到：:\\s]*(?:'+fromToday+')?\\s*'+ending,'g'),
    new RegExp('报名时间[：:从自\\s]*'+fromToday+'\\s*'+ending,'g'),
  ];
  const matches = patterns.flatMap(regex=>[...text.matchAll(regex)].map(match=>match.slice(1)));
  // A range sometimes omits the second year. Only infer it within the same calendar year.
  const range = /报名时间[从自：:\s]*(\d{4})年(\d{1,2})月\d{1,2}日(?:\s*\d{1,2}[：:]\d{2})?\s*(?:至|到|[—－-])\s*(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日(?:\s*(\d{1,2})[：:](\d{2}))?/g;
  for (const [,startYear,startMonth,endYear,month,day,hour,minute] of text.matchAll(range)) {
    if (endYear || +month >= +startMonth) matches.push([endYear || startYear,month,day,hour,minute]);
  }
  for (const [year,month,day,hour,minute] of matches) {
    const date = [year,month.padStart(2,'0'),day.padStart(2,'0')].join('-');
    const parsed = new Date(date+'T00:00:00Z');
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0,10) !== date) continue;
    if (hour && (+hour>23 || +minute>59)) continue;
    dates.add(hour ? date+'T'+hour.padStart(2,'0')+':'+minute+':00+08:00' : date);
  }
  return dates.size === 1 ? [...dates][0] : '';
}

function tablePositions(body) {
  const positions = new Map();
  for (const [,table] of body.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)) {
    if (/\b(?:colspan|rowspan)\s*=\s*["']?(?:[2-9]|\d{2,})/i.test(table)) continue;
    const rows = [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(([,row]) =>
      [...row.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(([,cell])=>plain(cell)));
    const header = rows.shift() || [];
    const name = header.indexOf('岗位名称'), code = header.findIndex(v=>v==='岗位代码'||v==='岗位编号');
    if (name < 0 || code < 0) continue;
    const major = header.findIndex(v=>v==='专业要求'||v==='专业');
    for (const row of rows) {
      if (row.length !== header.length || !row[name] || !row[code] || positions.has(row[code])) return [];
      positions.set(row[code], {title:row[name], code:row[code], major:row[major] || ''});
    }
  }
  return [...positions.values()];
}

function articleJobs(notice, html, checkedAt) {
  const heading = /<h2\b[^>]*\bid=["']ivs_title["'][^>]*>([\s\S]*?)<\/h2>/i.exec(html);
  if (!heading || !plain(heading[1]) || !/<meta\b[^>]*name=["']ColumnName["'][^>]*content=["']招聘公告["']/i.test(html)) {
    throw new Error('未识别公告正文：' + notice.url);
  }
  const title = plain(heading[1]);
  const body = html.slice(heading.index+heading[0].length).split(/<div\b[^>]*\bid=["']div_div["']/i)[0];
  const signature = [...body.matchAll(/<p\b[^>]*(?:align=["']right["']|text-align:\s*right)[^>]*>([\s\S]*?)<\/p>/gi)]
    .map(([,s])=>plain(s)).filter(v => v.length >= 2 && v.length <= 80 && !/^[\d〇零一二三四五六七八九十年月日.\s-]+$/.test(v)).at(-1);
  const links = [...body.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
    .map(([,href,label])=>({url:URL.canParse(href,notice.url)?new URL(href,notice.url):null,label:plain(label)}))
    .filter(a=>a.url?.origin==='https://rsj.sh.gov.cn' && a.url.pathname.startsWith('/cmsres/'));
  const attachment = links.find(a=>/岗位|计划/.test(a.label)) || links[0];
  const deadline = deadlineOf(plain(body));
  const positions = tablePositions(body);
  const rows = positions.length ? positions : [{title, code:'', major:''}];
  return rows.map(row=>{
    const id = row.code ? notice.id+'-'+createHash('sha256').update(row.code).digest('hex').slice(0,20) : notice.id;
    return {
      id, type:'public', title:row.title, company:signature || '招聘单位见公告', city:'地点见公告', district:'',
      category:row.code?'事业单位岗位':'招聘公告', industry:'事业单位', education:'见公告', experience:'见公告',
      salary:'见公告', salaryMin:null, salaryMax:null, deadline, logo:'公', color:'#176d68', tags:['上海公招',row.code?'岗位表':'招聘公告'],
      duties:[], requirements:[], updatedAt:notice.publishedAt, demo:false,
      publicInfo:{code:row.code, major:row.major, conditions:[], attachmentUrl:attachment?.url.href||'', attachmentLabel:attachment?.label||''},
      sources:[{id, url:notice.url, name:office, publisher:signature||office, status:'unknown', sourceTitle:title,
        publishedAt:notice.publishedAt, checkedAt, salary:'见公告', baseSalary:'未披露', checkError:''}],
    };
  });
}

// A rolling index is evidence that a notice exists, not an inventory of open
// positions. A notice leaving the front page never changes its saved status.
export async function syncPublic(db, fetcher=fetch) {
  const checkedAt = new Date().toISOString();
  const record = db.prepare('INSERT INTO catalog_runs(feed,checked_at,result) VALUES(?,?,?)');
  try {
    const notices = listNotices(await readPage(fetcher,base+'index.html'));
    const manual = db.prepare("SELECT 1 FROM job_sources WHERE json_extract(data,'$.url')=? AND id NOT GLOB ? LIMIT 1");
    const fetched = [];
    for (const notice of notices) {
      if (!manual.get(notice.url,prefix+'*')) fetched.push(...articleJobs(notice,await readPage(fetcher,notice.url),checkedAt));
    }
    return transaction(db,()=>{
      archiveObservations(db,board,checkedAt,fetched.map(job=>({id:job.id,kind:'job',data:job})));
      const latest = db.prepare("SELECT MAX(checked_at) AS t FROM catalog_runs WHERE feed=? AND result LIKE '{%'").get(board).t;
      if (latest >= checkedAt) return {stale:true,added:0,updated:0,pending:0,unchanged:0};
      const counts = {added:0, updated:0, pending:0, unchanged:0};
      const previous = db.prepare('SELECT j.data,s.data AS source FROM job_sources s JOIN jobs j ON j.id=s.job_id WHERE s.id=?');
      const edits = db.prepare('SELECT data FROM job_changes WHERE job_id=? ORDER BY rowid');
      for (const job of fetched) {
        if (manual.get(job.sources[0].url,prefix+'*')) continue;
        const saved = previous.get(job.id);
        if (saved) {
          const old = JSON.parse(saved.data), source = JSON.parse(saved.source);
          job.company = old.company;
          job.sources[0].status = source.status;
          // Per-field corrections always win over values parsed from the notice.
          Object.assign(job.publicInfo,{...old.publicInfo,...job.publicInfo});
          for (const row of edits.all(old.id)) {
            const fields = JSON.parse(row.data).after || {};
            for (const key of Object.keys(fields)) {
              if (key==='deadline') job.deadline = old.deadline;
              else if (Object.hasOwn(old.publicInfo||{},key)) job.publicInfo[key] = old.publicInfo[key];
            }
          }
          const {sources,...next} = job;
          const equal = Object.entries(next).every(([k,v])=>k==='id'||JSON.stringify(old[k])===JSON.stringify(v));
          const sourceEqual = Object.entries(sources[0]).every(([k,v])=>k==='checkedAt'||v===source[k]);
          if (equal && sourceEqual) {
            db.prepare('UPDATE job_sources SET data=? WHERE id=?').run(JSON.stringify({...source, checkedAt}),job.id);
            counts.unchanged++;
            continue;
          }
        }
        counts[writeJob(db,job,false,checkedAt)]++;
      }
      record.run(board,checkedAt,JSON.stringify(counts));
      return counts;
    });
  } catch (error) {
    record.run(board,checkedAt,'失败：'+String(error.message).slice(0,300));
    throw error;
  }
}
