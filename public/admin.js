const tabs = [['overview','概览','grid'],['reviews','待审评价','message'],['duplicates','疑似重复','layers'],['reports','来源报错','flag'],['feeds','刷新与导入','send'],['changes','公招更正','file']];
const jobLink = (e, id, text) => id ? `<a href="#job/${encodeURIComponent(id)}">${e(text || '查看岗位')}</a>` : '';
const originLink = (e, url, label) => /^https?:\/\//i.test(url || '')
  ? `<a href="${e(url)}" target="_blank" rel="noopener noreferrer">${e(label)}</a>` : '';
const when = value => {
  if (!value) return '—';
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const time = new Date(text);
  return Number.isNaN(time.getTime()) ? text : new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(time);
};
const empty = text => `<p class="ad-empty-text">${text}</p>`;
function queueNav(section, pagination, total) {
  if (!pagination || pagination.pages <= 1) return '';
  const {page, pages, limit} = pagination;
  const link = (target, label) => `<a class="oh-secondary" href="#admin/${section}?page=${target}">${label}</a>`;
  return `<nav class="ad-actions" aria-label="队列分页"><span class="ad-muted">第 ${(page-1)*limit+1}–${Math.min(page*limit,total)} 条，共 ${total} 条</span>${page > 1 ? link(page-1,'上一页') : ''}${page < pages ? link(page+1,'下一页') : ''}</nav>`;
}
const feedNames = {
  zennioptical: 'Greenhouse · Zenni Optical', scopely: 'Greenhouse · Scopely', veeva: 'Lever · Veeva 上海',
  'bosch-cn': 'SmartRecruiters · 博世中国', 'sh-public': '上海市人社局 · 招聘公告',
  boss: 'BOSS 直聘', 'partner-reviews': '合作方评价',
};
function countsText(counts, board) {
  const labels = { added: '新增', updated: '更新', pending: board === 'partner-reviews' ? '送审' : '疑似重复待核对', unchanged: '内容无变化',
    archivedOnly:'仅归档的较早记录', closed: '已结束渠道', detailsFetched: '详情读取成功', detailsFailed: '详情读取失败' };
  return Object.entries(labels).filter(([key]) => Number.isInteger(counts[key])).map(([key, label]) => label + ' ' + counts[key]).join('，');
}
function runText(run) {
  try { return countsText(JSON.parse(run.result), run.feed) || '已完成'; }
  catch { return run.result; }
}
const runReasons = { scheduled: '定时', 'catch-up': '补跑', retry: '重试', manual: '手动' };
const freshnessLabels = { never: '暂无成功记录', overdue: '已满 24 小时', recent: '近 24 小时内', manual: '按需导入' };

function syncStatus(state, e) {
  const s = state.schedule;
  const timing = !s?.enabled
    ? '定时刷新已关闭。启动时设置 <code>OFFERHUB_SYNC_AT=HH:MM</code> 可开启，也可运行 <code>node scripts/catalog.mjs sync</code> 手动刷新。'
    : `每天 <b>${e(s.at)}</b>（北京时间）刷新企业职位和公招公告，下次 ${e(when(s.nextAt))}。错过定时的来源会在启动后补跑。失败的来源会在 5 分钟后重试，仍失败时再等 30 分钟重试。${s.retryAt ? '下次重试 ' + e(when(s.retryAt)) + '。' : ''}`;
  const outcome = s?.last?.results ? s.last.results.map(row => `${feedNames[row.board] || row.board} ${row.error ? '失败（' + row.error + '）' : row.stale ? '跳过' : countsText(row, row.board)}`).join('；') : '';
  const last = s?.last ? `上次运行 ${e(when(s.last.at))}（${e(runReasons[s.last.reason] || s.last.reason)}）${s.last.error ? `，失败：${e(s.last.error)}` : e(outcome)}。` : '本次启动后还没有运行。';
  return `<section class="ad-card"><h2>同步状态</h2><p class="ad-muted">${timing}${s?.enabled ? last : ''}</p>
    <table class="ad-table"><thead><tr><th>来源</th><th>方式</th><th>上次成功</th><th>更新状态</th><th>最近错误</th></tr></thead><tbody>${state.health.map(row => `<tr class="${row.lastError || row.freshness === 'overdue' ? 'bad' : ''}"><td>${e(feedNames[row.board] || row.board)}</td><td>${row.automatic ? '服务端定时' : '后台导入快照'}</td><td>${e(when(row.lastSuccessAt))}</td><td>${e(freshnessLabels[row.freshness] || '—')}</td><td>${e(row.lastError || '—')}</td></tr>`).join('')}</tbody></table>
    <p class="ad-muted">用户投稿和通过快照导入的合作方评价均在「待审评价」审核后发布。</p></section>`;
}

