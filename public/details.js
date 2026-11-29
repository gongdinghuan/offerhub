import { chinaDay, isEnded } from './discovery.js';

const changeFields = {
  deadline: '报名截止', method: '报名方式', major: '专业要求',
  start: '报名开始', requirements: '资格要求', contact: '咨询方式',
  audience: '招考对象', code: '岗位代码', conditions: '公告通用条件',
};
const reviewStates = { pending: '待审核', published: '已发布', rejected: '未通过', withdrawn: '已撤下' };

function safeLink(value) {
  try {
    const url = new URL(value);
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch { return ''; }
  return '';
}

function asText(value) {
  if (Array.isArray(value)) return value.filter(Boolean).join('、');
  return String(value ?? '').trim();
}

function list(value) {
  return Array.isArray(value) ? value.filter(Boolean) : value ? [value] : [];
}

function dateText(value) {
  const text = asText(value);
  if (!text) return '未披露';
  if (/^\d{4}-\d\d(?:-\d\d)?$/.test(text)) return text;
  const time = new Date(text);
  if (Number.isNaN(time.getTime())) return text;
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(time);
}

function external(url, label, esc, className = '') {
  const safe = safeLink(url);
  return safe ? `<a class="${className}" href="${esc(safe)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>` : '';
}

export function groupJobReviews(job, reviews) {
  const same = [], other = [];
  for (const review of reviews) {
    if (review.company !== job.company) continue;
    if (job.city && job.category && review.category === job.category && review.city === job.city) same.push(review);
    else other.push(review);
  }
  return { same, other };
}

export function sourceAction(job, source) {
  if (job.demo) return { apply: false, url: '', label: '示例来源' };
  const url = safeLink(source.url);
  if (!url) return { apply: false, url: '', label: '暂无原文链接' };
  if (source.status === 'closed' || isEnded(job)) return { apply: false, url, label: '查看历史原文' };
  if (source.checkError || source.status !== 'open') return { apply: false, url, label: '查看来源并核实' };
  return { apply: true, url, label: job.type === 'public' ? '查看官方报名说明' : '前往原渠道投递' };
}

function unitMark(job, e) {
  const color = /^#[0-9a-f]{6}$/i.test(job.color) ? job.color : '#3566c6';
  return `<span class="dt-mark" style="--unit-color:${color}">${e(job.logo || job.company.slice(0, 2))}</span>`;
}

function rows(entries, esc) {
  return `<dl class="dt-rows">${entries.map(([name, value]) =>
    `<div><dt>${esc(name)}</dt><dd>${esc(asText(value) || '未披露')}</dd></div>`).join('')}</dl>`;
}

function points(values, e) {
  return list(values).length
    ? `<ul class="dt-points">${list(values).map(value => `<li>${e(value)}</li>`).join('')}</ul>`
    : '<p class="dt-muted">来源暂未披露。</p>';
}

function sourceCards(app, job) {
  const e = app.esc;
  // The channel the reader recorded for this job is named on its own card, so a revisit shows where they applied.
  const track = app.me?.tracks?.find(item => item.jobId === job.id && item.channel);
  return (job.sources || []).map(source => {
    const action = sourceAction(job, source);
    const closed = source.status === 'closed' || isEnded(job);
    const status = closed ? '已结束' : source.checkError || source.status !== 'open' ? '状态待核实' : '来源标示在招';
    const extra = [];
    if (source.sourceTitle) extra.push(['原始岗位名', source.sourceTitle]);
    if (source.duties?.length) extra.push(['该渠道职责', source.duties]);
    if (source.variableSalary) extra.push(['浮动收入', source.variableSalary]);
    if (source.payMonths) extra.push(['发薪月数', source.payMonths]);
    const applied = track && [source.name, source.publisher].includes(track.channel);
    return `<article class="dt-source">
      <div class="dt-split"><div class="dt-flex"><h3>${e(source.name)}</h3>${applied ? `<span class="dt-badge dt-applied">我从此渠道投递${track.appliedDate ? ' · ' + e(track.appliedDate) : ''}</span>` : ''}</div><span class="dt-badge ${!closed && !source.checkError && source.status === 'open' ? 'dt-valid' : ''}">${status}</span></div>
      ${rows([['发布方', source.publisher], ['原始薪资', source.salary], ['固定底薪', source.baseSalary],
        ...extra, ['发布于', dateText(source.publishedAt)], ['上次成功核验', dateText(source.checkedAt)]], e)}
      ${source.checkError ? `<p class="dt-tip">本次核验失败，请以原文为准。${source.attemptedAt ? `最近尝试于 ${e(dateText(source.attemptedAt))}。` : ''}</p>` : ''}
      <div class="dt-source-actions"><div>${action.url ? `${external(action.url, action.label, e, 'dt-primary dt-link')}<small>${e(new URL(action.url).host)}</small>` : `<span class="dt-disabled">${e(action.label)}</span>`}</div>
        <button type="button" class="dt-text" data-report="${e(source.id)}">来源报错</button></div>
    </article>`;
  }).join('') || '<p class="dt-muted">暂无已收录的来源。</p>';
}

function publicPanel(job, e) {
  const info = job.publicInfo || {};
  const changes = list(job.changes);
  return `<section class="dt-panel"><h2>报考条件与报名安排</h2>
    ${rows([['岗位代码', info.code], ['招考对象', info.audience], ['学历要求', job.education],
      ['专业要求', info.major], ['报名开始（北京时间）', dateText(info.start)], ['报名截止（北京时间）', dateText(job.deadline)],
      ['报名方式', info.method], ['咨询方式', info.contact]], e)}
    <h3>公告通用条件</h3>${points(info.conditions, e)}
    <p class="dt-tip">专业名称相近或目录中未列明时，需向招聘单位确认。</p>
    ${external(info.attachmentUrl, info.attachmentLabel || '打开官方岗位表', e, 'dt-inline-link')}
    ${changes.length ? `<h3>公告变更</h3>${changes.map(change => {
      const keys = new Set([...Object.keys(change.before || {}), ...Object.keys(change.after || {})]);
      return `<aside class="dt-change"><time>${e(dateText(change.date))}</time><p>${e(change.body || '岗位信息已更新')}</p>
        ${[...keys].map(key => `<p><b>${e(changeFields[key] || key)}</b>　${e(asText(change.before?.[key]) || '未披露')} → ${e(asText(change.after?.[key]) || '未披露')}</p>`).join('')}
        ${external(change.url, '查看补充公告', e, 'dt-inline-link')}</aside>`;
    }).join('')}` : ''}
  </section>`;
}

// Structured interview facts from the author, shown as short labels under the story.
export function reviewFacts(review) {
  const facts = [];
  if (Number.isInteger(review.rounds) && review.rounds > 0) facts.push(review.rounds + ' 轮面试');
  if (review.takeHome) facts.push('作业耗时 ' + review.takeHome);
  if (Number.isInteger(review.responseDays) && review.responseDays >= 0) facts.push(review.responseDays === 0 ? '当天有反馈' : review.responseDays + ' 天后有反馈');
  return facts;
}

function reviewCard(review, e) {
  const facts = reviewFacts(review);
  return `<article class="dt-review">
    <div class="dt-split"><div class="dt-flex"><span class="dt-avatar">${review.type === '面试' ? '面' : '职'}</span><div><strong>匿名${review.type === '面试' ? '面试者' : '员工'}</strong><small>${e([review.city || '城市未披露', review.category || '岗位未披露'].join(' · '))}</small></div></div><span class="dt-badge">${e(review.type || '体验')}经历</span></div>
    <p>${e(review.body || '')}</p>${facts.length ? `<ul class="dt-facts">${facts.map(fact => `<li>${e(fact)}</li>`).join('')}</ul>` : ''}
    <footer><span>体验于 ${e(dateText(review.date))}</span><span>${external(review.sourceUrl, (review.source || '来源') + ' · 原文', e, 'dt-inline-link') || e(review.source || '用户投稿')}${review.demo ? ' · 示例评价' : ''}</span></footer>
  </article>`;
}

function reviewList(records, e, emptyText) {
  const sorted = [...records].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  return sorted.map(item => reviewCard(item, e)).join('') || `<p class="dt-empty">${e(emptyText)}</p>`;
}

function relatedReviews(app, job) {
  const e = app.esc;
  const { same, other } = groupJobReviews(job, app.reviews);
  return `<section class="dt-panel"><div class="dt-split"><h2>岗位评价</h2><button type="button" data-write class="dt-outline">写评价</button></div>
    <h3>同单位、同城、同类岗位 <span class="dt-count">${same.length}</span></h3>
    ${reviewList(same, e, '暂无匹配到此城市和岗位的评价。')}
    ${other.length ? `<details class="dt-other"><summary>该单位其他岗位或地区的评价（${other.length}）</summary>${reviewList(other, e, '')}</details>` : ''}
    <a class="dt-inline-link" href="#company/${encodeURIComponent(job.company)}">查看单位全部评价</a>
  </section>`;
}

function bindWrites(app, job, render) {
  const ask = action => app.me?.user ? action() : app.openAuth(action);
  app.root.querySelector('[data-write]')?.addEventListener('click', () => ask(() => editReview(app, [job], null, render)));
  for (const button of app.root.querySelectorAll('[data-report]')) {
    button.addEventListener('click', () => ask(() => reportSource(app, job, button.dataset.report)));
  }
}

export function showJob(app, id) {
  const job = app.jobs.find(item => String(item.id) === String(id));
  if (!job) {
    app.root.innerHTML = '<section class="dt-shell"><div class="dt-panel"><h1>未找到该岗位</h1><a href="#discover" class="dt-inline-link">返回找工作</a></div></section>';
    return;
  }
  const e = app.esc;
  const track = app.me?.tracks?.find(item => item.jobId === job.id);
  const ended = isEnded(job);
  app.root.innerHTML = `<div class="dt-shell"><nav aria-label="页面位置" class="dt-crumb"><a href="#discover">找工作</a><span>/</span>岗位详情</nav>
    <header class="dt-heading"><div class="dt-heading-main">
      <span class="dt-kicker">${job.type === 'public' ? '机关事业单位招聘' : '企业招聘'}${job.demo ? ' · 示例岗位' : ''}${ended ? ' · 已结束' : ''}</span>
      <h1>${e(job.title)}</h1>
      <a class="dt-company-link" href="#company/${encodeURIComponent(job.company)}">${e(job.company)}</a>
      <p class="dt-meta">${e([job.city, job.district, job.experience, job.education].filter(Boolean).join(' · '))}</p>
      <div class="dt-tags">${(job.tags || []).map(tag => `<span>${e(tag)}</span>`).join('')}</div></div>
      <div class="dt-heading-side"><strong class="dt-salary">${e(job.salary || (job.type === 'public' ? '见公告' : '未披露'))}</strong>
      <div class="dt-flex"><button type="button" class="dt-outline" data-save aria-pressed="${!!track?.saved}">${track?.saved ? '已收藏' : '收藏岗位'}</button><button type="button" class="dt-primary" data-sources>查看招聘渠道</button></div></div>
    </header>
    <div class="dt-layout"><div class="dt-column">
      ${job.type === 'public' ? publicPanel(job, e) : ''}
      <section class="dt-panel"><h2>${job.type === 'public' ? '岗位说明' : '职位说明'}</h2><h3>工作职责</h3>${points(job.duties, e)}
        <h3>岗位要求</h3>${points(job.requirements, e)}</section>
      <section class="dt-panel" data-source-section tabindex="-1"><h2>招聘渠道 <span class="dt-count">${job.sources?.length || 0}</span></h2>
        <p class="dt-muted">核对各渠道的招聘条件和接收站点，再选择原渠道。</p>${sourceCards(app, job)}</section>
      ${relatedReviews(app, job)}</div>
      <aside class="dt-column"><section class="dt-panel"><h2>用人单位</h2><div class="dt-unit-line">${unitMark(job, e)}<div><strong>${e(job.company)}</strong><small>${e(job.industry || '所属行业未披露')}</small></div></div>
        <a class="dt-block-link" href="#company/${encodeURIComponent(job.company)}">查看单位与评价</a></section>
        <section class="dt-panel"><h2>我的跟进</h2>
        ${track ? rows([['当前进度', track.stage || '待投递'], ['上次投递渠道', track.channel || '暂无记录'], ['下次提醒', track.remindAt ? dateText(track.remindAt) : '未设置']], e) : '<p class="dt-muted">记录投递渠道、面试安排和下次跟进时间。</p>'}
        <button type="button" data-track class="dt-outline dt-wide">${track ? '管理跟进记录' : '记录进度 / 设提醒'}</button>
        </section></aside></div></div>`;
  app.root.querySelector('[data-save]').addEventListener('click', () => app.toggleSaved(job.id));
  app.root.querySelector('[data-track]').addEventListener('click', () => app.openTrack(job.id));
  app.root.querySelector('[data-sources]').addEventListener('click', () => {
    const section = app.root.querySelector('[data-source-section]');
    section.focus({ preventScroll: true });
    section.scrollIntoView({ block: 'start', behavior: 'smooth' });
  });
  bindWrites(app, job, () => app.rerender());
}

function options(values, label, e) {
  const unique = [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  return `<option value="">${e(label)}</option>` + unique.map(value => `<option value="${e(value)}">${e(value)}</option>`).join('');
}

function showUnitList(app) {
  const e = app.esc;
  const units = new Map();
  for (const job of app.jobs) {
    if (!units.has(job.company)) units.set(job.company, []);
    units.get(job.company).push(job);
  }
  app.root.innerHTML = `<div class="dt-shell"><header class="dt-list-heading"><div><h1>单位与评价</h1><p>按单位、岗位和城市查找工作体验。</p></div><button type="button" data-mine class="dt-outline">我的投稿</button></header>
    <div class="dt-panel"><div class="dt-filter-bar"><label>单位名称<input type="search" data-search placeholder="搜索用人单位"></label>
    <label>工作城市<select data-city>${options(app.jobs.map(job => job.city), '全部城市', e)}</select></label>
    <label>单位类型<select data-kind><option value="">全部类型</option><option value="enterprise">企业</option><option value="public">机关事业单位</option></select></label>
    </div><p class="dt-muted" data-count role="status"></p><div class="dt-directory" data-list></div></div></div>`;
  const query = app.root.querySelector('[data-search]');
  const city = app.root.querySelector('[data-city]');
  const kind = app.root.querySelector('[data-kind]');
  const update = () => {
    const matches = [...units.entries()].filter(([name, jobs]) =>
      name.toLowerCase().includes(query.value.trim().toLowerCase()) &&
      jobs.some(job => (!city.value || city.value === job.city) && (!kind.value || kind.value === job.type)));
    app.root.querySelector('[data-count]').textContent = `共 ${matches.length} 家单位`;
    app.root.querySelector('[data-list]').innerHTML = matches.map(([company, jobs]) => {
      const active = jobs.filter(job => !isEnded(job)).length;
      const count = app.reviews.filter(review => review.company === company).length;
      return `<a class="dt-unit-card" href="#company/${encodeURIComponent(company)}">
        <div class="dt-unit-line">${unitMark(jobs[0], e)}<div><strong>${e(company)}</strong><small>${e([...new Set(jobs.map(j => j.city).filter(Boolean))].join('、') || '工作地未披露')}</small></div></div>
        <footer><span>${active} 个可查看机会</span><span>${count} 条评价</span>${jobs.every(j => j.demo) ? '<span class="dt-sample">示例单位</span>' : ''}</footer></a>`;
    }).join('') || '<p class="dt-empty">未找到符合条件的单位，可调整名称或城市再试。</p>';
  };
  query.addEventListener('input', update);
  city.addEventListener('change', update);
  kind.addEventListener('change', update);
  app.root.querySelector('[data-mine]').addEventListener('click', () => ownReviews(app));
  update();
}

export function showCompanies(app, company = '') {
  if (!company) return showUnitList(app);
  const e = app.esc;
  const jobs = app.jobs.filter(job => job.company === company);
  if (!jobs.length) {
    app.root.innerHTML = '<div class="dt-shell dt-panel"><h1>未找到该单位</h1><a class="dt-inline-link" href="#companies">返回单位目录</a></div>';
    return;
  }
  const reviews = app.reviews.filter(review => review.company === company);
  app.root.innerHTML = `<div class="dt-shell"><nav aria-label="页面位置" class="dt-crumb"><a href="#companies">单位与评价</a><span>/</span>单位详情</nav>
    <header class="dt-heading"><div class="dt-unit-line">${unitMark(jobs[0], e)}<div>
      <span class="dt-kicker">${jobs[0].type === 'public' ? '机关事业单位' : '企业单位'}${jobs.every(job => job.demo) ? ' · 示例单位' : ''}</span>
      <h1>${e(company)}</h1><p class="dt-meta">${e([...new Set(jobs.map(job => job.city).filter(Boolean))].join(' · '))}</p></div></div>
    <div class="dt-flex"><button data-mine class="dt-outline">我的投稿</button><button data-write class="dt-primary">写评价</button></div></header>
    <div class="dt-layout"><section class="dt-panel"><h2>单位评价 <span class="dt-count">${reviews.length}</span></h2>
      <div class="dt-filter-bar"><label>工作城市<select data-city>${options(reviews.map(item => item.city), '全部城市', e)}</select></label>
      <label>岗位类别<select data-category>${options(reviews.map(item => item.category), '全部岗位', e)}</select></label>
      <label>体验类型<select data-type><option value="">全部体验</option><option value="面试">面试体验</option><option value="在职">在职体验</option></select></label></div>
      <div data-review-list aria-live="polite"></div></section>
      <aside class="dt-panel"><h2>收录岗位 <span class="dt-count">${jobs.length}</span></h2>
      ${jobs.map(job => `<a class="dt-job-link" href="#job/${encodeURIComponent(job.id)}"><strong>${e(job.title)}</strong><small>${e([job.city, job.salary].filter(Boolean).join(' · '))}${isEnded(job) ? ' · 已结束' : ''}</small></a>`).join('')}</aside></div></div>`;
  const update = () => {
    const predicates = ['city', 'category', 'type'].map(field => [field, app.root.querySelector(`[data-${field}]`).value]);
    const filtered = reviews.filter(review => predicates.every(([field, value]) => !value || review[field] === value));
    app.root.querySelector('[data-review-list]').innerHTML = reviewList(filtered, e, '暂无符合当前条件的评价。');
  };
  app.root.querySelectorAll('select').forEach(select => select.addEventListener('change', update));
  update();
  app.root.querySelector('[data-mine]').addEventListener('click', () => ownReviews(app));
  app.root.querySelector('[data-write]').addEventListener('click', () => {
    const open = () => editReview(app, jobs, null, () => app.rerender());
    if (app.me?.user) open(); else app.openAuth(open);
  });
}

function bindForm(dialog, onSubmit) {
  const form = dialog.querySelector('.dt-form');
  const error = form.querySelector('[role=alert]');
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const submit = form.querySelector('[type=submit]');
    if (submit.disabled) return;
    submit.disabled = true;
    error.textContent = '';
    try {
      await onSubmit(Object.fromEntries(new FormData(form)));
    } catch (problem) {
      error.textContent = problem.message || '操作失败，请稍后重试。';
    } finally {
      submit.disabled = false;
    }
  });
}

