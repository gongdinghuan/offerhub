const tabs = [['overview','概览','grid'],['reviews','待审评价','message'],['duplicates','疑似重复','layers'],['reports','来源报错','flag'],['feeds','刷新与导入','send'],['changes','公招更正','file']];
const jobLink = (e, id, text) => id ? `<a href="#job/${encodeURIComponent(id)}">${e(text || '查看岗位')}</a>` : '';
const when = value => {
  if (!value) return '—';
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const time = new Date(text);
  return Number.isNaN(time.getTime()) ? text : new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(time);
};
const empty = text => `<p class="ad-empty-text">${text}</p>`;
// Queues are capped at 100 rows; the true size lives in counts, so say so when the list is short of it.
const overflow = (total, list) => total > list.length ? `<p class="ad-muted">仅显示前 ${list.length} 条，共 ${total} 条。</p>` : '';
const feedNames = { zennioptical: 'Greenhouse · Zenni Optical', scopely: 'Greenhouse · Scopely', veeva: 'Lever · Veeva（上海）', boss: 'BOSS 直聘（快照导入）' };
const runReasons = { scheduled: '定时', 'catch-up': '补跑', manual: '手动' };

function syncStatus(state, e) {
  const s = state.schedule;
  const timing = !s?.enabled
    ? '定时刷新已关闭。启动时设置 <code>OFFERHUB_SYNC_AT=HH:MM</code> 开启；也可由外部定时任务执行 <code>node scripts/catalog.mjs sync</code>。'
    : `每天 <b>${e(s.at)}</b>（北京时间）自动刷新公开招聘板，下次 ${e(when(s.nextAt))}。服务在错过的时间之后启动会补跑一次。`;
  const outcome = s?.last?.results ? s.last.results.map(row => `${feedNames[row.board] || row.board} ${row.error ? '失败（' + row.error + '）' : row.stale ? '跳过' : `新增 ${row.added}，更新 ${row.updated}`}`).join('；') : '';
  const last = s?.last ? `上次运行 ${e(when(s.last.at))}（${e(runReasons[s.last.reason] || s.last.reason)}）${s.last.error ? `，失败：${e(s.last.error)}` : e(outcome)}。` : '本次启动后还没有运行。';
  return `<section class="ad-card"><h2>同步状态</h2><p class="ad-muted">${timing}${s?.enabled ? last : ''}</p>
    <table class="ad-table"><thead><tr><th>来源</th><th>方式</th><th>上次成功</th><th>最近错误</th></tr></thead><tbody>${state.health.map(row => `<tr class="${row.lastError ? 'bad' : ''}"><td>${e(feedNames[row.board] || row.board)}</td><td>${row.automatic ? '服务端定时' : '后台导入快照'}</td><td>${e(when(row.lastSuccessAt))}</td><td>${e(row.lastError || '—')}</td></tr>`).join('')}</tbody></table>
    <p class="ad-muted"><b>评价：</b>没有接入外部评价数据。本站评价来自用户投稿，在「待审评价」审核后发布；已取得使用权的评价数据可用 <code>node scripts/catalog.mjs import</code> 导入。</p></section>`;
}