function overview(state, e) {
  const c = state.counts;
  const tiles = [[c.jobs, '岗位', ''], [c.openSources, '在招渠道', ''], [c.failingSources, '核验失败', 'warn', 'overview'], [c.pendingReviews, '待审评价', 'warn', 'reviews'],
    [c.reports, '来源报错', 'warn', 'reports'], [c.duplicates, '疑似重复', 'warn', 'duplicates']];
  return `<div class="ad-tiles">${tiles.map(([value, label, tone, target]) => `<a class="ad-tile ${tone && value ? tone : ''}" ${target ? `href="#admin/${target}"` : ''}><strong>${e(value)}</strong><span>${label}</span></a>`).join('')}</div>` +
    syncStatus(state, e) +
    `<section class="ad-card"><h2>最近刷新记录</h2><table class="ad-table"><thead><tr><th>来源</th><th>检查时间</th><th>结果</th></tr></thead><tbody>${state.runs.map(run => `<tr class="${/^失败/.test(run.result) ? 'bad' : ''}"><td>${e(feedNames[run.feed] || run.feed)}</td><td>${e(when(run.checkedAt))}</td><td>${e(runText(run))}</td></tr>`).join('') || `<tr><td colspan="3" class="ad-muted">还没有刷新记录。可在「刷新与导入」里发起。</td></tr>`}</tbody></table></section>` +
    `<section class="ad-card"><h2>核验失败的来源 <span class="dt-count">${state.failing.length}</span></h2>${state.failing.length ? state.failing.map(row => `<div class="ad-item"><div class="ad-item-head">${jobLink(e, row.jobId, row.job?.title || '岗位已删除')}<span class="oh-pill">${e(row.name)}</span></div><p class="ad-body">${e(row.error)}</p><p class="ad-muted">最近尝试 ${e(when(row.attemptedAt))} · 上次成功核验 ${e(when(row.checkedAt))}</p></div>`).join('') : empty('所有来源的最近一次核验都成功了。')}</section>`;
}

function reviews(state, e) {
  return `<section class="ad-card"><h2>待审核评价 <span class="dt-count">${state.counts.pendingReviews}</span></h2>${queueNav('reviews', state.pagination, state.counts.pendingReviews)}${state.pendingReviews.length ? state.pendingReviews.map(r => {
    const facts = [r.rounds && `${r.rounds} 轮面试`, r.takeHome && `作业耗时 ${r.takeHome}`, Number.isInteger(r.responseDays) && (r.responseDays === 0 ? '当天有反馈' : `${r.responseDays} 天后有反馈`)].filter(Boolean);
    const origin = originLink(e, r.sourceUrl, (r.source || '评价来源') + ' · 查看原文') || e(r.source || '用户投稿');
    return `<article class="ad-item"><div class="ad-item-head">${jobLink(e, r.jobId, r.job ? `${r.job.company} · ${r.job.title}` : '岗位已删除')}<span class="oh-pill">${e(r.type)} · 体验于 ${e(r.date)}</span></div><p class="ad-muted">${origin}</p><p class="ad-body">${e(r.body)}</p>${facts.length ? `<p class="ad-muted">${e(facts.join(' · '))}</p>` : ''}<div class="ad-actions"><button class="oh-primary" data-act="reviews" data-id="${e(r.id)}" data-status="published">通过并发布</button><button class="oh-secondary" data-act="reviews" data-id="${e(r.id)}" data-status="rejected">不通过</button></div></article>`;
  }).join('') : empty('没有等待审核的评价。')}</section>`;
}