function editReview(app, jobs, current, after) {
  const e = app.esc;
  const monthPrecision = current?.date?.length === 7;
  const today = monthPrecision ? chinaDay().slice(0, 7) : chinaDay();
  const dialog = app.modal(current ? '更正我的评价' : '分享岗位体验', `<form class="dt-form">
    <p>评价匿名展示，提交后由管理员审核。</p>
    <label>对应岗位<select name="jobId" ${current ? 'disabled' : ''} required>${jobs.map(job => `<option value="${e(job.id)}">${e(job.company)} · ${e(job.city)} · ${e(job.title)}</option>`).join('')}</select></label>
    <div class="dt-form-row"><label>体验类型<select name="type"><option value="面试">面试体验</option><option value="在职"${current?.type === '在职' ? ' selected' : ''}>在职体验</option></select></label>
    <label>体验日期<input type="${monthPrecision ? 'month' : 'date'}" name="date" required max="${today}" value="${e(current?.date?.slice(0, 10) || today)}"></label></div>
    <div class="dt-form-row" data-interview${current?.type === '在职' ? ' hidden' : ''}>
      <label>面试轮次（选填）<input type="number" name="rounds" min="1" max="20" step="1" value="${e(current?.rounds ?? '')}"></label>
      <label>作业耗时（选填）<input name="takeHome" maxlength="40" placeholder="例如 约 2 小时" value="${e(current?.takeHome || '')}"></label>
      <label>反馈用时（选填，天）<input type="number" name="responseDays" min="0" max="365" step="1" value="${e(current?.responseDays ?? '')}"></label></div>
    <label>经历描述<textarea name="body" rows="5" minlength="5" maxlength="3000" required placeholder="可以写具体职责、工作节奏，或面试轮次、作业用时和反馈。">${e(current?.body || '')}</textarea></label>
    <div role="alert" class="dt-error"></div><button class="dt-primary" type="submit">提交审核</button></form>`);
  const interview = dialog.querySelector('[data-interview]');
  dialog.querySelector('[name=type]').addEventListener('change', event => { interview.hidden = event.target.value !== '面试'; });
  bindForm(dialog, async data => {
    const body = { type: data.type, date: data.date, body: data.body.trim() };
    if (!current) body.jobId = data.jobId;
    // Interview facts are optional; empty inputs are left out rather than sent as blanks.
    if (data.type === '面试') {
      if (data.rounds) body.rounds = Number(data.rounds);
      if (data.takeHome.trim()) body.takeHome = data.takeHome.trim();
      if (data.responseDays !== '') body.responseDays = Number(data.responseDays);
    }
    await app.api(current ? '/api/reviews/' + encodeURIComponent(current.id) : '/api/reviews', {
      method: current ? 'PATCH' : 'POST', body,
    });
    dialog.close();
    app.toast('评价已提交审核');
    await app.refreshCatalog();
    await after();
  });
}

