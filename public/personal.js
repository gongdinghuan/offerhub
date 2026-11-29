import { chinaDay, isEnded } from './discovery.js';

const stages = ['待投递','已投递','面试中','已获录用','已结束'];
const sections = [
  ['all','我的跟进','briefcase'],['saved','收藏岗位','bookmark'],
  ['reminders','提醒中心','bell'],['profile','求职意向','user']
];
const e = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const jobHash = id => '#job/' + encodeURIComponent(id);
const trackPath = id => '/api/tracks/' + encodeURIComponent(id);
const btn = (label, cls = 'oh-primary') => '<button type="submit" class="'+cls+'">'+label+'</button>';
const errorArea = '<p class="oh-error" role="alert"></p>';

function chinaInput(value) {
  if (!value || !Number.isFinite(Date.parse(value))) return '';
  return new Date(Date.parse(value)+8*3600000).toISOString().slice(0,16);
}
function displayTime(value) {
  return chinaInput(value).replace('T',' ');
}
function deadlineTime(deadline) {
  return deadline?.length === 10 ? deadline+'T23:59:59+08:00' : deadline || '';
}
function formHandler(form, fn) {
  form.addEventListener('submit',async event => {
    event.preventDefault();
    const submit = form.querySelector('[type="submit"]');
    if (submit.disabled) return;
    submit.disabled = true;
    const error = form.querySelector('.oh-error');
    error.textContent = '';
    try { await fn(new FormData(form)); }
    catch (err) { error.textContent=err.message || '保存失败，请重试'; }
    finally { submit.disabled=false; }
  });
}

export function openAuth(app, onSuccess, mode = 'login') {
  const signup = mode==='register';
  const dialog = app.modal(signup?'注册 OfferHub':'登录 OfferHub', `
    <form class="oh-form">
      <p class="oh-subtle">登录后可跨设备查看收藏、提醒和投递记录。</p>
      <label>用户名<input name="name" autocomplete="username" placeholder="输入用户名" required minlength="2" maxlength="40"></label>
      <label>密码<input name="password" type="password" autocomplete="`+(signup?'new-password':'current-password')+`" placeholder="`+(signup?'至少 8 个字符':'输入密码')+`" required minlength="`+(signup?'8':'1')+`" maxlength="128"></label>
      `+errorArea+btn(signup?'注册并登录':'登录')+`
      <p class="oh-switch">`+(signup?'已有账号？':'还没有账号？')+`<button type="button" class="oh-link" data-mode>`+(signup?'去登录':'注册账号')+`</button></p>
    </form>`);
  dialog.querySelector('[data-mode]').onclick = () => {
    dialog.close();
    openAuth(app,onSuccess,signup?'login':'register');
  };
  formHandler(dialog.querySelector('form'),async data => {
    await app.api('/api/auth/'+mode,{method:'POST',body:Object.fromEntries(data)});
    await app.refreshMe();
    dialog.close();
    app.rerender();
    app.toast(signup?'账号已创建':'已登录');
    if (typeof onSuccess === 'function') await onSuccess();
  });
  return dialog;
}

export async function toggleSaved(app, jobId) {
  if (!app.me.user) return openAuth(app,()=>toggleSaved(app,jobId));
  const saved=!app.me.tracks.find(t=>t.jobId===jobId)?.saved;
  try {
    await app.api(trackPath(jobId),{method:'PATCH',body:{saved}});
    await app.refreshMe();
    app.rerender();
    app.toast(saved?'已加入收藏岗位':'已取消收藏');
  } catch (err) { app.toast(err.message); }
}

