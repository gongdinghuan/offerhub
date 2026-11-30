import { applyFeedSnapshot, getCatalog } from './catalog.mjs';
import { recordFailure } from './import-greenhouse.mjs';
import { postingSections } from './posting-content.mjs';

const feed = 'bosch-cn';
const prefix = 'sr-bosch-cn-';
const endpoint = 'https://api.smartrecruiters.com/v1/companies/BoschGroup/postings';
const cities = {
  wuxi:'无锡', suzhou:'苏州', shanghai:'上海', beijing:'北京', nanjing:'南京', chengdu:'成都',
  shenzhen:'深圳', guangzhou:'广州', hangzhou:'杭州', wuhan:'武汉', ningbo:'宁波', chongqing:'重庆',
  changsha:'长沙', changzhou:'常州', changchun:'长春', jinan:'济南', yantai:'烟台', dongguan:'东莞',
  hefei:'合肥', zhuhai:'珠海', xian:'西安', "xi'an":'西安', zibo:'淄博', lianyungang:'连云港',
  'hong kong':'香港', nanchang:'南昌', qingdao:'青岛', 'su zhou':'苏州', 'su zhou shi':'苏州',
  taicang:'太仓', taiyuan:'太原', urumqi:'乌鲁木齐', 'wu xi shi':'无锡', 'wuxi/无锡':'无锡',
  wuhu:'芜湖', wujin:'常州', zhengzhou:'郑州',
};

function fromPosting(post, checkedAt, previous) {
  if (!/^\d+$/.test(post?.id) || !post.name?.trim() || post.company?.identifier !== 'BoschGroup'
      || post.location?.country?.toLowerCase() !== 'cn') throw new Error('中国区招聘清单的岗位标识、发布方或地点无效');
  const id = prefix + post.id;
  const originalCity = post.location.city?.trim() || post.location.region || '城市未披露';
  const city = cities[originalCity.toLowerCase().replace(/ city$/,'')] || originalCity;
  const legalEntity = post.customField?.find(field => field.fieldLabel === 'Legal Entity')?.valueLabel;
  const original = previous?.sources.find(source => source.id === id);
  const salary = original?.salary || '未披露';
  const category = post.function?.label || '其他';
  const tags = ['博世', post.typeOfEmployment?.label, post.department?.label].filter(Boolean);
  const released = post.releasedDate || '';
  return {
    deadline:'', publicInfo:null, demo:false, industry:post.industry?.label || '未披露', category,
    logo:'B', color:'#ae2639', salary, salaryMin:null, salaryMax:null, education:'未披露',
    experience:post.experienceLevel?.label || '未披露', district:'', duties:[], requirements:[],
    ...previous, id, type:'enterprise', title:post.name.trim(), company:legalEntity || 'Bosch Group', city, tags, category,
    industry:post.industry?.label || '未披露', experience:post.experienceLevel?.label || '未披露',
    updatedAt:released || previous?.updatedAt || checkedAt, changes:[],
    sources:[{...original, id, name:'SmartRecruiters', publisher:'Bosch Group', sourceTitle:post.name.trim(),
      url:'https://jobs.smartrecruiters.com/BoschGroup/' + post.id,
      status:'open', salary, baseSalary:original?.baseSalary || '未披露', publishedAt:released,
      checkedAt, checkError:''}],
  };
}

// Limit detail traffic per run. Newly published or revised postings are picked up first,
// then older unchecked postings. Failed detail requests leave the last known text in place.
async function enrichDetails(jobs, fetcher, checkedAt) {
  const due = jobs.filter(job => {
    const source = job.sources[0];
    return !source.detailCheckedAt || source.detailRelease !== source.publishedAt
      || Date.parse(checkedAt) - Date.parse(source.detailCheckedAt) >= 30 * 86400000;
  }).sort((a,b) => (a.sources[0].detailAttemptedAt || '').localeCompare(b.sources[0].detailAttemptedAt || '')
    || b.updatedAt.localeCompare(a.updatedAt)).slice(0,32);
  let filled = 0;
  let failed = 0;
  for (let i = 0; i < due.length; i += 4) {
    await Promise.all(due.slice(i, i+4).map(async job => {
      const source = job.sources[0];
      const id = job.id.slice(prefix.length);
      source.detailAttemptedAt = checkedAt;
      try {
        const response = await fetcher(new URL(endpoint + '/' + id), {signal:AbortSignal.timeout(12000)});
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const post = await response.json();
        if (String(post.id) !== id || post.company?.identifier !== 'BoschGroup' || !post.jobAd?.sections) throw new Error('岗位详情不匹配');
        const {jobDescription, qualifications} = post.jobAd.sections;
        Object.assign(job, postingSections('', [
          {text:'岗位职责',content:jobDescription?.text}, {text:'岗位要求',content:qualifications?.text}
        ]));
        Object.assign(source, {detailCheckedAt:checkedAt, detailRelease:source.publishedAt, detailError:''});
        filled++;
      } catch (error) {
        source.detailError = String(error.message).slice(0,180);
        failed++;
      }
    }));
  }
  return {detailsFetched:filled, detailsFailed:failed};
}

export async function syncBosch(db, fetcher = fetch) {
  const started = new Date().toISOString();
  const posts = new Map();
  let total;
  try {
    do {
      const offset = posts.size;
      const url = new URL(endpoint);
      url.search = new URLSearchParams({country:'cn', offset:String(offset), limit:'100'});
      const response = await fetcher(url, {headers:{accept:'application/json'}, signal:AbortSignal.timeout(20000)});
      if (!response.ok) throw new Error('请求返回 HTTP ' + response.status);
      const page = await response.json();
      if (!Number.isSafeInteger(page.totalFound) || page.totalFound < 0 || !Array.isArray(page.content)
          || page.offset !== offset || page.content.length > 100 || (total !== undefined && page.totalFound !== total)) {
        throw new Error('分页总量或起点不一致，已保留上次完整清单');
      }
      total = page.totalFound;
      if ((offset < total && !page.content.length) || offset + page.content.length > total) throw new Error('分页清单不完整');
      for (const item of page.content) {
        if (posts.has(item.id)) throw new Error('分页出现重复岗位编号');
        posts.set(item.id, item);
      }
    } while (posts.size < total);
    const previous = new Map(getCatalog(db).jobs.flatMap(job => job.sources.map(source => [source.id, job])));
    for (const row of db.prepare('SELECT incoming,data FROM duplicate_candidates WHERE incoming GLOB ?').all(prefix+'*')) {
      previous.set(row.incoming, JSON.parse(row.data));
    }
    const jobs = Array.from(posts.values(), post => fromPosting(post, started, previous.get(prefix + post.id)));
    const details = await enrichDetails(jobs, fetcher, started);
    return applyFeedSnapshot(db, feed, jobs, started, prefix, details);
  } catch (error) {
    recordFailure(db, feed, prefix, started, error);
    throw error;
  }
}