const jobCard = (e, job, label) => job ? `<div class="ad-job"><small>${e(label)}</small><strong>${e(job.title)}</strong><span>${e([job.company, job.city, job.demo ? '示例' : ''].filter(Boolean).join(' · '))}</span></div>` : `<div class="ad-job"><small>${e(label)}</small><span>岗位已删除</span></div>`;

function duplicates(state, e) {
  return `<section class="ad-card"><h2>疑似重复 <span class="dt-count">${state.counts.duplicates}</span></h2>${queueNav('duplicates', state.pagination, state.counts.duplicates)}<p class="ad-muted">单位、城市和岗位名相同的记录不会被自动合并。确认是同一职位时合并，两边渠道都保留；否则按独立岗位收录。</p>${state.duplicates.length ? state.duplicates.map(d => `<article class="ad-item"><div class="ad-pair"><div>${jobCard(e, d.candidate, '新收录')}${d.channels.map(ch => originLink(e, ch.url, (ch.name || '来源') + ' · 打开原文')).join(' ')}</div><div>${jobCard(e, d.target, '已有岗位')}${d.target ? jobLink(e, d.target.id, '打开已有岗位') : ''}</div></div><div class="ad-actions"><button class="oh-primary" data-act="duplicates" data-id="${e(d.incoming)}" data-decision="merge">合并为同一职位</button><button class="oh-secondary" data-act="duplicates" data-id="${e(d.incoming)}" data-decision="separate">作为独立岗位保留</button></div></article>`).join('') : empty('没有等待核对的记录。')}</section>`;
}

function reports(state, e) {
  return `<section class="ad-card"><h2>待核对的来源报错 <span class="dt-count">${state.counts.reports}</span></h2>${queueNav('reports', state.pagination, state.counts.reports)}${state.reports.length ? state.reports.map(r => `<article class="ad-item"><div class="ad-item-head">${jobLink(e, r.jobId, r.job ? `${r.job.title} · ${r.sourceName}` : r.sourceName)}<span class="oh-pill">${e(when(r.createdAt))}</span></div><p class="ad-body">${e(r.reason)}</p><div class="ad-actions"><button class="oh-secondary" data-act="reports" data-id="${e(r.id)}">标记为已处理</button></div></article>`).join('') : empty('没有待处理的报错。')}</section>`;
}

// Keep the full timestamp from an announcement when an operator edits another field.
// Native date inputs discard values that include a time or UTC offset.
const changeFields = [['deadline', '报名截止（日期或含时区的时间）'], ['start', '报名开始'], ['audience', '招考对象'], ['code', '岗位代码'], ['major', '专业要求'], ['contact', '咨询方式'], ['method', '报名方式']];

function changes(state, e) {
  if (!state.publicJobs.length) return empty('目录里没有机关事业单位岗位，无法录入更正。');
  const current = state.publicJobs[0];
  const info = current.publicInfo || {};
  return `<section class="ad-card"><h2>录入公告更正</h2><p class="ad-muted">更正只作用于所选岗位。改动过的字段会以「原值 → 新值」展示，收藏该岗位的用户收到一次通知，跟随截止时间的提醒随之更新；未改动的字段不会被记录。</p>
    <form class="ad-form" data-change><label>岗位<select name="jobId" required>${state.publicJobs.map(job => `<option value="${e(job.id)}">${e(job.company)} · ${e(job.title)} · 截止 ${e(job.deadline || '未定')}</option>`).join('')}</select></label>
    <div class="ad-form-row"><label>变更日期<input type="date" name="date" required></label><label>补充公告链接<input type="url" name="url" placeholder="https://" maxlength="500"></label></div>
    <label>变更说明<textarea name="body" rows="2" required maxlength="600" placeholder="例如：新增两个可报专业，报名改走邮箱并延期"></textarea></label>
    <div class="ad-form-row">${changeFields.map(([key, label]) => `<label>${label}<input type="text" name="field-${key}" value="${e(key === 'deadline' ? current.deadline : info[key] || '')}" maxlength="600"></label>`).join('')}</div>
    <label>公告通用条件（每行一条）<textarea name="field-conditions" rows="3">${e((info.conditions || []).join('\n'))}</textarea></label>
    <div class="oh-error" role="alert"></div><button class="oh-primary" type="submit">保存更正</button></form></section>`;
}