export function openTrack(app, jobId) {
  if (!app.me.user) return openAuth(app,()=>openTrack(app,jobId));
  const job=app.jobs.find(j=>j.id===jobId);
  if (!job) { app.toast('岗位资料暂时不可用'); return; }
  const t=app.me.tracks.find(item=>item.jobId===jobId) || {};
  const existing=app.me.tracks.some(item=>item.jobId===jobId);
  const deadline=deadlineTime(job.deadline);
  const attached=t.remindKind==='deadline' && t.remindAt && deadline;
  const history=app.me.history.filter(item=>item.jobId===jobId).slice(0,6);
  const options=stages.map(s=>'<option'+(s===(t.stage || '待投递')?' selected':'')+'>'+s+'</option>').join('');
  const channels=(job.sources || []).map(s=>'<option value="'+e(s.name)+'">').join('');
  const dialog=app.modal('跟进岗位', `
    <form class="oh-form">
      <div class="oh-job-caption"><strong>`+e(job.title)+`</strong><span>`+e(job.company)+`</span></div>
      <div class="oh-fields">
        <label>当前进度<select name="stage">`+options+`</select></label>
        <label>投递渠道<input name="channel" list="oh-channels" value="`+e(t.channel)+`" maxlength="160" placeholder="选择或填写"><datalist id="oh-channels">`+channels+`</datalist></label>
        <label>投递日期<input name="appliedDate" type="date" value="`+e(t.appliedDate)+`"></label>
        <label>约定反馈日<input name="feedbackDate" type="date" value="`+e(t.feedbackDate)+`"></label>
      </div>
      <label>跟进提醒（北京时间）<input name="reminder" type="datetime-local" value="`+e(chinaInput(t.remindAt))+`"></label>
      `+(deadline?'<label class="oh-check"><input name="atDeadline" type="checkbox" '+(attached?'checked':'')+'>跟随公告截止时间（'+e(displayTime(deadline))+'）</label>':'')+`
      <label>个人笔记<textarea name="note" rows="3" maxlength="3000" placeholder="记录面试安排、需要确认的问题等">`+e(t.note)+`</textarea></label>
      `+(history.length?'<details class="oh-history"><summary>最近进度记录</summary><ul>'+history.map(h=>'<li>'+e(h.stage)+'<time>'+e(displayTime(h.createdAt))+'</time></li>').join('')+'</ul></details>':'')+
      errorArea+btn('保存跟进记录')+(existing?'<button type="button" class="oh-link oh-danger" data-remove>删除此岗位的全部跟进记录</button>':'')+`
    </form>`);
  dialog.querySelector('[data-remove]')?.addEventListener('click',()=>{
    dialog.close();
    const confirmation=app.modal('删除跟进记录？',`<form class="oh-form"><p>将删除你在「`+e(job.title)+`」上的进度、投递渠道、提醒和笔记，收藏也会一并取消。岗位本身不受影响。</p>`+errorArea+
      `<div class="oh-buttons"><button class="oh-secondary" type="button" data-cancel>保留记录</button><button class="oh-primary" type="submit">确认删除</button></div></form>`);
    confirmation.querySelector('[data-cancel]').addEventListener('click',()=>confirmation.close());
    formHandler(confirmation.querySelector('form'),async()=>{
      await app.api(trackPath(jobId),{method:'DELETE',body:{}});
      await app.refreshMe();
      confirmation.close();
      app.rerender();
      app.toast('跟进记录已删除');
    });
  });
  const form=dialog.querySelector('form');
  const remember=form.elements.reminder;
  const checkbox=form.elements.atDeadline;
  remember.disabled=Boolean(attached);
  if (checkbox) checkbox.onchange=()=>{
    remember.disabled=checkbox.checked;
    if (checkbox.checked) remember.value=chinaInput(deadline);
  };
  formHandler(form,async data=>{
    const {reminder,atDeadline,...body}=Object.fromEntries(data);
    body.remindAt=atDeadline?deadline:(reminder?reminder+':00+08:00':'');
    body.remindKind=atDeadline?'deadline':'custom';
    await app.api(trackPath(jobId),{method:'PATCH',body});
    await app.refreshMe();
    dialog.close();
    app.rerender();
    app.toast('跟进记录已保存');
  });
  return dialog;
}

