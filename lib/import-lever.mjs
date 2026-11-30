import {applyFeedSnapshot, getCatalog} from './catalog.mjs';
import {recordFailure} from './import-greenhouse.mjs';
import { postingSections, descriptionFields, displayTitle } from './posting-content.mjs';

const periods = { 'per-year':'年', 'per-month':'月', 'per-week':'周', 'per-day':'日', 'per-hour':'小时' };
function salaryFields(range, description) {
  const undisclosed = { salary: typeof description === 'string' && description.trim() || '未披露', salaryMin:null, salaryMax:null };
  if (!range || !/^[A-Z]{3}$/.test(range.currency) || !Object.hasOwn(periods, range.interval)) return undisclosed;
  const { min, max } = range;
  if (!Number.isFinite(min) || !Number.isFinite(max) || min < 0 || max < min) return undisclosed;
  const comparable = range.currency === 'CNY' && range.interval === 'per-month';
  return { salary:min + '–' + max + ' ' + range.currency + '/' + periods[range.interval],
    salaryMin:comparable ? min : null, salaryMax:comparable ? max : null };
}

// This feed is limited to Veeva's Shanghai location; other cities have independent listings.
export async function syncVeeva(db,fetcher=fetch) {
  const prefix='lever-veeva-sh-', board='veeva', checkedAt=new Date().toISOString();
  const existing=new Map(getCatalog(db).jobs.flatMap(j=>j.sources.map(s=>[s.id,j])));
  const jobs=[],ids=new Set();
  try {
    for(let skip=0;;skip+=100) {
      const url=new URL('https://api.lever.co/v0/postings/veeva');
      url.search=new URLSearchParams({mode:'json',location:'China - Shanghai',limit:'100',skip:String(skip)});
      const response=await fetcher(url,{headers:{accept:'application/json'},signal:AbortSignal.timeout(20000)});
      if(!response.ok) throw new Error('请求返回 HTTP '+response.status);
      const page=await response.json();
      if(!Array.isArray(page) || page.length>100) throw new Error('Lever 职位列表无效');
      for(const p of page) {
        if(typeof p.id!=='string'||!p.text||!p.hostedUrl||!p.categories?.location?.includes('Shanghai')) throw new Error('Lever 职位或城市字段无效');
        const id=prefix+p.id;
        if(ids.has(id)) throw new Error('分页数据重复，请重新刷新');
        ids.add(id);
        const prev=existing.get(id);
        const source=prev?.sources.find(s=>s.id===id);
        const description=descriptionFields(postingSections(null,p.lists),prev,source);
        const salary=salaryFields(p.salaryRange,p.salaryDescriptionPlain);
        const created=Number.isFinite(p.createdAt) ? new Date(p.createdAt) : null;
        const createdAt=created && !Number.isNaN(created.getTime()) ? created.toISOString() : source?.createdAt||'';
        const fields={...description.fields,...salary,title:displayTitle(p.text,prev,source)};
        const changed=prev && Object.entries(fields).some(([k,v])=>JSON.stringify(prev[k])!==JSON.stringify(v));
        jobs.push({
          company:'Veeva Systems',type:'enterprise',city:'上海',district:'',industry:'企业服务',category:'其他',
          color:'#d97428',logo:'V',education:'未披露',experience:'未披露',deadline:'',
          publicInfo:null,tags:[],demo:false,...prev,...fields,id,
          changes:[],updatedAt:changed ? checkedAt : prev?.updatedAt||createdAt||checkedAt,
          sources:[{...source,id,name:'Lever',publisher:'Veeva Systems',url:p.hostedUrl,status:'open',
            salary:salary.salary,baseSalary:source?.baseSalary||'未披露',publishedAt:source?.publishedAt||'',
            checkedAt,createdAt,checkError:'',sourceTitle:p.text,suppliedSections:description.supplied}]
        });
      }
      if(page.length<100) break;
    }
    return applyFeedSnapshot(db,board,jobs,checkedAt,prefix);
  } catch(error) {
    recordFailure(db,board,prefix,checkedAt,error);
    throw error;
  }
}