function feeds(state, e) {
  const months = state.partitions || [];
  const history = `<section class="ad-card"><h2>采集历史</h2><p class="ad-muted">按北京时间的采集月份归档。一次观测对应一个来源记录在一次采集中的版本，首次迁移的存量记录标记为基线。</p>
    <table class="ad-table"><thead><tr><th>月份</th><th>观测记录数</th></tr></thead><tbody>${months.map(row => `<tr><td>${e(row.month)}</td><td>${e(row.observations)}</td></tr>`).join('') || '<tr><td colspan="2">暂无历史记录</td></tr>'}</tbody></table></section>`;
  const form = (platform, example, submit) => `<form class="ad-form" data-import="${platform}"><label>选择快照文件<input type="file" name="file" accept="application/json,.json"></label><label>或粘贴 JSON<textarea name="snapshot" rows="6" required placeholder="${e(example)}" spellcheck="false"></textarea></label><div class="oh-error" role="alert"></div><button class="oh-primary" type="submit">${submit}</button></form>`;
  return `<section class="ad-card"><h2>刷新公开来源</h2><p class="ad-muted">${state.schedule?.enabled ? `每天 ${e(state.schedule.at)}（北京时间）自动刷新。` : '定时刷新已关闭。'}企业招聘板成功返回完整清单后，会将退出清单的职位渠道标为已结束。上海市人社局按公告增量收录，历史公告保留。各来源的刷新结果可在「概览」查看。</p>
    <div class="ad-actions">${state.boards.map(board => `<button class="oh-secondary" data-sync="${e(board)}">刷新 ${e(feedNames[board] || board)}</button>`).join('')}<button class="oh-primary" data-sync="">全部刷新</button></div></section>
    ${history}
    <section class="ad-card"><h2>导入 BOSS 直聘职位</h2><p class="ad-muted">导入已登录浏览器中 boss-zp 连接器读取的职位快照。快照可包含 capturedAt 记录实际采集时间。仅更新本批次出现的职位，同单位、同城、同名的记录会进入「疑似重复」。</p>
    ${form('boss', '[{"jobId":"…","jobName":"…","companyName":"…"}]', '导入职位')}</section>
    <section class="ad-card"><h2>导入合作方评价</h2><p class="ad-muted">选择已取得使用权的评价快照，每批最多 500 条。单位、城市和岗位类别须与站内岗位一致。新增或修改的评价会进入「待审评价」，审核时可查看原文。</p>
    ${form('partner-reviews', JSON.stringify({sourceId:'partner-id',sourceName:'来源名称',reviews:[{externalId:'外部编号',sourceUrl:'https://example.com/reviews/1',jobId:'站内岗位编号',company:'用人单位',city:'城市',category:'岗位类别',type:'面试',date:'YYYY-MM',body:'评价正文'}]}, null, 2), '导入评价')}</section>`;
}

const sections = { overview, reviews, duplicates, reports, feeds, changes };