function reportSource(app, job, sourceId) {
  const source = job.sources.find(item => String(item.id) === sourceId);
  if (!source) return;
  const dialog = app.modal('反馈渠道信息', `<form class="dt-form"><p>${app.esc(job.title)} · ${app.esc(source.name)}</p>
    <label>问题描述<textarea name="reason" rows="4" maxlength="1600" required placeholder="例如，招聘已结束或原文链接失效。"></textarea></label>
    <div role="alert" class="dt-error"></div><button class="dt-primary" type="submit">提交反馈</button></form>`);
  bindForm(dialog, async ({ reason }) => {
    await app.api('/api/reports', { method: 'POST', body: { jobId: job.id, sourceId: source.id, reason: reason.trim() } });
    dialog.close();
    app.toast('反馈已提交，等待核对');
  });
}

async function ownReviews(app) {
  if (!app.me?.user) return app.openAuth(() => ownReviews(app));
  let reviews;
  try {
    ({ reviews } = await app.api('/api/reviews/mine'));
  } catch (error) { app.toast(error.message); return; }
  const e = app.esc;
  const dialog = app.modal('我的投稿', `<div class="dt-own">${reviews.map(review => {
    const job = app.jobs.find(item => item.id === review.jobId);
    return `<article><div class="dt-split"><b>${e(job?.title || review.category || '岗位评价')}</b>
      <span class="dt-badge">${e(reviewStates[review.status] || review.status)}</span></div>
      <small>${e(job?.company || review.company || '')} · ${e(review.type)} · ${e(dateText(review.date))}</small>
      <p>${e(review.body)}</p>${review.status === 'withdrawn' ? '' : `<div class="dt-flex">
      ${job ? `<button class="dt-outline" data-edit="${e(review.id)}">更正评价</button>` : ''}
      <button class="dt-text" data-withdraw="${e(review.id)}">撤下评价</button></div>`}</article>`;
  }).join('') || '<p class="dt-empty">暂无投稿。可从岗位或单位详情分享经历。</p>'}</div>`);
  for (const button of dialog.querySelectorAll('[data-edit]')) button.addEventListener('click', () => {
    const current = reviews.find(item => String(item.id) === button.dataset.edit);
    const job = app.jobs.find(item => item.id === current?.jobId);
    if (!job) return;
    dialog.close();
    editReview(app, [job], current, async () => { app.rerender(); await ownReviews(app); });
  });
  for (const button of dialog.querySelectorAll('[data-withdraw]')) button.addEventListener('click', () => {
    dialog.close();
    const confirmation = app.modal('撤下这条评价？', `<form class="dt-form"><p>确认后，这条评价将从公开页面撤下。</p>
      <div role="alert" class="dt-error"></div><div class="dt-flex"><button class="dt-outline" type="button" data-cancel>保留评价</button><button class="dt-primary" type="submit">确认撤下</button></div></form>`);
    confirmation.querySelector('[data-cancel]').addEventListener('click', () => { confirmation.close(); ownReviews(app); });
    bindForm(confirmation, async () => {
      await app.api('/api/reviews/' + encodeURIComponent(button.dataset.withdraw), { method: 'DELETE', body: {} });
      confirmation.close();
      app.toast('评价已撤下');
      await app.refreshCatalog();
      app.rerender();
      await ownReviews(app);
    });
  });
}