function blank(app,title,detail,action) {
  return '<div class="oh-empty"><span class="oh-empty-icon">'+app.icon('briefcase')+'</span><h3>'+title+'</h3><p>'+detail+'</p>'+action+'</div>';
}
const browse = '<a class="oh-secondary" href="#discover">浏览岗位</a>';
function recordRow(app,job,t,due) {
  const status = t.stage || '待投递';
  const summary = [t.channel && '渠道 '+t.channel,t.appliedDate && '投递 '+t.appliedDate,t.feedbackDate && '反馈 '+t.feedbackDate].filter(Boolean).join(' · ');
  // Flags say what changed since this record was last opened.
  const flags=[job && isEnded(job) && ['ended','岗位已结束'],job?.changes?.length && ['changed','有公告变更'],due.has(t.jobId) && ['due','提醒已到期']].filter(Boolean);
  return '<article class="oh-record"><div class="oh-record-main"><div class="oh-rowhead"><a href="'+jobHash(t.jobId)+'">'+e(job?.title || '历史岗位')+'</a><span class="oh-pill">'+e(status)+'</span>'+flags.map(([kind,text])=>'<span class="oh-flag '+kind+'">'+text+'</span>').join('')+'</div><p>'+e([job?.company,job?.city].filter(Boolean).join(' · '))+'</p>'+
    (summary?'<p class="oh-meta">'+e(summary)+'</p>':'')+(t.note?'<p class="oh-excerpt">'+e(t.note)+'</p>':'')+'</div>'+
    '<div class="oh-actions"><button type="button" class="oh-secondary" data-track="'+e(t.jobId)+'">'+app.icon('edit')+'跟进</button>'+
    (t.saved?'<button type="button" class="oh-link" data-unsave="'+e(t.jobId)+'">取消收藏</button>':'')+'</div></article>';
}
function records(app,section,stage,due) {
  const ts=app.me.tracks.filter(t=>section!=='saved'||t.saved);
  const active=ts.filter(t=>!stage || (t.stage || '待投递')===stage);
  // Stage filters live in the hash so that the browser back button and shared links keep the view.
  const chips=['',...stages].map(s=>'<a class="oh-chip'+(stage===s?' active':'')+'" href="#me'+(section==='all'?'':'/'+section)+(s?'?stage='+encodeURIComponent(s):'')+'"'+(stage===s?' aria-current="page"':'')+'>'+(s||'全部')+'</a>').join('');
  return '<div class="oh-chips">'+chips+'</div>'+(active.length?
    active.map(t=>recordRow(app,app.jobs.find(j=>j.id===t.jobId),t,due)).join(''):
    blank(app,stage?'此进度暂无岗位':(section==='saved'?'暂无收藏岗位':'暂无跟进记录'),stage?'切换进度可以查看其他记录。':'在岗位详情中收藏或记录投递进度后，可在这里找到。',browse));
}

export function reminderEntries(me) {
  const entries=[];
  for (const t of me.tracks) {
    if (t.remindAt) entries.push({id:t.jobId,when:t.remindAt,label:t.remindKind==='deadline'?'报名截止':'跟进提醒'});
    if (t.feedbackDate && !['已获录用','已结束'].includes(t.stage)) entries.push({id:t.jobId,when:t.feedbackDate+'T23:59:59+08:00',label:'约定反馈日',dateOnly:true});
  }
  return entries.sort((a,b)=>Date.parse(a.when)-Date.parse(b.when));
}
export const dueReminders=(me,now=Date.now())=>reminderEntries(me).filter(x=>Date.parse(x.when)<=now);

function reminders(app,now) {
  const entries=reminderEntries(app.me);
  const row=(x)=>{
    const title=app.jobs.find(j=>j.id===x.id)?.title || '历史岗位';
    const time=x.dateOnly?x.when.slice(0,10):displayTime(x.when);
    return '<div class="oh-notice"><span class="oh-pill">'+x.label+'</span><div><a href="'+jobHash(x.id)+'">'+e(title)+'</a><p>'+e(time)+(x.dateOnly?'':' · 北京时间')+'</p></div><button class="oh-link" data-track="'+e(x.id)+'">调整</button></div>';
  };
  const part=(label,rows)=>rows.length?'<h3 class="oh-group">'+label+'</h3>'+rows.map(row).join(''):'';
  const updates=app.me.notifications.map(n=>'<div class="oh-notice"><span class="oh-pill">公告变更</span><div><a href="'+jobHash(n.jobId)+'">'+e(app.jobs.find(j=>j.id===n.jobId)?.title || '历史岗位')+'</a><p>'+e(n.body)+'</p></div></div>').join('');
  const readAction=app.me.notifications.some(n=>!n.read)?'<button class="oh-link" type="button" data-read>标记全部已读</button>':'';
  const content=(updates?'<div class="oh-notice-head"><h3 class="oh-group">收藏岗位的变更</h3>'+readAction+'</div>'+updates:'')+part('已到期',entries.filter(x=>Date.parse(x.when)<=now))+part('即将到期',entries.filter(x=>Date.parse(x.when)>now));
  return content || blank(app,'暂无待办提醒','在跟进岗位时设置时间，或为公招岗位添加截止提醒。',browse);
}

// A JSON snapshot of everything this account stored. Job titles are attached so the file reads on its own.
function exportData(app) {
  const jobs=new Map(app.jobs.map(j=>[j.id,j]));
  const payload={
    exportedAt:new Date().toISOString(),
    note:'仅含本人账号的求职档案。岗位信息为导出时的目录快照，招聘条件以原渠道为准。',
    user:app.me.user,profile:app.me.profile,history:app.me.history,notifications:app.me.notifications,
    tracks:app.me.tracks.map(t=>{const job=jobs.get(t.jobId);return {...t,job:job?{id:job.id,title:job.title,company:job.company,city:job.city,type:job.type}:null};}),
  };
  const url=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}));
  const link=document.createElement('a');
  link.href=url;link.download='offerhub-我的求职数据-'+chinaDay()+'.json';
  document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
  app.toast('已导出求职数据');
}

