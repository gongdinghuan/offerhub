import { applyFeedSnapshot, getCatalog, transaction } from './catalog.mjs';
import { postingSections, descriptionFields, displayTitle } from './posting-content.mjs';

export const feeds = {
  zennioptical: {company:'Zenni Optical',logo:'Z',color:'#267965',industry:'跨境电商'},
  scopely: {company:'Scopely',logo:'S',color:'#7943a6',industry:'游戏'}
};
export function recordFailure(db,board,prefix,checkedAt,error) {
  transaction(db,()=>{
    const message=String(error.message).slice(0,300);
    for(const s of db.prepare('SELECT id,data FROM job_sources WHERE id GLOB ?').all(prefix+'*')) {
      const previous=JSON.parse(s.data);
      if(previous.checkedAt>checkedAt) continue;
      db.prepare('UPDATE job_sources SET data=? WHERE id=?').run(JSON.stringify({...previous,checkError:message,attemptedAt:checkedAt}),s.id);
    }
    db.prepare('INSERT INTO catalog_runs(feed,checked_at,result) VALUES(?,?,?)').run(board,checkedAt,'失败：'+message);
  });
}
const places = [
  ['Shanghai','上海'],['Shenzhen','深圳'],['Beijing','北京'],['Hangzhou','杭州'],['Guangzhou','广州'],
  ['Chengdu','成都'],['Suzhou','苏州'],['Nanjing','南京'],['Wuhan','武汉'],['Xiamen','厦门'],
  ["Xi'an",'西安'],['Xian','西安'],['Dongguan','东莞'],['Qingdao','青岛'],['Tianjin','天津']
];
function cityOf(location) {
  const lower=location.toLowerCase();
  for(const [en,zh] of places) if(lower.includes(en.toLowerCase()) || lower.includes(zh)) return zh;
  if(/\bchina\b|中国/i.test(location)) return location;
  return null;
}

// The complete board response is required before an absent posting can be marked closed.
export async function syncGreenhouse(db,board,fetcher=fetch) {
  if(!Object.hasOwn(feeds,board)) throw new Error('未配置的企业招聘板');
  const checkedAt=new Date().toISOString();
  let payload;
  try {
    const response=await fetcher('https://boards-api.greenhouse.io/v1/boards/'+board+'/jobs?content=true',{
      signal:AbortSignal.timeout(20000),headers:{accept:'application/json'}
    });
    if(!response.ok) throw new Error('请求返回 HTTP '+response.status);
    payload=await response.json();
    if(!Array.isArray(payload?.jobs)||payload.meta?.total!==payload.jobs.length) throw new Error('来源清单不完整');
    const existing=new Map(getCatalog(db).jobs.flatMap(j=>j.sources.map(s=>[s.id,j])));
    const jobs=[];
    const ids=new Set();
    for(const post of payload.jobs) {
      if(!Number.isSafeInteger(post.id) || !post.title || typeof post.location?.name!=='string' || !post.absolute_url) throw new Error('职位字段缺失');
      if(ids.has(post.id)) throw new Error('来源清单中出现重复编号');
      ids.add(post.id);
      const city=cityOf(post.location.name);
      if(!city) continue;
      const id='gh-'+board+'-'+post.id;
      const prev=existing.get(id);
      const source=prev?.sources.find(s=>s.id===id);
      const description=descriptionFields(postingSections(post.content),prev,source);
      const url=new URL(post.absolute_url);
      if(url.protocol!=='https:' || url.username || url.password) throw new Error('招聘入口无效');
      jobs.push({
        ...feeds[board],category:'其他',district:'',type:'enterprise',experience:'未披露',education:'未披露',salary:'未披露',
        salaryMin:null,salaryMax:null,tags:[],deadline:'',demo:false,publicInfo:null,
        ...prev,...description.fields,id,city,title:displayTitle(post.title,prev,source),
        updatedAt:post.updated_at||prev?.updatedAt||checkedAt,changes:[],
        sources:[{...source,id,name:'Greenhouse',publisher:feeds[board].company,url:url.href,status:'open',salary:source?.salary||'未披露',
          baseSalary:source?.baseSalary||'未披露',publishedAt:post.first_published||source?.publishedAt||'',
          checkedAt,checkError:'',sourceTitle:post.title,suppliedSections:description.supplied}]
      });
    }
    return applyFeedSnapshot(db,board,jobs,checkedAt);
  } catch (error) {
    recordFailure(db,board,'gh-'+board+'-',checkedAt,error);
    throw error;
  }
}
