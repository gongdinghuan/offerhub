import { applyFeedSnapshot, getCatalog } from './catalog.mjs';
import { recordFailure } from './import-greenhouse.mjs';

const feed = 'bosch-cn';
const prefix = 'sr-bosch-cn-';
const endpoint = 'https://api.smartrecruiters.com/v1/companies/BoschGroup/postings';
const cities = {
  wuxi:'无锡', suzhou:'苏州', shanghai:'上海', beijing:'北京', nanjing:'南京', chengdu:'成都',
  shenzhen:'深圳', guangzhou:'广州', hangzhou:'杭州', wuhan:'武汉', ningbo:'宁波', chongqing:'重庆',
  changsha:'长沙', changzhou:'常州', changchun:'长春', jinan:'济南', yantai:'烟台', dongguan:'东莞',
  hefei:'合肥', zhuhai:'珠海', xian:'西安', "xi'an":'西安', zibo:'淄博', lianyungang:'连云港',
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
    ...previous, id, type:'enterprise', title:post.name.trim(), company:legalEntity || 'Bosch Group', city, tags,
    updatedAt:released || previous?.updatedAt || checkedAt, changes:[],
    sources:[{...original, id, name:'SmartRecruiters', publisher:'Bosch Group', sourceTitle:post.name.trim(),
      url:'https://jobs.smartrecruiters.com/BoschGroup/' + post.id,
      status:'open', salary, baseSalary:original?.baseSalary || '未披露', publishedAt:released,
      checkedAt, checkError:''}],
  };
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
    const jobs = Array.from(posts.values(), post => fromPosting(post, started, previous.get(prefix + post.id)));
    return applyFeedSnapshot(db, feed, jobs, started, prefix);
  } catch (error) {
    recordFailure(db, feed, prefix, started, error);
    throw error;
  }
}
