import { icon } from './icons.js';
import { drawCity } from './city.js';
import { listJobs, isEnded } from './discovery.js';
import { showPersonal, openAuth, toggleSaved, openTrack, dueReminders } from './personal.js';
import { showJob, showCompanies } from './details.js';
import { showAdmin } from './admin.js';

const root = document.getElementById('main');
const byId = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g,ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
let filter = {};
let visibleCount = 12;
let toastTimer;
let catalogRequest = 0;
let checkingVersion = false;
let displayedVersion;

async function api(path, options = {}) {
  const headers = { ...options.headers };
  const init = {...options, headers, credentials:'same-origin'};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
  }
  const response = await fetch(path,init);
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error || '操作失败，请重试');
    error.status = response.status;
    throw error;
  }
  return data;
}

function toast(message, ms = 3400) {
  byId('toast').textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(()=>byId('toast').textContent='',ms);
}

function modal(title, bodyHTML) {
  const dialog = document.createElement('dialog');
  dialog.className = 'app-dialog';
  dialog.innerHTML = '<header class="dialog-head"><h2></h2><button class="icon-only" aria-label="关闭">'+icon('close')+'</button></header><div class="dialog-content">'+bodyHTML+'</div>';
  const heading = dialog.querySelector('h2');
  heading.id = 'dialog-title-'+Math.random().toString(36).slice(2);
  heading.textContent = title;
  dialog.setAttribute('aria-labelledby',heading.id);
  dialog.querySelector('.dialog-head button').onclick = ()=>dialog.close();
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  dialog.addEventListener('click',event=>{
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if(event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close();
  });
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

function navigate(hash) {
  const next = hash.startsWith('#') ? hash : '#'+hash;
  if (location.hash === next) render();
  else location.hash = next;
}

const app = {
  jobs:[],reviews:[],me:{user:null,tracks:[],notifications:[],profile:{},history:[]},
  root,api,esc,icon,toast,modal,navigate,rerender:()=>render(),
  refreshMe:async()=>{app.me=await api('/api/me');updateAccount();return app.me;},
  refreshCatalog:async()=>{
    const request = ++catalogRequest;
    const data = await api('/api/catalog');
    if (request === catalogRequest) {
      app.jobs = data.jobs;
      app.reviews = data.reviews;
      app.catalogVersion = data.version;
    }
    return data;
  },
  toggleSaved:id=>toggleSaved(app,id),openTrack:id=>openTrack(app,id),openAuth:fn=>openAuth(app,fn)
};

function updateAccount() {
  byId('head-account').textContent = app.me.user?.name || '登录 / 注册';
  byId('head-account').onclick = ()=>app.me.user?navigate('#me/profile'):openAuth(app);
  byId('head-reminders').innerHTML=icon('bell');
  // The bell stays marked while a reminder is due or an announcement changed on a saved job.
  byId('head-reminders').classList.toggle('has-unread',Boolean(app.me.notifications?.some(n=>!n.read))||dueReminders(app.me).length>0);
  byId('head-reminders').onclick=()=>navigate('#me/reminders');
}

const filterLabels = {q:'关键词',city:'城市',salary:'月薪上限至少',education:'学历',experience:'经验',major:'专业',audience:'招考对象',until:'截止于',unit:'单位',ended:'含已结束',realOnly:'仅真实来源'};
function changeFilters(next,replace=false){
  const combined = replace ? next : {...filter,...next};
  const query = new URLSearchParams();
  for (const [key,value] of Object.entries(combined)) if(value) query.set(key,String(value));
  visibleCount=12;
  const hash = '#discover'+(query.size?'?'+query:'');
  // Filter changes retain the list scroll position, including on mobile.
  history.replaceState(null,'',hash);
  render();
}
function options(values,current,placeholder) {
  return '<option value="">'+esc(placeholder)+'</option>'+values.map(v=>{
    const [value,label]=Array.isArray(v)?v:[v,v];
    return '<option value="'+esc(value)+'" '+(String(value)===String(current)?'selected':'')+'>'+esc(label)+'</option>';
  }).join('');
}
function pick(key,label,values) {
  return '<label class="pick"><select aria-label="'+esc(label)+'" data-filter="'+key+'">'+options(values,filter[key],label)+'</select>'+icon('chevron')+'</label>';
}
function valuesOf(key,jobs){return [...new Set(jobs.map(j=>j[key]).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh-CN'));}
function showMoreFilters() {
  const isPublic = filter.type === 'public';
  const publicFields='<label>招聘单位<input name="unit" value="'+esc(filter.unit)+'" placeholder="输入单位名称"></label><label>专业<input name="major" value="'+esc(filter.major)+'" placeholder="输入专业名称"></label><label>招考对象<input name="audience" value="'+esc(filter.audience)+'" placeholder="例如：应届毕业生"></label><label>报名截止于<input type="date" name="until" value="'+esc(filter.until)+'"></label>';
  const jobs=app.jobs.filter(j=>!filter.type||j.type===filter.type);
  const dialog=modal('更多筛选','<form class="form-grid">'+(!isPublic?'<label>工作经验<select name="experience">'+options(valuesOf('experience',jobs),filter.experience,'不限经验')+'</select></label>':'')+(filter.type!=='enterprise'?publicFields:'')+
    '<label class="checkrow"><input type="checkbox" name="realOnly" '+(filter.realOnly?'checked':'')+'>仅显示有真实来源的岗位</label><label class="checkrow"><input type="checkbox" name="ended" '+(filter.ended?'checked':'')+'>包含已结束岗位</label><div class="dialog-actions"><button class="secondary" type="button">取消</button><button class="primary">应用筛选</button></div></form>');
  dialog.querySelector('.secondary').onclick=()=>dialog.close();
  dialog.querySelector('form').onsubmit=e=>{
    e.preventDefault();
    const data=new FormData(e.currentTarget);
    const next={};
    for(const key of ['experience','unit','major','audience','until']) if(e.currentTarget.elements.namedItem(key)) next[key]=String(data.get(key)||'').trim();
    for(const key of ['realOnly','ended']) next[key]=data.has(key);
    dialog.close();changeFilters(next);
  };
}

function jobCard(job){
  const saved=app.me.tracks.some(t=>t.jobId===job.id&&t.saved);
  const logo=job.logo || job.company.slice(0,1);
  const color=/^#[0-9a-f]{3,8}$/i.test(job.color)?job.color:'#397ab6';
  const sources=job.sources||[];
  const ended=isEnded(job);
  const tags=(job.tags||[]).slice(0,4);
  const meta=[['pin',[job.city,job.district].filter(Boolean).join(' · ')],['briefcase',job.type==='public'?job.publicInfo?.audience:job.experience],['book',job.education]].filter(([,v])=>v);
  return '<article class="job-card"><div class="job-upper"><span class="job-logo '+(logo.length===1?'single':'')+'" style="--tint:'+color+'">'+esc(logo)+'</span><div class="job-lines"><div class="job-title-line"><a href="#job/'+encodeURIComponent(job.id)+'">'+esc(job.title)+'</a>'+(job.type==='public'?'<span class="public-label">公招</span>':'')+'</div><a class="job-company" href="#company/'+encodeURIComponent(job.company)+'">'+esc(job.company)+'</a></div><span class="job-money '+(/\d/.test(job.salary)?'':'plain')+'">'+esc(job.salary||'未披露')+'</span><button class="save-job '+(saved?'saved':'')+'" aria-label="'+(saved?'取消收藏':'收藏')+' '+esc(job.title)+'" aria-pressed="'+saved+'" data-save="'+esc(job.id)+'">'+icon('bookmark')+'</button></div><div class="job-meta">'+meta.map(([i,v])=>'<span>'+icon(i)+esc(v)+'</span>').join('')+'</div>'+ (tags.length?'<div class="tags">'+tags.map(t=>'<span class="tag">'+esc(t)+'</span>').join('')+'</div>':'')+'<div class="job-lower"><span class="source-info"><span class="source-total">'+icon('layers')+sources.length+' 个来源</span><span class="sep">·</span><span class="source-label">'+esc(sources.map(s=>s.name).filter(Boolean).join(' / '))+'</span>'+(job.demo?'<span class="demo-label">示例</span>':'')+'</span><time>'+icon('clock')+esc(ended?'已结束':(job.updatedAt||'').slice(5,10)+' 更新')+'</time></div></article>';
}

function sidebar() {
  const {tracks,notifications}=app.me;
  const totalSaved=tracks.filter(t=>t.saved).length;
  const applied=tracks.filter(t=>t.stage && t.stage!=='待投递').length;
  const reminders=tracks.filter(t=>t.remindAt).length + notifications.length;
  const publicJobs=listJobs(app.jobs,{type:'public',sort:'deadline'}).filter(j=>j.deadline).slice(0,3);
  const reviews=[...app.reviews].sort((a,b)=>b.date.localeCompare(a.date)).slice(0,2);
  return '<aside class="side"><section class="side-card activity-card"><div class="side-head"><span class="side-mark">'+icon('briefcase')+'</span><h3>求职工作台</h3><a href="#me" aria-label="查看我的求职">'+icon('right')+'</a></div><div class="activity-grid"><a href="#me/saved"><strong>'+totalSaved+'</strong>已收藏</a><a href="#me"><strong>'+applied+'</strong>已投递</a><a href="#me/reminders"><strong>'+reminders+'</strong>提醒</a></div></section>'+
  '<section class="side-card"><div class="side-head"><span class="side-mark green">'+icon('calendar')+'</span><h3>公招截止日</h3><a href="#discover?type=public&sort=deadline">查看全部</a></div>'+
  (publicJobs.length?publicJobs.map(j=>'<a class="aside-job" href="#job/'+encodeURIComponent(j.id)+'"><span class="date-box"><strong>'+esc(j.deadline.slice(8,10))+'</strong><small>'+Number(j.deadline.slice(5,7))+' 月</small></span><span class="summary"><strong>'+esc(j.title)+'</strong><small>'+esc(j.company)+(j.demo?' · 示例':'')+'</small></span></a>').join(''):'<p class="aside-text">当前没有已知截止日期的在招岗位。</p>')+'</section>'+
  '<section class="side-card"><div class="side-head"><span class="side-mark amber">'+icon('message')+'</span><h3>近期岗位评价</h3><a href="#companies" aria-label="查看单位与评价">'+icon('right')+'</a></div>'+
  (reviews.length?reviews.map(r=>'<a class="review-snippet" href="#job/'+encodeURIComponent(r.jobId)+'"><span class="quote">'+esc(r.body)+'</span><span class="byline">'+esc(r.company)+' · '+esc(r.type)+(r.demo?' · 示例':'')+'</span></a>').join(''):'<p class="aside-text">暂无已发布评价。</p>')+'</section></aside>';
}

function discover() {
  const jobs=listJobs(app.jobs,filter);
  const pool=app.jobs.filter(j=>!filter.type || j.type===filter.type);
  const switches=[['','grid','全部岗位'],['enterprise','building','企业招聘'],['public','gov','机关事业单位']];
  const chips=Object.entries(filter).filter(([k,v])=>v&&filterLabels[k]);
  root.innerHTML='<section class="hero"><canvas class="hero-canvas" aria-hidden="true"></canvas><div class="hero-copy"><h1>发现你的下一份工作</h1><p>一站查看企业岗位、公招公告与真实来源，做出自己的选择。</p><form class="search-box" role="search">'+icon('search')+'<input type="search" name="q" autocomplete="off" aria-label="搜索岗位、单位或专业" placeholder="搜索岗位、单位或专业" value="'+esc(filter.q)+'"><button>搜索岗位</button></form><div class="hot-terms"><span>热门搜索</span>'+['数据分析','产品经理','研发','科研'].map(x=>'<button data-term="'+x+'">'+x+'</button>').join('')+'</div></div></section>'+
  '<div class="workspace"><section aria-label="招聘岗位"><div class="result-head"><div class="heading-with-count"><h2>岗位广场</h2><span class="count-pill" aria-label="'+jobs.length+'个岗位">'+jobs.length+'</span></div><div class="sort-wrap">'+icon('sort')+pick('sort','推荐排序',[['updated','最近更新'],['deadline','截止时间'],['salary','薪资上限']])+'</div></div>'+
  '<div class="filter-panel"><div class="type-tabs" role="group" aria-label="招聘类型">'+switches.map(([key,i,label])=>'<button class="'+((filter.type||'')===key?'active':'')+'" aria-pressed="'+((filter.type||'')===key)+'" data-type="'+key+'">'+icon(i)+label+'</button>').join('')+'</div><div class="filters">'+pick('city','全部城市',valuesOf('city',app.jobs))+(filter.type==='public'?pick('audience','招考对象',[...new Set(pool.map(j=>j.publicInfo?.audience).filter(Boolean))]):pick('salary','薪资范围',[['8000','8K 及以上'],['15000','15K 及以上'],['25000','25K 及以上'],['40000','40K 及以上'],...(filter.salary&&!['8000','15000','25000','40000'].includes(String(filter.salary))?[[String(filter.salary),filter.salary+' 元及以上']]:[])]))+pick('education','学历要求',valuesOf('education',pool))+'<button class="more-filter">'+icon('sliders')+'更多筛选</button></div>'+
  (chips.length?'<div class="applied-filters">'+chips.map(([k,v])=>'<button data-remove="'+k+'">'+esc(filterLabels[k])+(typeof v==='boolean'?'':' · '+esc(v))+' ×</button>').join('')+'<button class="reset-filter">清除全部</button></div>':'')+'</div><div class="result-list">'+
  (jobs.length?jobs.slice(0,visibleCount).map(jobCard).join('')+(jobs.length>visibleCount?'<button class="cards-more">查看更多岗位（剩余 '+(jobs.length-visibleCount)+' 个）</button>':''):'<div class="empty-box">'+icon('search')+'<h3>没有找到匹配的岗位</h3><p>可移除一项筛选条件，或尝试岗位名称中的关键词。</p><button class="secondary reset-filter">清除筛选</button></div>')+'</div></section>'+sidebar()+'</div>';
  drawCity(root.querySelector('.hero-canvas'));
  root.querySelector('.search-box').onsubmit=e=>{e.preventDefault();changeFilters({q:new FormData(e.currentTarget).get('q').trim()});};
  root.querySelectorAll('[data-term]').forEach(el=>el.onclick=()=>changeFilters({q:el.dataset.term},true));
  root.querySelectorAll('[data-type]').forEach(el=>el.onclick=()=>changeFilters({type:el.dataset.type,q:filter.q,city:filter.city,sort:filter.sort,realOnly:filter.realOnly},true));
  root.querySelectorAll('[data-filter]').forEach(el=>el.onchange=()=>changeFilters({[el.dataset.filter]:el.value}));
  root.querySelectorAll('[data-remove]').forEach(el=>el.onclick=()=>changeFilters({[el.dataset.remove]:null}));
  root.querySelectorAll('.reset-filter').forEach(el=>el.onclick=()=>changeFilters({},true));
  root.querySelectorAll('[data-save]').forEach(el=>el.onclick=()=>app.toggleSaved(el.dataset.save));
  root.querySelector('.more-filter').onclick=showMoreFilters;
  const more=root.querySelector('.cards-more');
  if(more)more.onclick=()=>{visibleCount+=12;render();};
}
function render() {
  displayedVersion = app.catalogVersion;
  const raw = location.hash.slice(1) || 'discover';
  const [route,query] = raw.split('?');
  const params = new URLSearchParams(query);
  const [page,...segments] = route.split('/');
  let argument;
  try{argument=decodeURIComponent(segments.join('/'));}catch{argument='';}
  const section=page==='me'||page==='personal'?'personal':page==='companies'||page==='company'?'companies':page==='admin'?'admin':'discover';
  document.querySelectorAll('[data-nav]').forEach(a=>{
    a.classList.toggle('active',a.dataset.nav===section);
    if(a.dataset.nav===section)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');
  });
  // The console link exists in the markup for everyone; only administrators can see or reach it.
  const adminLink=byId('nav-admin');
  adminLink.hidden=!app.me.user?.admin;
  document.title=({'personal':'我的求职','companies':'单位与评价','discover':'岗位发现','admin':'后台管理'}[section])+' · OfferHub';
  if(page==='job'){showJob(app,argument);return;}
  if(section==='personal'){showPersonal(app,argument||'all',params.get('stage')||'');return;}
  if(section==='companies'){showCompanies(app,page==='company'?argument:'');return;}
  if(section==='admin'){showAdmin(app,argument||'overview');return;}
  filter=Object.fromEntries(params);
  for(const key of ['ended','realOnly']) if(filter[key])filter[key]=filter[key]==='true';
  discover();
}
// Check only the revision while a public view is open. Preserve drafts and focused controls.
async function checkCatalogVersion() {
  const publicView = () => !/^#(?:admin|me|personal)(?:[/#?]|$)/.test(location.hash);
  const canRedraw = () => !document.hidden && publicView() && !document.querySelector('dialog[open]')
    && !root.contains(document.activeElement)
    && ![...root.querySelectorAll('input:not([type=hidden]),textarea')].some(el => el.value !== el.defaultValue);
  if (checkingVersion || app.catalogVersion === undefined || !canRedraw()) return;
  checkingVersion = true;
  try {
    const {version} = await api('/api/catalog/version');
    if (version !== app.catalogVersion) await app.refreshCatalog();
    if (displayedVersion !== app.catalogVersion && canRedraw()) render();
  } catch {
    // A temporary disconnect leaves the last displayed catalog available until the next check.
  } finally { checkingVersion = false; }
}
async function load(){
  try{
    await Promise.all([app.refreshCatalog(),app.refreshMe()]);
    render();
  }catch(error){
    root.innerHTML='<div class="empty-box"><h2>暂时无法载入岗位</h2><p>'+esc(error.message)+'</p><button class="secondary">重新加载</button></div>';
    root.querySelector('button').onclick=load;
  }
}
window.addEventListener('hashchange',()=>{visibleCount=12;render();window.scrollTo(0,0);});
document.addEventListener('visibilitychange',checkCatalogVersion);
window.setInterval(checkCatalogVersion,60000);
document.querySelector('.skip').onclick=e=>{e.preventDefault();root.focus();};
load();