function overview(state, e) {
  const c = state.counts;
  const tiles = [[c.jobs, '岗位', ''], [c.openSources, '在招渠道', ''], [c.failingSources, '核验失败', 'warn', 'overview'], [c.pendingReviews, '待审评价', 'warn', 'reviews'],
    [c.reports, '来源报错', 'warn', 'reports'], [c.duplicates, '疑似重复', 'warn', 'duplicates']];
  return `<div class="ad-tiles">${tiles.map(([value, label, tone, target]) => `<a class="ad-tile ${tone && value ? tone : ''}" ${target ? `href="#admin/${target}"` : ''}><strong>${e(value)}</strong><span>${label}</span></a>`).join('')}</div>` +
    syncStatus(state, e) +
    `<section class="ad-card"><h2>最近刷新记录</h2><table class="ad-table"><thead><tr><th>来源</th><th>检查时间</th><th>结果</th></tr></thead><tbody>${state.runs.map(run => `<tr class="${/^失败/.test(run.result) ? 'bad' : ''}"><td>${e(run.feed)}</td><td>${e(when(run.checkedAt))}</td><td>${e(run.result)}</td></tr>`).join('') || `<tr><td colspan="3" class="ad-muted">还没有刷新记录。可在「刷新与导入」里发起。</td></tr>`}</tbody></table></section>` +
    `<section class="ad-card"><h2>核验失败的来源 <span class="dt-count">${state.failing.length}</span></h2>${state.failing.length ? state.failing.map(row => `<div class="ad-item"><div class="ad-item-head">${jobLink(e, row.jobId, row.job?.title || '岗位已删除')}<span class="oh-pill">${e(row.name)}</span></div><p class="ad-body">${e(row.error)}</p><p class="ad-muted">最近尝试 ${e(when(row.attemptedAt))} · 上次成功核验 ${e(when(row.checkedAt))}</p></div>`).join('') : empty('所有来源的最近一次核验都成功了。')}</section>`;
}

function reviews(state, e) {
  return `<section class="ad-card"><h2>待审核投稿 <span class="dt-count">${state.pendingReviews.length}</span></h2>${state.pendingReviews.length ? state.pendingReviews.map(r => {
    const facts = [r.rounds && `${r.rounds} 轮面试`, r.takeHome && `作业耗时 ${r.takeHome}`, Number.isInteger(r.responseDays) && (r.responseDays === 0 ? '当天有反馈' : `${r.responseDays} 天后有反馈`)].filter(Boolean);
    return `<article class="ad-item"><div class="ad-item-head">${jobLink(e, r.jobId, r.job ? `${r.job.company} · ${r.job.title}` : '岗位已删除')}<span class="oh-pill">${e(r.type)} · 体验于 ${e(r.date)}</span></div><p class="ad-body">${e(r.body)}</p>${facts.length ? `<p class="ad-muted">${e(facts.join(' · '))}</p>` : ''}<div class="ad-actions"><button class="oh-primary" data-act="reviews" data-id="${e(r.id)}" data-status="published">通过并发布</button><button class="oh-secondary" data-act="reviews" data-id="${e(r.id)}" data-status="rejected">不通过</button></div></article>`;
  }).join('') : empty('没有等待审核的投稿。')}${overflow(state.counts.pendingReviews, state.pendingReviews)}</section>`;
}

const jobCard = (e, job, label) => job ? `<div class="ad-job"><small>${e(label)}</small><strong>${e(job.title)}</strong><span>${e([job.company, job.city, job.demo ? '示例' : ''].filter(Boolean).join(' · '))}</span></div>` : `<div class="ad-job"><small>${e(label)}</small><span>岗位已删除</span></div>`;

function duplicates(state, e) {
  return `<section class="ad-card"><h2>疑似重复 <span class="dt-count">${state.duplicates.length}</span></h2><p class="ad-muted">单位、城市和岗位名相同的记录不会被自动合并。确认是同一职位时合并，两边渠道都保留；否则按独立岗位收录。</p>${state.duplicates.length ? state.duplicates.map(d => `<article class="ad-item"><div class="ad-pair">${jobCard(e, d.candidate, '新收录')}${jobCard(e, d.target, '已有岗位')}${d.target ? jobLink(e, d.target.id, '打开已有岗位') : ''}</div><div class="ad-actions"><button class="oh-primary" data-act="duplicates" data-id="${e(d.incoming)}" data-decision="merge">合并为同一职位</button><button class="oh-secondary" data-act="duplicates" data-id="${e(d.incoming)}" data-decision="separate">作为独立岗位保留</button></div></article>`).join('') : empty('没有等待核对的记录。')}${overflow(state.counts.duplicates, state.duplicates)}</section>`;
}

