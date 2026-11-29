import {applyFeedSnapshot, getCatalog} from './catalog.mjs';
import {recordFailure} from './import-greenhouse.mjs';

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
        jobs.push({
          id,title:p.text,company:'Veeva Systems',type:'enterprise',city:'上海',district:'',industry:'企业服务',category:'其他',
          color:'#d97428',logo:'V',education:'未披露',experience:'未披露',salary:'未披露',salaryMin:null,salaryMax:null,deadline:'',
          publicInfo:null,requirements:['完整资格要求见企业招聘原文。'],duties:['职责及团队介绍见企业招聘原文。'],tags:[],demo:false,...prev,
          changes:[],updatedAt:prev?.updatedAt||checkedAt,
          sources:[{...source,id,name:'Lever',publisher:'Veeva Systems',url:p.hostedUrl,status:'open',
            salary:source?.salary||'未披露',baseSalary:source?.baseSalary||'未披露',publishedAt:source?.publishedAt||'',
            checkedAt,checkError:'',sourceTitle:p.text}]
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