function shell(app, current, content) {
  return `<div class="ad-page"><header class="ad-header"><div><h1>后台管理</h1><p>审核投稿、核对重复、查看刷新结果、录入公告更正。</p></div></header>
    <nav class="ad-tabs" aria-label="后台分区">${tabs.map(([key, label, icon]) => `<a class="ad-tab${key === current ? ' active' : ''}" href="#admin/${key}"${key === current ? ' aria-current="page"' : ''}>${app.icon(icon)}${label}</a>`).join('')}</nav>${content}</div>`;
}

// One action helper for every moderation button: post, then reload the section so counts stay truthful.
async function act(app, section, path, body, message) {
  const view = location.hash;
  try {
    const reply = await app.api(path, { method: 'POST', body });
    let note = message(reply);
    if (path !== '/api/admin/reports') {
      try { await app.refreshCatalog(); }
      catch { note += '。当前页面的目录读取失败，重新打开页面可查看最新记录。'; }
    }
    app.toast(note, 8000);
    if (location.hash === view) await showAdmin(app, section);
    return reply;
  } catch (error) { app.toast(error.message); return null; }
}

function bindActions(app, section) {
  for (const button of app.root.querySelectorAll('[data-act]')) button.addEventListener('click', () => {
    const body = button.dataset.act === 'duplicates' ? { incoming: button.dataset.id } : { id: button.dataset.id };
    if (button.dataset.status) body.status = button.dataset.status;
    if (button.dataset.decision) body.decision = button.dataset.decision;
    const done = { reviews: () => '审核结果已保存', duplicates: () => '已处理待核对岗位', reports: () => '已标记为处理完毕' }[button.dataset.act];
    act(app, section, '/api/admin/' + button.dataset.act, body, done);
  });
}

function bindFeeds(app, section) {
  for (const button of app.root.querySelectorAll('[data-sync]')) button.addEventListener('click', async () => {
    for (const other of app.root.querySelectorAll('[data-sync]')) other.disabled = true;
    const label = button.textContent;
    button.textContent = '正在拉取…';
    const reply = await act(app, section, '/api/admin/sync', { board: button.dataset.sync }, ({results}) =>
      results.map(row => `${feedNames[row.board] || row.board}　${row.error || (row.stale ? '已跳过较早的清单' : countsText(row, row.board))}`).join(' | '));
    if (!reply && button.isConnected) {
      button.textContent = label;
      for (const other of app.root.querySelectorAll('[data-sync]')) other.disabled = false;
    }
  });
  for (const form of app.root.querySelectorAll('[data-import]')) bindImport(app, section, form);
}

function bindImport(app, section, form) {
  const platform = form.dataset.import;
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
    let snapshot;
    try { snapshot = JSON.parse(paste.value.replace(/^\uFEFF/, '')); }
    catch { error.textContent = 'JSON 无法解析，请检查快照内容。'; return; }
    const body = { platform, snapshot };
    const submit = form.querySelector('[type=submit]');
    submit.disabled = true;
    try {
      await act(app, section, '/api/admin/import', body, ({counts}) => '已导入，' + countsText(counts, platform));
    } finally { submit.disabled = false; }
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
  const view = location.hash;
  const page = new URLSearchParams(view.split('?')[1] || '').get('page') || '1';
  const query = ['reviews','duplicates','reports','feeds'].includes(section) ? '?' + new URLSearchParams({queue:section, page}) : '';
  let state;
  try { state = await app.api('/api/admin/state' + query); }
  catch (error) {
    if (location.hash !== view) return;
    app.root.innerHTML = shell(app, section, `<div class="ad-empty"><h2>读取失败</h2><p>${e(error.message)}</p><button class="oh-secondary" type="button" data-retry>重试</button></div>`);
    app.root.querySelector('[data-retry]').addEventListener('click', () => showAdmin(app, section));
    return;
  }
  // The reader may have moved on while the state was loading; a late reply must not overwrite the new page.
  if (location.hash !== view) return;
  app.root.innerHTML = shell(app, section, sections[section](state, e));
  bindActions(app, section);
  if (section === 'feeds') bindFeeds(app, section);
  if (section === 'changes') bindChange(app, state.publicJobs);
}