function reports(state, e) {
  return `<section class="ad-card"><h2>待核对的来源报错 <span class="dt-count">${state.reports.length}</span></h2>${state.reports.length ? state.reports.map(r => `<article class="ad-item"><div class="ad-item-head">${jobLink(e, r.jobId, r.job ? `${r.job.title} · ${r.sourceName}` : r.sourceName)}<span class="oh-pill">${e(when(r.createdAt))}</span></div><p class="ad-body">${e(r.reason)}</p><div class="ad-actions"><button class="oh-secondary" data-act="reports" data-id="${e(r.id)}">标记为已处理</button></div></article>`).join('') : empty('没有待处理的报错。')}${overflow(state.counts.reports, state.reports)}</section>`;
}

const changeFields = [['deadline', '报名截止', 'date'], ['start', '报名开始', 'date'], ['audience', '招考对象', 'text'], ['code', '岗位代码', 'text'], ['major', '专业要求', 'text'], ['contact', '咨询方式', 'text'], ['method', '报名方式', 'text']];

function changes(state, e) {
  if (!state.publicJobs.length) return empty('目录里没有机关事业单位岗位，无法录入更正。');
  const current = state.publicJobs[0];
  const info = current.publicInfo || {};
  return `<section class="ad-card"><h2>录入公告更正</h2><p class="ad-muted">更正只作用于所选岗位。改动过的字段会以「原值 → 新值」展示，收藏该岗位的用户收到一次通知，跟随截止时间的提醒随之更新；未改动的字段不会被记录。</p>
    <form class="ad-form" data-change><label>岗位<select name="jobId" required>${state.publicJobs.map(job => `<option value="${e(job.id)}">${e(job.company)} · ${e(job.title)} · 截止 ${e(job.deadline || '未定')}</option>`).join('')}</select></label>
    <div class="ad-form-row"><label>变更日期<input type="date" name="date" required></label><label>补充公告链接<input type="url" name="url" placeholder="https://" maxlength="500"></label></div>
    <label>变更说明<textarea name="body" rows="2" required maxlength="600" placeholder="例如：新增两个可报专业，报名改走邮箱并延期"></textarea></label>
    <div class="ad-form-row">${changeFields.map(([key, label, type]) => `<label>${label}<input type="${type}" name="field-${key}" value="${e(key === 'deadline' ? current.deadline : info[key] || '')}" maxlength="600"></label>`).join('')}</div>
    <label>公告通用条件（每行一条）<textarea name="field-conditions" rows="3">${e((info.conditions || []).join('\n'))}</textarea></label>
    <div class="oh-error" role="alert"></div><button class="oh-primary" type="submit">保存更正</button></form></section>`;
}

function feeds(state, e) {
  return `<section class="ad-card"><h2>从公开招聘板刷新</h2><p class="ad-muted">${state.schedule?.enabled ? `每天 ${e(state.schedule.at)}（北京时间）会自动刷新；这里是手动触发。` : '定时刷新已关闭，只能在这里手动触发。'}拉取完整职位清单。清单完整时，清单里没有的职位会被标为已结束；拉取失败时保留上次核验结果并记录原因。</p>
    <div class="ad-actions">${state.boards.map(board => `<button class="oh-secondary" data-sync="${e(board)}">刷新 ${e(board)}</button>`).join('')}<button class="oh-primary" data-sync="">全部刷新</button></div></section>
    <section class="ad-card"><h2>导入 BOSS 直聘快照</h2><p class="ad-muted">在已登录的浏览器里用 boss-zp 连接器执行「检查登录 → 读取当前职位」，把返回的 JSON 数组粘贴到下面或选择文件。只新增或刷新快照里出现的职位，不会关闭未出现的职位；同单位、同城、同名的岗位会进入「疑似重复」等待核对。</p>
    <form class="ad-form" data-import><label>选择快照文件<input type="file" name="file" accept="application/json,.json"></label><label>或粘贴 JSON<textarea name="snapshot" rows="7" placeholder='[{"index":1,"jobId":"…","jobName":"…","companyName":"…"}]' spellcheck="false"></textarea></label><div class="oh-error" role="alert"></div><button class="oh-primary" type="submit">导入快照</button></form></section>`;
}