function profile(app) {
  const p=app.me.profile;
  const criteria=new URLSearchParams();
  for (const [key,value] of Object.entries({city:p.city,q:p.role,salary:p.salary})) if (value) criteria.set(key,value);
  return '<form class="oh-form oh-profile"><label>期望城市<input name="city" value="'+e(p.city)+'" maxlength="100" placeholder="例如 杭州"></label>'+
    '<label>期望岗位<input name="role" value="'+e(p.role)+'" maxlength="100" placeholder="例如 数据分析师"></label>'+
    '<label>最低期望月薪（元）<input type="number" step="1" min="0" max="10000000" name="salary" value="'+e(p.salary)+'" placeholder="输入金额"></label>'+errorArea+'<div class="oh-buttons">'+btn('保存意向')+
    (criteria.size?'<a class="oh-secondary" href="#discover?'+e(criteria.toString())+'">按已存意向找工作</a>':'')+'<button class="oh-secondary" type="button" data-export>导出我的数据</button></div></form>'+
    '<p class="oh-subtle oh-export-note">导出内容包含收藏、投递进度、提醒、笔记和进度记录，文件只保存到你的设备。</p>';
}

export function showPersonal(app, section = 'all', stage = '') {
  const current=sections.find(([key])=>key===section) || sections[0];
  section=current[0];
  const {me}=app;
  const now=Date.now();
  const navigation=sections.map(([key,name,icon])=>'<a class="oh-navitem'+(key===section?' active':'')+'" href="'+(key==='all'?'#me':'#me/'+key)+'" '+(key===section?'aria-current="page"':'')+'>'+app.icon(icon)+name+'</a>').join('');
  let content;
  if (!me.user) {
    const hints={all:'登录后查看各个渠道的求职进度。',saved:'登录即可跨设备保存感兴趣的岗位。',reminders:'登录后查看跟进提醒和已收藏岗位的公告变更。',profile:'登录后保存期望城市、岗位和薪资。'};
    content=blank(app,'登录后查看'+current[1],hints[section],'<button class="oh-primary" type="button" data-login>登录 / 注册</button>');
  } else if (section==='profile') content=profile(app);
  else if (section==='reminders') content=reminders(app,now);
  else content=records(app,section,stage,new Set(dueReminders(me,now).map(x=>x.id)));
  app.root.innerHTML='<div class="oh-page"><header class="oh-header"><div><h1>我的求职</h1><p>'+e(me.user?me.user.name+' 的求职工作台':'管理收藏、投递进度与下一步安排')+'</p></div>'+
    (me.user?'<button class="oh-secondary" type="button" data-logout>退出登录</button>':'')+'</header><div class="oh-layout"><nav class="oh-nav" aria-label="个人中心">'+navigation+'</nav><section class="oh-panel"><h2>'+app.icon(current[2])+current[1]+'</h2>'+content+'</section></div></div>';
  app.root.querySelector('[data-login]')?.addEventListener('click',()=>openAuth(app));
  app.root.querySelector('[data-export]')?.addEventListener('click',()=>exportData(app));
  app.root.querySelector('[data-logout]')?.addEventListener('click',async ()=>{
    try {
      await app.api('/api/auth/logout',{method:'POST',body:{}});
      await app.refreshMe(); app.rerender(); app.toast('已退出登录');
    } catch (err) { app.toast(err.message); }
  });
  app.root.querySelectorAll('[data-track]').forEach(el=>el.onclick=()=>openTrack(app,el.dataset.track));
  app.root.querySelectorAll('[data-unsave]').forEach(el=>el.onclick=()=>toggleSaved(app,el.dataset.unsave));
  app.root.querySelector('[data-read]')?.addEventListener('click',async ()=>{
    try {
      await app.api('/api/notifications/read',{method:'PATCH',body:{}});
      await app.refreshMe(); app.rerender();
    } catch (err) { app.toast(err.message); }
  });
  const f=app.root.querySelector('.oh-profile');
  if (f) formHandler(f,async data=>{
    await app.api('/api/profile',{method:'PATCH',body:Object.fromEntries(data)});
    await app.refreshMe(); app.rerender(); app.toast('求职意向已保存');
  });
}