const sections = { overview, reviews, duplicates, reports, feeds, changes };

function shell(app, current, content) {
  return `<div class="ad-page"><header class="ad-header"><div><h1>后台管理</h1><p>审核投稿、核对重复、查看刷新结果、录入公告更正。</p></div></header>
    <nav class="ad-tabs" aria-label="后台分区">${tabs.map(([key, label, icon]) => `<a class="ad-tab${key === current ? ' active' : ''}" href="#admin/${key}"${key === current ? ' aria-current="page"' : ''}>${app.icon(icon)}${label}</a>`).join('')}</nav>${content}</div>`;
}

// One action helper for every moderation button: post, then reload the section so counts stay truthful.
async function act(app, section, path, body, message) {
  try {
    const reply = await app.api(path, { method: 'POST', body });
    app.toast(message(reply));
    await showAdmin(app, section);
    return reply;
  } catch (error) { app.toast(error.message); return null; }
}

function bindActions(app, section) {
  for (const button of app.root.querySelectorAll('[data-act]')) button.addEventListener('click', () => {
    const body = { id: button.dataset.id };
    if (button.dataset.status) body.status = button.dataset.status;
    if (button.dataset.decision) body.decision = button.dataset.decision;
    const done = { reviews: () => '审核结果已保存', duplicates: () => '已处理待核对岗位', reports: () => '已标记为处理完毕' }[button.dataset.act];
    act(app, section, '/api/admin/' + button.dataset.act, body, done);
  });
}

function bindFeeds(app, section) {
  for (const button of app.root.querySelectorAll('[data-sync]')) button.addEventListener('click', async () => {
    // The section is redrawn after a refresh, so each board's outcome is reported in the toast;
    // the overview keeps the lasting record.
    for (const other of app.root.querySelectorAll('[data-sync]')) other.disabled = true;
    button.textContent = '正在拉取…';
    try {
      const reply = await app.api('/api/admin/sync', { method: 'POST', body: { board: button.dataset.sync } });
      app.toast(reply.results.map(row => `${row.board}：${row.error || (row.stale ? '已有更新的刷新记录，跳过' : `新增 ${row.added}，更新 ${row.updated}，待核对 ${row.pending}`)}`).join('　|　'), 9000);
      await showAdmin(app, section);
    } catch (error) {
      app.toast(error.message);
      await showAdmin(app, section);
    }
  });
  const form = app.root.querySelector('[data-import]');
  const file = form.elements.file, paste = form.elements.snapshot, error = form.querySelector('.oh-error');
  file.addEventListener('change', () => {
    const chosen = file.files[0];
    if (!chosen) return;
    const reader = new FileReader();
    reader.onload = () => { paste.value = String(reader.result); };
    reader.onerror = () => { error.textContent = '文件读取失败，可以直接粘贴内容。'; };
    reader.readAsText(chosen);
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    error.textContent = '';
    let jobs;
    try { jobs = JSON.parse(paste.value.replace(/^\uFEFF/, '')); }
    catch { error.textContent = 'JSON 无法解析，请粘贴连接器返回的完整数组。'; return; }
    // The connector may hand back an object that wraps the list; both shapes are accepted.
    const list = Array.isArray(jobs) ? jobs : jobs?.jobs;
    if (!Array.isArray(list)) { error.textContent = '快照需要是职位数组。'; return; }
    form.querySelector('[type=submit]').disabled = true;
    await act(app, section, '/api/admin/import', { platform: 'boss', jobs: list }, counts => `已导入：新增 ${counts.added}，更新 ${counts.updated}，待核对 ${counts.pending}`);
  });
}

function bindChange(app, jobs) {
  const form = app.root.querySelector('[data-change]');
  const error = form.querySelector('.oh-error');
  const fill = () => {
    const job = jobs.find(item => item.id === form.elements.jobId.value);
    if (!job) return;
    const info = job.publicInfo || {};
    for (const [key] of changeFields) form.elements['field-' + key].value = key === 'deadline' ? job.deadline || '' : info[key] || '';
    form.elements['field-conditions'].value = (info.conditions || []).join('\n');
  };
  form.elements.jobId.addEventListener('change', fill);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    error.textContent = '';
    const job = jobs.find(item => item.id === form.elements.jobId.value);
    if (!job) return;
    const value = key => String(form.elements['field-' + key].value).trim();
    const info = job.publicInfo || {};
    const patch = {};
    if (value('deadline') !== (job.deadline || '')) patch.deadline = value('deadline');
    const conditions = value('conditions') ? value('conditions').split('\n').map(line => line.trim()).filter(Boolean) : [];
    const publicInfo = {};
    for (const key of ['start', 'audience', 'code', 'major', 'contact', 'method']) if (value(key) !== (info[key] || '')) publicInfo[key] = value(key);
    if (JSON.stringify(conditions) !== JSON.stringify(info.conditions || [])) publicInfo.conditions = conditions;
    if (Object.keys(publicInfo).length) patch.publicInfo = publicInfo;
    if (!Object.keys(patch).length) { error.textContent = '没有任何字段发生变化。'; return; }
    const submit = form.querySelector('[type=submit]');
    submit.disabled = true;
    const change = { id: 'console-' + Date.now().toString(36), date: form.elements.date.value, body: form.elements.body.value.trim(), url: form.elements.url.value.trim() };
    const reply = await act(app, 'changes', '/api/admin/changes', { jobId: job.id, change, patch }, () => '更正已保存，收藏该岗位的用户会收到通知');
    submit.disabled = false;
  });
}

export async function showAdmin(app, section = 'overview') {
  if (!tabs.some(([key]) => key === section)) section = 'overview';
  const e = app.esc;
  const denied = app.me.user && !app.me.user.admin;
  const gate = !app.me.user
    ? `<div class="ad-empty"><h2>登录后进入后台</h2><button class="oh-primary" type="button" data-login>登录</button></div>`
    : denied ? `<div class="ad-empty"><h2>需要管理员权限</h2><p>由运维在服务器上执行 <code>node scripts/catalog.mjs admin 你的用户名 on</code> 授予。</p><a class="oh-secondary" href="#discover">返回岗位发现</a></div>` : '';
  if (gate) {
    app.root.innerHTML = shell(app, section, gate);
    app.root.querySelector('[data-login]')?.addEventListener('click', () => app.openAuth(app));
    return;
  }
  app.root.innerHTML = shell(app, section, '<p class="ad-empty-text">正在读取目录状态…</p>');
  let state;
  try { state = await app.api('/api/admin/state'); }
  catch (error) {
    if (!location.hash.startsWith('#admin')) return;
    app.root.innerHTML = shell(app, section, `<div class="ad-empty"><h2>读取失败</h2><p>${e(error.message)}</p><button class="oh-secondary" type="button" data-retry>重试</button></div>`);
    app.root.querySelector('[data-retry]').addEventListener('click', () => showAdmin(app, section));
    return;
  }
  // The reader may have moved on while the state was loading; a late reply must not overwrite the new page.
  if (!location.hash.startsWith('#admin')) return;
  app.root.innerHTML = shell(app, section, sections[section](state, e));
  bindActions(app, section);
  if (section === 'feeds') bindFeeds(app, section);
  if (section === 'changes') bindChange(app, state.publicJobs);
}
