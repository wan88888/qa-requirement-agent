import {designOptions,designPanel,bindDesign} from './design.js';
import {createDesk} from './desk.js';
import {connectCenter,resumeKey} from './center.js';
import {suggestFields} from './wizard.js';
import {createLearning} from './learning.js';
import { trail, rollup, planChooser } from './flow.js';
import {controls,memberPage,bindAgent} from './agent.js';
import { overview } from './overview.js';
import { createProjects } from './projects.js';
import { createWorkspace } from './workspace.js';
const $ = selector => document.querySelector(selector);
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const icons = {
  book:'<path d="M12 6c-2-2-6-3-10-2v15c4-1 8 0 10 2 2-2 6-3 10-2V4c-4-1-8 0-10 2Zm0 0v15"/>',
  check: '<path d="m5 12 4 4L19 6"/>', grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  history: '<path d="M3 11a9 9 0 1 1 2.7 7M3 4v7h7M12 7v5l3 2"/>', rules: '<path d="M8 3h8v4H8zM8 5H5v16h14V5h-3M8 12h8M8 16h5"/>', settings: '<path d="M4 7h16M4 17h16"/><circle cx="8" cy="7" r="3"/><circle cx="16" cy="17" r="3"/>',
  link: '<path d="m10 13 4-4M8 16l-1 1a4 4 0 0 1-6-6l5-5a4 4 0 0 1 6 0m0 4a4 4 0 0 1 6 0l-5 5a4 4 0 0 1-6 0" transform="translate(2 1)"/>',
  file: '<path d="M14 2H5v20h14V7l-5-5ZM14 2v6h5M8 12h8M8 16h6"/>', arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>', back: '<path d="M20 12H4m6-6-6 6 6 6"/>',
  spark: '<path d="m12 3 2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4L12 3ZM20 2v4m-2-2h4"/>',
  shield: '<path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z"/><path d="m8 12 3 3 5-6"/>', download: '<path d="M12 3v12m-5-5 5 5 5-5M4 15v6h16v-6"/>',
  external: '<path d="M14 3h7v7M10 14 21 3M10 3H3v18h18v-7"/>', info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7h.01"/>', search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 6 6"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>', clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>', plus: '<path d="M12 5v14M5 12h14"/>', alert: '<path d="m12 3 10 18H2L12 3ZM12 9v5M12 17h.01"/>', layers: '<path d="m12 3 10 5-10 5L2 8l10-5Zm-10 9 10 5 10-5M2 16l10 5 10-5"/>',
};
const icon = (name, size = 20) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || icons.file}</svg>`;
const date = value => new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
const categoryNames = { unreasonable: '不合理需求', missing: '缺失需求', risk: '潜在风险', implicit: '隐性需求', clarification: '待澄清' };
const statusNames = { queued: '排队中', reading: '读取中', reviewing: '评审中', validating: '校验中', publishing: '写入中', completed: '已完成', failed: '未完成' };
const state = { login: null, config: null, tasks: [], selected: null, draft: { url: '', autoPublish: false, includeVisuals: true }, priority: 'all', category: 'all', query: '', historyQuery: '', evidence: null, busy: false, error: '', poll: null };

async function api(path, options = {}) {
  const response = await fetch(`/api${path}`, { ...options, headers: { 'Content-Type': 'application/json', ...options.headers } });
  const data = await response.json();
  if (response.status === 401 && data.code === 'WORKSPACE_LOGIN_REQUIRED' && state.login?.authenticated) location.reload();
  if (!response.ok) throw Object.assign(new Error(data.error || '请求失败，请重试。'),{code:data.code});
  return data;
}
function toast(message) {
  $('#toast').textContent = message; $('#toast').classList.add('visible');
  clearTimeout(toast.timer); toast.timer = setTimeout(() => $('#toast').classList.remove('visible'), 4200);
}
function route() { return location.hash.slice(1) || 'overview'; }
function navigate(to) { if (route() === to) render(); else location.hash = to; }
const scopedForm = /^(overview|home|cases|bugs|runs|history|learning|costs)\/([a-f0-9-]{36})\/([a-f0-9-]{36})$/;
const fromPath = /^(cases|runs|bugs)\/from\/([a-f0-9-]{36})$/;
const projectPath = /^projects(?:\/[a-f0-9-]{36}){0,2}$/;
const sections = ['overview','home','cases','runs','bugs','history','learning','costs'];
function destination(value) {
  if (projectPath.test(value) || scopedForm.test(value) || fromPath.test(value)) return value;
  return /^(overview|home|cases|bugs|history|learning|runs|costs|standards|settings|(review|run)\/[a-f0-9-]{36})$/.test(value) ? value : 'overview';
}
function link(page, scope = state.scope) {
  return scope && sections.includes(page) ? page + '/' + scope.project.id + '/' + scope.version.id : page;
}
function findScope(projectId, versionId) {
  const project = state.projects?.find(p=>p.id===projectId);
  const version = project?.versions.find(v=>v.id===versionId);
  return version ? {project,version} : null;
}
function remember(scope) {
  if (scope) {
    localStorage.setItem('qa-scope', scope.project.id+'/'+scope.version.id);
    localStorage.setItem('qa-version-'+scope.project.id, scope.version.id);
  } else localStorage.removeItem('qa-scope');
}
function switchScope(projectId, versionId) {
  const project = state.projects.find(p=>p.id===projectId);
  const scope = project && (findScope(projectId,versionId || localStorage.getItem('qa-version-'+projectId)) || findScope(projectId,project.versions[0]?.id));
  if (project && !scope) return navigate('projects/'+project.id);
  const page = route().split('/')[0];
  navigate(link(sections.includes(page) ? page : 'overview',scope || null));
}
function loginPage() {
  const { configured, error, redirectOrigin } = state.login;
  const wrongOrigin = configured && redirectOrigin && location.origin !== redirectOrigin;
  return `<main class="login-page"><section class="login-card" aria-labelledby="login-title">
    <div class="brand"><span class="brand-icon">${icon('check', 25)}</span><span>清晰<span class="brand-en">CLARITY</span></span></div>
    <h1 id="login-title">登录 QA 工作台</h1>
    <p>使用飞书账号登录，即可评审需求、生成测试用例和版本测试报告。</p>
    ${error ? `<p class="auth-error" role="alert">${escape(error)}</p>` : ''}
    ${wrongOrigin ? `<a class="button primary" href="${escape(redirectOrigin)}/">在已配置的回调地址登录 ${icon('arrow', 16)}</a>` : `<button class="button primary" data-action="login-feishu" ${configured ? '' : 'disabled'}>使用飞书登录 ${icon('arrow', 16)}</button>`}
    ${state.login.team&&!wrongOrigin?'<button class="text-button" data-agent="login">项目成员登录</button>':''}
    <small>${configured ? '请使用自己的飞书账号。首次登录会将本地工作台绑定到该账号。' : '请先在本地 .env 配置飞书 App ID、App Secret 和回调地址，重启服务后刷新此页。'}</small>
  </section></main>`;
}
function shell(content) {
  const page = route().split('/')[0];
  const active = page==='run'?'runs':page==='review'?({review:'home',cases:'cases',bugs:'bugs'})[state.selected?.kind]:page;
  const { project, version } = state.scope || {};
  const nav = [['overview','grid','我的工作台'],['home','file','需求评审'],['cases','layers','测试用例'],['runs','check','测试执行'],['bugs','shield','版本报告'],['learning','book','知识与学习'],['history','history','任务记录'],['projects','layers','项目与版本'],['settings','settings','设置']];
  const select = (name,label,items,value,initial='') => `<select aria-label="${label}" id="scope-${name}">${initial?`<option value="">${initial}</option>`:''}${items.map(i=>`<option value="${i.id}" ${value===i.id?'selected':''}>${escape(i.name)}</option>`).join('')}</select>`;
  return `<aside class="sidebar">
    <a href="#${link('overview')}" class="brand"><span class="brand-icon">${icon('check', 25)}</span><span>清晰<span class="brand-en">CLARITY</span></span></a>
    <nav aria-label="主导航">${nav.map(([id,glyph,label],i)=>`${[0,5].includes(i)?`<div class="nav-label">${({0:'工作台',5:'管理'})[i]}</div>`:''}<a href="#${link(id)}" class="nav-item ${(active===id||id==='settings'&&['costs','standards'].includes(active))?'active':''}" aria-label="${label}" ${(active===id||id==='settings'&&['costs','standards'].includes(active))?'aria-current="page"':''}>${icon(glyph,18)}<span>${label}</span></a>`).join('')}</nav>
    <div class="sidebar-bottom"><div class="profile"><div class="avatar">QA</div><div>${escape(state.login?.user?.name)}<small><span class="tiny-dot"></span> 飞书已登录</small></div><span class="version">v${escape(state.config.version.split('.').slice(0,2).join('.'))}</span></div></div>
  </aside>
  <div class="app-body"><header class="topbar">
    <div class="scope-switch">${icon('layers',17)}${select('project','切换项目',state.projects||[],project?.id,'全部项目')}
    ${version?`${icon('chevron',13)}${select('version','切换版本',project.versions,version.id)}`:''}
    <a href="#projects${project?'/'+project.id:''}" class="connection-link" aria-label="管理项目与版本" title="管理项目与版本">${icon('settings',16)}</a></div>
    <button class="connection-link logout" data-action="logout-feishu">退出登录</button>
  </header><main id="main">${content}</main></div>`;
}

function formSource() {
  return `<label class="field-label" for="document-url">飞书文档链接</label><div class="input-icon">${icon('link', 18)}<input id="document-url" name="url" type="url" value="${escape(state.draft.url)}" required></div>`;
}

function memoryHint(){
  return state.scope&&state.learning?.active?'<a class="text-button" href="#learning">按需引用已确认的项目知识 →</a>':'';
}
const newDrafts = () => ({ cases: { url: '', parentUrl: '', targetMindnoteUrl: '', destinationMode: 'wiki', includeVisuals: true, autoPublish: false }, bugs: { selected:[], statsOnly:true, url: '', version: '', tableId: '', mapping: {}, closed: '', autoPublish: false }, schema: null });
let qaDraft = newDrafts();
let retryTask = null;
const kindLabel = kind => ({ cases: '生成测试用例', bugs: '版本测试报告', review: '需求评审' })[kind] || '需求评审';
const closedValues = d => [...new Set(d.closed.split(/[，,]/).map(s=>s.trim()).filter(Boolean))];
function reportDefaults(d) {
  const url = new URL(d.url);
  const {version,...fields} = d.mapping;
  return {bugUrl:url.origin+url.pathname.replace(/\/$/,'')+ '?table='+d.tableId, versionField:version,fields,closedStatuses:closedValues(d)};
}
async function saveDefaults(kind) {
  const scope = state.scope, d = qaDraft[kind];
  if (!scope || state.busy) return;
  const cases = kind==='cases';
  const defaults = cases ? {parentUrl:d.destinationMode==='wiki'?d.parentUrl:'',targetMindnoteUrl:d.destinationMode==='existing'?d.targetMindnoteUrl:''} : reportDefaults(d);
  if (cases && !defaults.parentUrl && !defaults.targetMindnoteUrl) throw new Error('请先填写发布位置。');
  if (!cases && (!qaDraft.schema || !d.tableId || !d.mapping.version || !d.mapping.status || !d.mapping.title || !d.mapping.severity || !defaults.closedStatuses.length)) throw new Error('请先完成字段映射和已关闭状态。');
  state.busy=true;
  try {
    const project = await api('/projects/'+scope.project.id,{method:'PATCH',body:JSON.stringify({revision:scope.project.revision,defaults})});
    if (scope!==state.scope) return;
    Object.assign(scope.project,project);
    if (!cases) { d.url=project.defaults.bugUrl; qaDraft.matched=true; }
    toast('已保存为项目默认设置');
  } finally { if (scope===state.scope) { state.busy=false; render(); } }
}
function qaForm(kind) {
  const d = qaDraft[kind];
  const cases = kind === 'cases';
  const fields = qaDraft.schema?.fields || [];
  const reviews = state.tasks.filter(t=>t.kind==='review' && t.sourceUrl && t.status==='completed' && (!t.derivedFrom || t.id===d.reviewId));
  const review = reviews.find(t=>t.id===d.reviewId);
  const plans = state.runs.filter(r=>state.scope || !r.projectId);
  const plan = plans.find(r=>r.id===d.runId);
  const sourceChoice = reviews.length ? `<div><label for="review-source" class="field-label">需求来源</label>
    <select id="review-source"><option value="">读取飞书文档</option>${reviews.map(t=>`<option value="${t.id}" ${review===t?'selected':''}>${escape(t.title)} · ${date(t.createdAt)} · 已采纳 ${t.qualitySummary.adoptedItems} 条意见</option>`).join('')}</select></div>` : '';
  const runChoice = cases?'':state.scope&&plans.length?planChooser(plans,d,escape):plans.length ? `<div><label class="field-label" for="run-source">执行快照</label>
    <select id="run-source" ${state.busy?'disabled':''}><option value="">仅分析 BugList</option>${plans.map(r=>`<option value="${r.id}" ${plan===r?'selected':''}>${escape([r.title,r.version,r.environment,r.build].join(' · '))} · 修订 ${r.revision}</option>`).join('')}</select>
    ${plan?`<p class="field-help">通过 ${plan.summary.passed} · 失败 ${plan.summary.failed} · 阻塞 ${plan.summary.blocked} · 跳过 ${plan.summary.skipped} · 未执行 ${plan.summary.not_run}</p>
    <label class="checkbox-label"><input type="checkbox" name="confirmScope" required ${d.confirmScope?'checked':''}>确认该计划与 BugList 属于同一项目和测试范围</label>`:''}</div>` : '';
  const mappings = [['version', '版本字段', true], ['title', '缺陷标题', true], ['status', '缺陷状态', true], ['severity', '严重程度', true], ['module', '所属模块', false], ['description', '缺陷描述', false]];
  const field = (name, label, type = 'text') => {
    const control = `<input id="qa-${name}" name="${name}" type="${type}" value="${escape(d[name])}" ${name === 'version' && (state.scope || plan) ? 'readonly' : ''} ${['targetMindnoteUrl','parentUrl'].includes(name) && !d.autoPublish ? '' : 'required'}>`;
    return `<div><label class="field-label" for="qa-${name}">${label}</label>${type === 'url' ? `<div class="input-icon">${icon('link', 18)}${control}</div>` : control}</div>`;
  };
  const existing = d.destinationMode === 'existing';
  const missing=state.config.feishu.mode==='oauth' ? (state.config.feishu.oauth.missingQaScopes||[])
    .filter(scope=>scope.startsWith(cases?'mindnote:':'bitable:')) : [];
  const statusOptions = fields.find(f => f.field_name === d.mapping?.status)?.property?.options || [];
  return `<div class="page-heading"><h1>${kindLabel(kind)}</h1></div>
    <section class="panel qa-form-panel"><form id="qa-form" data-kind="${kind}">
      <div class="qa-form-body">
        ${!cases&&qaDraft.matched?`<details class="compact" data-persist="report-source"><summary>已复用 ${escape(qaDraft.schema.tables.find(t=>t.table_id===d.tableId)?.name)} · ${escape(d.version)}　调整配置</summary><div class="report-source">`:''}
        ${cases ? sourceChoice : ''}
        ${review ? `<div class="snapshot">${icon('check',16)} 复用评审快照，不重新读取文档。带入 ${review.qualitySummary.adoptedItems} 条已采纳意见和 ${review.qualitySummary.confirmedRequirements} 个已确认需求点。<a href="#review/${review.id}">查看评审</a></div>` : field('url', cases ? '飞书文档链接' : 'BugList 多维表格链接', 'url')}
        ${cases ? `<details class="compact" data-persist="dest" ${d.autoPublish?'open':''}><summary>思维笔记位置 · ${d.targetMindnoteUrl && existing?'追加到已有笔记':d.parentUrl && !existing?'在知识库新建':'可在发布时设置'}</summary><div class="qa-field-grid">
          <div><label class="field-label" for="qa-destinationMode">发布方式</label>
            <select id="qa-destinationMode" name="destinationMode">
              <option value="wiki" ${existing ? '' : 'selected'}>在知识库新建思维笔记</option>
              <option value="existing" ${existing ? 'selected' : ''}>写入已有思维笔记</option>
            </select></div>
          <div>${existing ? field('targetMindnoteUrl', '原生思维笔记链接', 'url') : field('parentUrl', '知识库父节点链接', 'url')}
            <p class="field-help">${existing ? '用例将追加为独立分支。' : '请选择有权创建子节点的位置。'}</p></div>
        </div>${state.scope?'<button type="button" class="text-button" data-action="save-defaults">保存为项目默认位置</button>':''}</details>` : `<div class="qa-schema-action"><button class="button secondary" type="button" data-action="base-schema" ${state.busy ? 'disabled' : ''}>${state.busy ? '正在读取…' : '读取数据表和字段'}</button>
          <p class="field-help">按版本精确匹配整张表的可见记录，忽略视图筛选。</p></div>
          ${qaDraft.schema ? `<div><label class="field-label" for="qa-table">BugList 数据表</label>
            <select name="tableId" id="qa-table"><option value="">请选择数据表</option>${qaDraft.schema.tables.map(t => `<option value="${escape(t.table_id)}" ${t.table_id === d.tableId ? 'selected' : ''}>${escape(t.name)}</option>`).join('')}</select></div>` : ''}
          ${fields.length ? `<details class="compact" data-persist="mapping" ${qaDraft.matched ? '' : 'open'}><summary>字段映射${qaDraft.matched?' · 已复用项目配置':''}</summary><div class="qa-field-grid">${mappings.map(([key, label, required]) => `<div>
            <label class="field-label" for="map-${key}">${label}${required ? '' : '（可选）'}</label>
            <select id="map-${key}" data-map="${key}" ${required ? 'required' : ''}><option value="">请选择字段</option>${fields.filter(f => key === 'version' ? [1, 3, 4].includes(f.type) : [1, 3].includes(f.type)).map(f => `<option value="${escape(f.field_name)}" ${d.mapping[key] === f.field_name ? 'selected' : ''}>${escape(f.field_name)}</option>`).join('')}</select></div>`).join('')}</div>
            </details><div class="qa-field-grid">${field('version', '目标版本')}<div>${field('closed', '已关闭状态（多个用逗号分隔）')}
            ${statusOptions.length ? `<p class="field-help">表内状态：${statusOptions.map(o => escape(o.name)).join('、')}</p>` : ''}</div></div>
            ${state.scope?'<button type="button" class="text-button" data-action="save-defaults">保存数据表、字段和关闭状态为项目默认值</button>':''}` : ''}${qaDraft.matched?'</div></details>':''}${runChoice}`}
        <div class="review-options">
          ${memoryHint()}
          ${!cases?`<label class="checkbox-label"><input type="checkbox" name="analyze" ${!d.statsOnly?'checked':''}>调用 AI 分析风险</label>`:''}
          ${cases&&state.scope?`<label class="checkbox-label"><input type="checkbox" name="incremental" ${d.incremental?'checked':''}>复用历史用例，仅生成增量</label>`:''}
          ${cases?designOptions(d,false,review?.options?.designMode==='enhanced'):''}
          ${cases && !review ? `<label class="checkbox-label"><input name="includeVisuals" type="checkbox" ${d.includeVisuals ? 'checked' : ''}>分析图片、原型图与画板流程图</label>` : ''}
          <label class="checkbox-label"><input name="autoPublish" type="checkbox" ${d.autoPublish ? 'checked' : ''}>${cases&&d.enhanced?'全部审核后':'生成后'}自动发布到飞书${cases ? '思维笔记' : '云文档'}</label>
        </div>
        ${missing.length ? `<div class="inline-notice"><span>${cases?'发布思维笔记':'读取缺陷'}需补充 ${missing.map(escape).join('、')}。<a href="#settings">前往连接设置</a></span></div>` : ''}
        ${state.error ? `<div class="error-box" role="alert">${escape(state.error)}</div>` : ''}
      </div>
      <div class="form-bottom"><a class="text-button" href="#history">任务记录</a><button class="button primary" type="submit" ${state.busy || !cases && !fields.length ? 'disabled' : ''}>${state.busy ? '处理中…' : cases ? '生成测试用例' : '生成版本报告'} ${icon('arrow', 16)}</button></div>
    </form></section>${recent(kind)}`;
}
async function loadBaseSchema(tableId = '') {
  if (state.busy) return;
  const sourceDraft = qaDraft, sourceUrl = qaDraft.bugs.url, sourceRoute = route();
  state.busy = true; state.error = ''; render();
  try {
    const data = await api('/qa/base-schema', { method: 'POST', body: JSON.stringify({ url: qaDraft.bugs.url, tableId }) });
    if (sourceDraft !== qaDraft || sourceUrl !== qaDraft.bugs.url || sourceRoute !== route()) return;
    const defaults = state.scope?.project.defaults;
    const d = qaDraft.bugs;
    const previous = d.tableId===data.tableId ? d.mapping : {};
    const same = defaults?.bugUrl && defaults.bugUrl === sourceUrl && new URL(defaults.bugUrl).searchParams.get('table')===data.tableId;
    const saved = same ? {...defaults.fields,version:defaults.versionField} : {};
    if (!saved.version && defaults?.versionField && defaults.bugUrl===sourceUrl) saved.version=defaults.versionField;
    qaDraft.schema = data; d.tableId=data.tableId; d.mapping={}; d.confirmScope=false;
    const invalid = [];
    d.mapping=suggestFields(data.fields,{...saved,...previous});
    for (const key of Object.keys(d.mapping)) {
      const wanted = previous[key] ?? saved[key];
      if (wanted && !d.mapping[key]) invalid.push(wanted);
    }
    qaDraft.matched = !!(same && Object.entries(saved).every(([key,name])=>d.mapping[key]===name) && saved.title && saved.severity && saved.status && saved.version && d.closed.trim() && !invalid.length);
    if (data.tableId && invalid.length) state.error = '字段缺失或类型变化，请重新选择 '+invalid.join('、');
    const details = document.querySelector('[data-persist="mapping"]');
    if (details && !qaDraft.matched) details.open=true;
  } catch (e) {
    if (sourceDraft===qaDraft && sourceRoute===route() && sourceUrl===qaDraft.bugs.url) {
      qaDraft.matched=false;qaDraft.schema=null;
      Object.assign(qaDraft.bugs, {tableId:'',confirmScope:false});
      state.error=e.message;
    }
  }
  finally { if (sourceDraft===qaDraft && sourceRoute===route()) {state.busy = false; render();} }
}
function caseProgress(task) {
  const plans=state.runs.filter(run=>run.taskId===task.id);
  if(!plans.length) return '<p class="field-help">此处展示用例设计，尚未创建执行计划。</p>';
  return `<div class="plan-links">${plans.map(r=>`<a href="#run/${r.id}">${escape(r.environment)} · ${escape(r.build)}　已执行 ${r.summary.executed} / ${r.summary.planned} →</a>`).join('')}</div>`;
}
function qaReport(task) {
  const r = { ...task.report, limitations: task.report.limitations.map(l=>l.replace('用例为 AI 草稿，未执行测试；','用例为 AI 草稿，执行结果请查看对应计划。')).filter(l => !(task.execution||task.release) || !l.startsWith('没有测试执行数据，无法计算')) }, cases = task.kind === 'cases';
  return `<a class="back-link" href="#history">← 返回任务记录</a><div class="page-heading"><div><div class="eyebrow">${kindLabel(task.kind)}</div><h1>${escape(task.title)}</h1><p>${escape(r.conclusion)}</p></div><div class="report-buttons"><a class="button secondary" href="/api/tasks/${task.id}/export?format=markdown">导出 Markdown</a><a class="button secondary" href="/api/tasks/${task.id}/export?format=json">JSON</a>${task.publish.status !== 'published' ? `<button class="button primary" data-action="publish" ${(!task.publish.url&&task.designGate)||task.status!=='completed' || ['uncertain', 'creating'].includes(task.publish.status) ? 'disabled' : ''}>${task.publish.url ? '继续写入与核验' : cases ? '发布原生思维笔记' : '创建飞书云文档'}</button>` : ''}</div></div>${publishStatus(task)}${nextStep(task)}
  ${task.release?`<section class="panel qa-summary"><div class="desk-bar"><h2>执行汇总 · ${task.executions.length} 个计划</h2><button type="button" data-action="recompute" class="text-button">重新汇总 →</button></div>${rollup(task.release,escape)}${task.stale?'<p class="risk-note">执行或缺陷快照已变化，请重新汇总。</p>':''}</section>`:''}
  ${cases && !task.publish.url && !task.designGate ? `<details class="panel qa-summary" data-persist="publish-destination" ><summary>思维笔记发布位置</summary><label class="field-label" for="publish-mode">发布方式</label><select id="publish-mode"><option value="wiki" ${!task.options?.targetMindnoteUrl ? 'selected' : ''}>在知识库节点下新建</option><option value="existing" ${task.options?.targetMindnoteUrl ? 'selected' : ''}>写入已有原生思维笔记</option></select><div id="publish-wiki-fields" ${task.options?.targetMindnoteUrl ? 'hidden' : ''}><label class="field-label" for="publish-parent">知识库父节点链接</label><input id="publish-parent" type="url" value="${escape(task.options?.parentUrl || '')}" style="width:100%"></div><div id="publish-existing-fields" ${!task.options?.targetMindnoteUrl ? 'hidden' : ''}><label class="field-label" for="publish-target">原生思维笔记链接</label><input id="publish-target" type="url" value="${escape(task.options?.targetMindnoteUrl || '')}" style="width:100%"></div><p class="field-help">已有笔记会新增独立用例分支，保留原有内容；新建笔记需要知识库父节点的创建子节点权限。</p></details>` : ''}
  ${task.design?'':`<section class="panel qa-summary"><h2>${cases ? `${r.cases.length} 条测试用例 · ${r.cases.filter(c => c.needsConfirmation).length} 条需澄清` : `版本 ${escape(task.source.version)} · ${r.stats.total} 条缺陷`}</h2><p>${escape(r.summary)}</p>${cases ? '' : `<p>已关闭 ${r.stats.closed} · 其他状态 ${r.stats.unclosed} · 关闭定义：${r.stats.closedStatuses.map(escape).join('、')}</p><p class="field-help">读取时间：${date(task.source.fetchedAt)} · 可见记录扫描 ${task.source.scanned} 条 · 版本字段 ${escape(task.source.mapping.version)}</p>`}<details><summary>数据范围与局限</summary>${r.limitations.map(l => `<p>${escape(l)}</p>`).join('')}</details></section>`}
  ${cases ? `${designPanel(task,escape)}${task.design?.waiting?'':desk.suite(task)}<details class="panel qa-summary"><summary>执行计划与文档快照 · ${escape(coverageText(task.source))}</summary>${caseProgress(task)}${visualResources(task)}</details>` : `<div class="qa-field-grid">${[['byStatus', '状态分布'], ['bySeverity', '严重程度'], ['byModule', '模块分布']].map(([key, label]) => `<section class="panel qa-summary"><h2>${label}</h2>${Object.entries(r.stats[key]).map(([k, v]) => `<p>${escape(k)} <strong>${v}</strong></p>`).join('')}</section>`).join('')}</div><section class="panel qa-summary"><h2>${task.options?.statsOnly?'缺陷明细':'AI 风险分析 · 待人工确认'}</h2>${task.options?.statsOnly?'':r.risks.map(risk => `<article class="qa-case"><h3>${escape(risk.title)}</h3><p>${escape(risk.analysis)}</p><p>建议：${escape(risk.recommendation)}</p><p class="field-help">缺陷依据：${risk.recordIds.map(escape).join('、')}</p></article>`).join('') || '<p>模型未提出额外风险，不代表版本可发布。</p>'}<details><summary>缺陷快照明细</summary>${task.source.records.map(b => `<p>${escape(b.id)} · ${escape(b.title)} · ${escape(b.status)} · ${escape(b.severity)}</p>`).join('')}</details></section>`}`;
}

function recent(kind) {
  const items = state.tasks.filter(t=>t.kind===kind);
  return items.length ? `<section class="panel recent-panel"><div class="panel-heading"><h2>最近记录</h2><a href="#history" class="text-button">全部记录 ${icon('arrow',16)}</a></div>${taskTable(items.slice(0,4))}</section>` : '';
}
function home() {
  return `<div class="page-heading"><h1>需求评审</h1></div>
  <section class="panel qa-form-panel"><form id="review-form"><div class="qa-form-body"><div>${formSource()}</div>
  ${!state.config.model.configured || !state.config.feishu.configured ? `<div class="inline-notice">${icon('info', 17)}<span>${!state.config.model.configured ? '请先配置 AI 模型。' : ''}${!state.config.feishu.configured ? '请先完成飞书授权。' : ''}<a href="#settings">前往连接设置</a></span></div>` : ''}
  <div class="review-options">
    ${memoryHint()}${designOptions(state.draft,true)}<label class="checkbox-label"><input type="checkbox" name="includeVisuals" ${state.draft.includeVisuals !== false ? 'checked' : ''}>分析图片、原型图与画板流程图</label>
    ${state.config.model.configured && !state.config.model.vision ? '<p class="field-help">当前模型未启用视觉输入。<a href="#settings">查看连接设置</a></p>' : ''}
    <label class="checkbox-label"><input type="checkbox" name="autoPublish" ${state.draft.autoPublish ? 'checked' : ''} ${!state.config.feishu.configured ? 'disabled' : ''}>${state.draft.enhanced?'澄清和审核后':'评审完成后'}创建独立飞书报告</label>
  </div>
  </div>${state.error ? `<div class="error-box" role="alert">${icon('alert', 18)} ${escape(state.error)}</div>` : ''}
  <div class="form-bottom"><a class="text-button" href="#standards">评审标准</a><button type="submit" class="button primary" ${state.busy || !state.config.model.configured || !state.config.feishu.configured || state.config.feishu.oauth.pending ? 'disabled' : ''}>${state.busy ? '正在创建…' : '开始评审'} ${icon('arrow',17)}</button></div></form></section>${recent('review')}`;
}

function taskTable(tasks) {
  if (!tasks.length) return `<div class="empty-state">${icon('file', 32)}<div><strong>${state.historyQuery ? '没有找到匹配的评审' : '第一份评审，从这里开始'}</strong><p>${state.historyQuery ? '试试其他关键词，或清空搜索条件。' : '完成评审后，报告会保存在这里，随时回看与导出。'}</p></div>${!state.historyQuery ? '<a class="text-button" href="#home">开始新评审 →</a>' : ''}</div>`;
  return `<div class="table-scroll"><table><thead><tr><th>任务名称</th><th>任务类型</th><th>生成结果</th><th>状态</th><th>创建时间</th><th><span class="sr-only">查看</span></th></tr></thead><tbody>${tasks.map(t => `<tr><td><a href="#review/${t.id}" class="task-title"><span class="doc-icon">${icon('file', 18)}</span>${escape(t.title)}</a></td><td><span class="tag ${t.mode === 'demo' ? 'demo' : ''}">${t.mode === 'demo' ? '演示模式' : kindLabel(t.kind)}</span></td><td>${t.kind === 'cases' ? `${t.caseCount} 条用例` : t.kind === 'bugs' ? `${t.bugCount} 条缺陷` : t.counts ? `<span class="mini-priority p0">${t.counts.P0}</span><span class="mini-priority p1">${t.counts.P1}</span><span class="mini-priority p2">${t.counts.P2}</span>` : '<span class="muted">—</span>'}</td><td><span class="status ${t.status}"><i></i>${statusNames[t.status]}</span></td><td class="date-cell">${date(t.createdAt)}</td><td><a href="#review/${t.id}" class="icon-link" aria-label="查看${escape(t.title)}">${icon('chevron', 17)}</a></td></tr>`).join('')}</tbody></table></div>`;
}

function historyPage() {
  const tasks = state.tasks.filter(t => `${t.title} ${t.id}`.toLowerCase().includes(state.historyQuery.toLowerCase()));
  return `<div class="page-heading"><h1>任务记录</h1><a class="button primary" href="#home">${icon('plus', 17)} 新建评审</a></div><section class="panel"><div class="panel-heading"><h2>全部任务 <span class="count-tag">${state.tasks.length}</span></h2><div class="input-icon search-input">${icon('search', 17)}<input id="history-search" aria-label="搜索任务名称或 ID" placeholder="搜索任务名称或 ID" value="${escape(state.historyQuery)}"></div></div><div id="history-table">${taskTable(tasks)}</div></section>`;
}

function progress(task) {
  const steps = [['reading', task.kind === 'bugs' ? '读取 BugList' : '读取需求', '获取数据与覆盖范围'], ['reviewing', task.kind === 'cases' ? '生成用例' : task.kind === 'bugs' ? '分析缺陷' : '多维评审', task.mode === 'demo' ? '本地规则检查' : 'AI 分析来源内容'], ['validating', '校验证据', '来源引用与数据核验'], ['completed', '生成结果', '可预览、导出或发布到飞书']];
  const index = ['queued', 'reading', 'reviewing', 'validating', 'publishing', 'completed'].indexOf(task.status);
  return `<div class="page-heading"><div><div class="eyebrow">REVIEW IN PROGRESS</div><h1>${escape(task.title)}</h1><p>${escape(task.stage)}</p></div><a href="#home" class="text-button">返回工作台</a></div><section class="panel progress-panel"><div class="progress-symbol ${task.status === 'failed' ? 'failed' : ''}">${icon(task.status === 'failed' ? 'alert' : 'spark', 32)}</div><h2>${task.status === 'failed' ? '这次任务未能完成' : task.kind === 'bugs' ? '正在分析版本缺陷' : '正在认真阅读你的需求'}</h2><p>${task.status === 'failed' ? escape(task.error) : '你可以离开此页面，任务会继续在后台运行。'}</p><div class="progress-steps">${steps.map(([s, title, subtitle], i) => `<div class="progress-step ${index > i + 1 ? 'done' : ''}"><span>${index > i + 1 ? icon('check', 18) : i + 1}</span><strong>${title}</strong><small>${subtitle}</small></div>`).join('')}</div>${task.status === 'failed' ? '<button class="button primary" data-action="retry-task">重新发起任务</button>' : ''}<details class="task-log"><summary>任务执行记录</summary>${task.events.map(e => `<p><time>${date(e.time)}</time>${escape(e.text)}</p>`).join('')}</details></section>`;
}

function coverageText(source) {
  const v = source.visualCoverage;
  return v ? `正文 ${source.characterCount.toLocaleString()} 字符 · 图像 ${v.analyzed}/${v.total} 个已识别 · ${v.partial} 个部分可辨认 · ${v.omitted} 个未纳入` : '仅评审提取的文本；图片与附件未展开。';
}
function visualResources(task) {
  if (!task.source.visuals?.length) return '';
  const names = { analyzed: '已识别 · 待人工复核', partial: '部分可辨认', unreadable: '无法辨认', failed: '读取/识别失败', skipped: '未读取' };
  return `<section class="panel visual-resources"><h2>原型图与流程图</h2><p>${escape(coverageText(task.source))}</p><p class="field-help">图像识别不是逐字证据校验；点击资源查看快照、识别位置与不确定信息。</p><div class="visual-grid">${task.source.visuals.map(a => `<details class="visual-card"><summary><strong>${a.id} · ${a.kind === 'whiteboard' ? '画板/流程图' : '图片/原型图'}</strong><span>${names[a.status] || '处理中'}${a.cacheHit ? ' · 复用分析缓存' : ''}</span><small>${escape(a.references.map(r => `${r.section} · 第 ${r.line} 行`).join('；'))}</small></summary>${a.preview ? `<p class="field-help">${a.rendition === 'original' ? '原图' : a.kind === 'whiteboard' ? '画板预览' : '图片预览版本'} · ${a.width} × ${a.height}</p>` : ''}${a.preview ? `<a href="/api/tasks/${task.id}/visuals/${a.id}.png" target="_blank" rel="noopener noreferrer"><img loading="lazy" src="/api/tasks/${task.id}/visuals/${a.id}.png" alt="${a.id} ${a.kind === 'whiteboard' ? '画板' : '图片'}快照"><span>打开完整图片</span></a>` : ''}<p>${escape(a.summary || a.error)}</p>${a.observations.map(o => `<p><strong>${escape(o.location)}</strong>：${escape(o.text)}</p>`).join('')}${a.uncertainties.length ? `<p class="visual-warning">识别限制：${a.uncertainties.map(escape).join('；')}</p>` : ''}</details>`).join('')}</div></section>`;
}
function sourcePane(task) {
  return `<aside class="panel source-panel"><div class="source-panel-title"><div>${icon('file', 18)} <strong>原始需求</strong></div>${task.source.url ? `<a class="icon-link" href="${escape(task.source.url)}" target="_blank" rel="noopener noreferrer" aria-label="打开原始飞书文档">${icon('external', 16)}</a>` : '<span class="tag">文本快照</span>'}</div><div class="source-meta"><strong>${escape(task.source.title)}</strong><span>${task.source.characterCount.toLocaleString()} 字符 · 指纹 ${task.source.fingerprint.slice(0, 8)}</span></div><div class="source-text" id="source-text">${task.source.blocks.map(b => /^#+\s/.test(b.text) ? `<h3 id="source-${b.id}" class="${state.evidence === b.id ? 'highlighted' : ''}">${escape(b.text.replace(/^#+\s*/, ''))}</h3>` : `<p id="source-${b.id}" class="${state.evidence === b.id ? 'highlighted' : ''}"><span class="line-number">${b.line}</span>${escape(b.text)}</p>`).join('')}</div><div class="source-footnote">${icon('info', 14)} ${escape(coverageText(task.source))}</div></aside>`;
}

function issueCards(task) {
  const issues = task.report.issues.filter(i => (!state.pendingOnly||i.status==='pending') && (state.priority === 'all' || i.priority === state.priority) && (state.category === 'all' || i.category === state.category) && `${i.title} ${i.description} ${i.suggestion}`.toLowerCase().includes(state.query.toLowerCase()));
  if (!issues.length) return '<div class="panel no-issues">当前筛选下没有评审意见。<br><small>未发现问题不代表需求已通过人工评审。</small></div>';
  return issues.map((issue, index) => `<details data-issue="${issue.id}" class="issue-card ${issue.status === 'dismissed' ? 'dismissed' : ''}" ${index < 2 ? 'open' : ''}><summary><div class="issue-heading"><span class="priority ${issue.priority.toLowerCase()}">${issue.priority}</span><span class="issue-name">${escape(issue.title)}<small>${issue.id}<span>·</span>${issue.dimension}<span>·</span>${categoryNames[issue.category]}</small></span><span class="issue-chevron">${icon('chevron', 17)}</span></div></summary><div class="issue-content"><div class="evidence-label"><span class="evidence-tag ${issue.evidenceType}">${icon(issue.evidenceVerified ? 'check' : 'info', 13)}${({ fact: '原文事实', inference: '推断建议', question: '待澄清' })[issue.evidenceType]}</span><span>${issue.visualLocated ? '视觉引用已定位 · 需人工复核' : issue.evidenceVerified ? '正文引用已校验' : '暂无可核验引用'}</span></div><p class="issue-description">${escape(issue.description)}</p>${issue.quote ? `<button class="evidence-quote" data-evidence="${escape(issue.sourceBlockId)}"><span>“${escape(issue.quote)}”</span><small>${icon('link', 12)} ${escape(issue.location)} ${icon('arrow', 13)}</small></button>` : '<div class="no-evidence">该判断缺少可核验引用，已降级为待澄清问题。</div>'}<div class="issue-impact"><strong>潜在影响</strong><p>${escape(issue.impact)}</p></div><div class="issue-suggestion"><span>${icon('spark', 17)}</span><div><strong>修改建议</strong><p>${escape(issue.suggestion)}</p></div></div>${desk.controls(task,issue)}</div></details>`).join('');
}

function publishStatus(task) {
  if (task.mode === 'demo') return '';
  if (task.publish.status === 'published') return `<div class="publish-banner">${icon('check', 18)} ${task.kind === 'cases' ? '用例已发布到原生飞书思维笔记' : '飞书报告已创建'}并回读核验 ${task.publish.outOfDate ? '· 本地内容已更新，云端仍为旧快照；可在页面下方发布独立修订版' : ''}<a href="${escape(task.publish.url)}" target="_blank" rel="noopener noreferrer">打开报告 ${icon('external', 14)}</a></div>`;
  if (task.publish.error) return `<div class="error-box">${icon('alert', 18)}<span>${escape(task.publish.error)}</span>${task.publish.url ? `<a href="${escape(task.publish.url)}" target="_blank" rel="noopener noreferrer">打开已有报告</a>` : ''}</div>`;
  if (task.status === 'publishing') return `<div class="inline-notice">${icon('clock', 18)} ${escape(task.stage)}</div>`;
  return '';
}

function nextStep(t) {
  if (!t.report || t.status!=='completed'||t.checks?.open||t.design?.waiting||t.kind==='cases'&&t.design&&!t.design.confirmed) return '';
  const s=t.qualitySummary;
  let label,action;
  if (t.kind==='review' && t.sourceType==='feishu') {
    label=`已采纳 ${s.adoptedItems} 条意见 · ${s.pendingItems} 条待审核`;
    action=`<a class="button primary" href="#cases/from/${t.id}">生成测试用例 ${icon('arrow',15)}</a>`;
  } else if (t.kind==='cases') {
    label=`${t.options?.reviewId?`<a class="text-button" href="#review/${t.options.reviewId}">来源评审 · 修订 ${t.options.reviewRevision}</a> · `:''}已采纳 ${s.adoptedItems} / ${t.report.cases.length} 条用例`;
    action=s.adoptedItems&&(!t.design||t.report.cases.some(c=>['accepted','modified'].includes(t.quality.feedback[c.id]?.status)&&!t.checks.blocked.includes(c.id)))?`<a class="button primary" href="#runs/from/${t.id}">创建执行计划 ${icon('arrow',15)}</a>`:'';
  } else if (t.execution) {
    const r=t.executionSummary;
    label=`执行快照 · ${escape(t.execution.environment)} / ${escape(t.execution.build)} · ${r.passed} 通过 · ${r.failed} 失败 · ${r.blocked} 阻塞 · ${r.not_run} 未执行 · ${r.skipped} 跳过`;
    action=`<a class="text-button" href="#run/${t.execution.id}">查看执行计划 →</a>`;
  } else return '';
  const next=t.kind==='review'?state.tasks.find(x=>!x.derivedFrom&&x.options?.reviewId===t.id):t.kind==='cases'?state.runs.find(x=>x.taskId===t.id):null;
  if(next){
    const old=(t.kind==='review'?next.options.reviewRevision:next.qualityRevision)!==s.revision;
    const previous=`<a class="${old?'text-button':'button primary'}" href="#${t.kind==='review'?'review':'run'}/${next.id}">${t.kind==='review'?'查看测试用例':'继续执行'} →</a>`;
    if(old)label+=' · 后续记录基于旧修订';
    action=previous+(old?action:'');
  }
  else if(s.pendingItems&&((t.kind==='review'&&state.scope?.project.defaults.autoCases)||(t.kind==='cases'&&state.scope?.project.defaults.autoPlan)))label+=t.kind==='review'?' · 审完将调用模型生成用例':' · 审完自动建计划';
  return `<div class="flow-next"><span>${label}</span><div>${t.kind!=='bugs'?'<button class="text-button" data-action="focus-quality">人工审核</button>':''}${action}</div></div>`;
}
function reportPage(task) {
  if (!task.report||task.design&&task.status==='reviewing') return progress(task);
  if (['cases', 'bugs'].includes(task.kind)) return qaReport(task);
  const r = task.report;
  return `<a href="#history" class="back-link">${icon('back', 15)} 返回评审记录</a><div class="page-heading report-heading"><div><div class="report-eyebrow"><span class="tag ${task.mode === 'demo' ? 'demo' : ''}">${task.mode === 'demo' ? '演示报告' : 'AI 评审'}</span><span>${date(task.createdAt)}</span><span>·</span><span>${task.id.slice(0, 8)}</span></div><h1>${escape(task.title)}</h1><p>需求评审报告 <span class="report-subtle">/ 基于原文证据的初审意见</span></p></div><div class="report-buttons"><a class="button secondary" href="/api/tasks/${task.id}/export?format=markdown">${icon('download', 16)} 导出 Markdown</a><a class="button icon-button" href="/api/tasks/${task.id}/export?format=json" title="导出 JSON" aria-label="导出 JSON">{ }</a>${task.mode === 'live' && task.publish.status !== 'published' ? `<button class="button primary" data-action="publish" ${(!task.publish.url&&task.designGate)||!state.config.feishu.configured || task.status === 'publishing' || task.publish.status === 'uncertain' ? 'disabled' : ''}>${icon('external', 16)} ${task.publish.url ? '重新核验' : '生成飞书报告'}</button>` : ''}</div></div>
  ${task.mode === 'demo' ? `<div class="demo-banner">${icon('info', 18)}<span>这是<strong>本地规则生成的演示报告</strong>，用于体验流程；未调用真实模型，也未创建飞书文档。</span><a href="#settings">配置真实评审 ${icon('arrow', 14)}</a></div>` : ''}${publishStatus(task)}${nextStep(task)}${designPanel(task,escape)}
  <section class="report-summary"><div class="conclusion"><span class="summary-eyebrow">总体结论</span><h2>${r.conclusion}</h2><p>${escape(r.summary)}</p><div class="validation-line">${icon('shield', 15)} ${r.validation.verified} 条正文引用已核验 <span>·</span> ${r.validation.visual || 0} 条视觉引用待复核 <span>·</span> ${r.validation.downgraded} 条降级为待澄清 <span>·</span> 意见需人工确认</div></div><div class="report-counts">${[['P0', '关键问题'], ['P1', '重要问题'], ['P2', '优化与澄清']].map(([p, label]) => `<button class="report-count ${p.toLowerCase()} ${state.priority === p ? 'chosen' : ''}" data-priority="${p}"><span>${p} ${label}</span><strong>${r.counts[p]}</strong><small>条评审意见</small></button>`).join('')}</div></section>
  ${task.source.unsupported.length ? `<div class="inline-notice">${icon('info', 16)} ${task.source.unsupported.map(escape).join('；')}。请按下方资源清单确认实际覆盖范围。</div>` : ''}
  ${visualResources(task)}
  <div class="results-grid"><section class="issue-list"><div class="issues-heading"><h2>评审意见 <span class="count-tag">${r.issues.length}</span></h2><div class="input-icon issue-search">${icon('search', 16)}<input id="issue-search" aria-label="搜索评审意见" placeholder="搜索问题…" value="${escape(state.query)}"></div></div><div class="v-actions v-review-tools"><label class="checkbox-label"><input type="checkbox" id="pending-only" ${state.pendingOnly?'checked':''}>只看待审核</label>${desk.undo(task)}</div><div class="filter-bar"><div class="priority-tabs" aria-label="优先级筛选">${['all', 'P0', 'P1', 'P2'].map(p => `<button class="${state.priority === p ? 'selected' : ''}" data-priority="${p}">${p === 'all' ? '全部意见' : p}</button>`).join('')}</div><select id="category-filter" aria-label="问题类型筛选"><option value="all">所有类型</option>${Object.entries(categoryNames).map(([value, name]) => `<option value="${value}" ${state.category === value ? 'selected' : ''}>${name}</option>`).join('')}</select></div><div id="issue-cards">${issueCards(task)}</div><div class="report-end">${icon('shield', 16)} AI 和规则帮助发现问题，业务决策由团队确认。</div></section>${sourcePane(task)}</div>`;
}

function standards() {
  const descriptions = ['目标、用户、范围、流程和验收条件是否齐全。', '方案是否服务于业务目标，成本与收益是否相称。', '不同章节的规则、状态、时间及字段是否矛盾。', '失败、空数据、超时、重复、并发与权限边界是否明确。', '识别实现功能通常需要的配套能力，并标注为待确认建议。', '识别系统依赖、安全、跨系统状态和数据一致性风险。', '指标是否量化、流程是否可测试、结果是否可验收。', '性能、容量、可用性、可观测性与可访问性要求。'];
  return `<div class="page-heading"><h1>评审标准</h1><span class="tag">规则 v1.0</span></div><div class="standards-grid">${state.config.dimensions.map((d, i) => `<section class="panel standard-card"><h2>${d}</h2><p>${descriptions[i]}</p></section>`).join('')}</div><section class="panel principle-panel"><h2>${icon('shield', 22)} 三条评审原则</h2><div class="principles"><div><strong>没有证据，先澄清</strong><p>引用须在原文中找到；证据不足的判断自动降级为待澄清。</p></div><div><strong>事实、推断分别标注</strong><p>设计建议不等于已确认需求，模型自评置信度不等于准确率。</p></div><div><strong>覆盖范围明确可见</strong><p>保留原文指纹；未处理的图片、附件和嵌入资源单独提示。</p></div></div></section><section class="panel severity-panel"><h2>如何理解优先级</h2><div><span class="priority p0">P0</span><p><strong>关键问题</strong>可能影响资金、安全或核心业务流程，建议优先确认。</p></div><div><span class="priority p1">P1</span><p><strong>重要问题</strong>影响实现正确性或完整性，建议在开发前澄清。</p></div><div><span class="priority p2">P2</span><p><strong>优化与澄清</strong>改善可测试性、体验或描述质量，也包括证据不足的问题。</p></div></section>`;
}

function modelEditor(model, providers, provider) {
  const options = (values, selected) => values.map(([value, label]) => `<option value="${escape(value)}" ${value === selected ? 'selected' : ''}>${escape(label)}</option>`).join('');
  return `<details class="auth-setup" ${model.configured ? '' : 'open'}><summary>${model.configured ? '修改模型配置' : '配置模型'}</summary>
    <form id="model-form"><fieldset class="model-fields">
      <label>服务商<select name="provider">${options(Object.entries(providers).map(([id,p]) => [id,p.label]), provider)}</select></label>
      <label>API Key<input type="password" name="key" autocomplete="new-password" spellcheck="false"
        ${model.hasKey ? 'placeholder="已配置，留空沿用当前密钥"' : 'required'}></label>
      <label>模型名称<input name="model" required maxlength="256" value="${escape(model.name)}" spellcheck="false"></label>
      <details class="model-advanced" ${provider === 'custom' ? 'open' : ''}><summary>接口与图片分析</summary>
        <label>服务根地址<input name="baseUrl" type="url" value="${escape(model.baseUrl)}" required></label>
        <label>接口类型<select name="mode">${options([['chat','Chat Completions'],['responses','Responses']],model.mode)}</select></label>
        <label>输出格式<select name="outputFormat">${options(['json_schema','json_object','text'].map(v=>[v,v]),model.outputFormat)}</select></label>
        <label class="model-vision"><input name="vision" type="checkbox" ${model.vision ? 'checked' : ''}>启用图片分析</label>
      </details>
      <p class="field-help">检测会发送一条简短的文本请求，按服务商规则计费。</p>
      <div class="auth-actions"><button type="submit" value="check" class="button secondary">检测连接</button>
        <button type="submit" value="save" class="button primary" disabled>保存并生效</button></div>
    </fieldset><p class="model-result" role="status" aria-live="polite"></p></form></details>`;
}

async function configureModel(event) {
  event.preventDefault();
  const form = event.target, controls = form.elements;
  const payload = Object.fromEntries(new FormData(form));
  payload.vision = controls.vision.checked;
  const save = event.submitter?.value === 'save';
  const output = form.querySelector('.model-result'), saveButton = form.querySelector('[value="save"]');
  if (!save) { delete form.dataset.proof; saveButton.disabled = true; }
  form.querySelector('fieldset').disabled = true;
  output.classList.remove('auth-error');
  output.textContent = save ? '正在保存…' : '正在检测模型连接…';
  try {
    if (save) {
      const receipt = JSON.parse(form.dataset.proof || '{}');
      state.config.model = await api('/model/save', {method:'POST', body:JSON.stringify({...payload, ...receipt})});
      if (form.isConnected) render();
      toast('模型配置已保存，新任务将使用此模型。');
    } else {
      const result = await api('/model/check', {method:'POST', body:JSON.stringify(payload)});
      form.dataset.proof = JSON.stringify(result);
      saveButton.disabled = false;
      output.textContent = '检测成功，可以保存。';
    }
  } catch (error) {
    delete form.dataset.proof; saveButton.disabled = true;
    output.classList.add('auth-error'); output.textContent = error.message;
  } finally { form.querySelector('fieldset').disabled = false; }
}
function feishuConnection() {
  const f = state.config.feishu, a = f.oauth;
  const missing = a.authorized ? [...new Set([...a.missingScopes, ...a.missingVisualScopes, ...a.missingQaScopes])] : [];
  let status = '待授权';
  if (!a.configured) status = '待配置';
  else if (a.pending) status = '等待授权';
  else if (missing.length) status = '待补充权限';
  else if (a.needsReauth) status = '需重新授权';
  else if (a.ready) status = '已授权';
  const healthy = status === '已授权';
  const problem = a.error || a.setupError;
  return `<section class="panel connection-card">
    <div class="connection-title"><span class="connection-icon feishu">${icon('link', 23)}</span><h2>飞书账号</h2><span class="tag ${healthy ? 'ready' : ''}">${status}</span></div>
    <dl class="connection-facts"><dt>当前账号</dt><dd>${escape(state.login?.user?.name || '飞书用户')}</dd>
    ${a.ready ? `<dt>授权续期</dt><dd>${a.autoRefresh ? '自动续期' : '到期后需重新扫码'}</dd>` : ''}</dl>
    ${problem ? `<p class="auth-error" role="alert">${escape(problem)}</p>` : ''}
    ${missing.length ? `<details class="connection-warning"><summary>有 ${missing.length} 项权限待补充</summary><p>在飞书后台开通并发布以下用户权限，再重新授权。</p><pre>${missing.map(escape).join('\n')}</pre></details>` : ''}
    <div class="auth-actions">
      ${a.pending ? '<span role="status">请在飞书页面确认授权</span><button class="button secondary" data-action="cancel-feishu">取消本次授权</button>' : `
      ${f.configured ? '<button class="button secondary" data-action="check-feishu">检测飞书连接</button>' : ''}
      ${a.configured ? `<button class="button ${healthy ? 'secondary' : 'primary'}" data-action="login-feishu">${a.authorized ? '重新授权' : '去授权'}</button>` : ''}`}
    </div>
    ${a.authorized?`<details class="auth-setup"><summary>飞书状态写回 · ${a.canUpdateRecords?'已授权':'可选'}</summary><p>需要用户身份权限 base:record:update 及目标表编辑权。</p>${a.canUpdateRecords?'':'<button class="text-button" data-action="authorize-update">补充更新记录权限 →</button>'}</details>`:''}
    ${a.authorized && a.canCreateRecords!==undefined?`<details class="auth-setup"><summary>新增飞书缺陷 · ${a.canCreateRecords?'已授权':'可选'}</summary>
      <p>在开发者后台发布用户身份权限 <code>base:record:create</code>，并确认当前账号可编辑目标表。搜索与同步只需读取权限。</p>
      ${!a.canCreateRecords && !a.pending?'<button class="text-button" data-action="authorize-defects">补充新增记录权限 →</button>':''}</details>`:''}
    <p id="connection-result"  role="status" aria-live="polite"></p>
    <details class="auth-setup" ${!a.configured ? 'open' : ''}><summary>应用配置与权限</summary>
      <p>在<a href="https://open.feishu.cn/app" target="_blank" rel="noopener noreferrer">飞书开发者后台</a>登记回调地址，并将以下配置填入本地 .env 后重启服务。</p>
      <pre>FEISHU_APP_ID=你的应用AppID
FEISHU_APP_SECRET=你的应用AppSecret
FEISHU_REDIRECT_URI=${escape(a.redirectUri || 'http://127.0.0.1:3210/api/auth/feishu/callback')}</pre>
      <p>使用与回调一致的域名和端口打开工作台。将账号加入应用可用范围，发布用户身份权限。</p>
      <details><summary>查看申请的权限</summary><pre>${a.requestedScopes.map(escape).join('\n')}</pre></details>
      ${a.expiresAt ? `<p>当前访问凭据有效至 ${date(a.expiresAt)}。</p>` : ''}
    </details></section>`;
}

function settings() {
  const { model, providers } = state.config;
  const provider = Object.hasOwn(providers, model.provider) ? model.provider : 'custom';
  return `<div class="page-heading"><h1>连接设置</h1><button class="button secondary" data-action="refresh-config">刷新状态</button></div>
    <div class="connection-grid"><section class="panel connection-card">
      <div class="connection-title"><span class="connection-icon model">${icon('spark', 23)}</span><h2>AI 模型</h2><span class="tag ${model.configured ? 'ready' : ''}">${model.configured ? '已配置' : '待配置'}</span></div>
      <dl class="connection-facts"><dt>服务商</dt><dd>${escape(model.label)}</dd><dt>当前模型</dt><dd>${escape(model.name || '未填写')}</dd><dt>图片分析</dt><dd>${model.vision ? '已启用' : '未启用'}</dd></dl>
      ${model.error ? `<p class="auth-error" role="alert">${escape(model.error)}</p>` : ''}
      ${modelEditor(model, providers, provider)}</section>${feishuConnection()}</div>`;
}

const learning=createLearning({state,api,escape,toast,render,date,link});
const workspace = createWorkspace({ api, state, escape, render, navigate, toast });

const desk=createDesk({state,e:escape,api,toast,render,follow:workspace.follow});
bindDesign({state,api,desk,workspace,schedulePoll,toast});
connectCenter({state,e:escape,api,again:t=>{retryTask={...t,kind:'review'};navigate(link('home'));}});
const projects = createProjects({ state,api, escape, navigate, render, toast, onUpdate:project=>Object.assign(state.projects.find(p=>p.id===project.id),project) });

function initializeDrafts(scope, page, from) {
  qaDraft = newDrafts();
  state.draft = { url: '', includeVisuals: true, autoPublish: false };
  const d = scope?.project.defaults;
  if (d) {
    Object.assign(qaDraft.bugs, {url:d.bugUrl, version:scope.version.name, closed:d.closedStatuses.join('，')});
    Object.assign(qaDraft.cases, {incremental:state.learning?.reuse===true,parentUrl:d.parentUrl, targetMindnoteUrl:d.targetMindnoteUrl, destinationMode:d.targetMindnoteUrl?'existing':'wiki'});
  }
  const retry = retryTask;
  retryTask = null;
  if (retry && (retry.versionId || '') === (scope?.version.id || '')) {
    if (page === 'home') state.draft = {url:retry.source?.url || retry.sourceUrl || retry.options?.url || '',includeVisuals:retry.options?.includeVisuals!==false,autoPublish:false};
    else if (page === 'cases' || page === 'bugs') {
      Object.assign(qaDraft[page],retry.options,{autoPublish:false});
      qaDraft.cases.destinationMode = retry.options.targetMindnoteUrl ? 'existing':'wiki';
      if (page==='bugs') {
        qaDraft.bugs.closed=retry.options.closedStatuses.join('，');
        if (retry.status==='completed') qaDraft.bugs.statsOnly=true;
      }
      else {
        qaDraft.cases.parentUrl=retry.options.parentUrl || '';
        qaDraft.cases.targetMindnoteUrl=retry.options.targetMindnoteUrl || '';
      }
    }
  }
  const source=from?.options||retry?.options;
  Object.assign(page==='cases'?qaDraft.cases:state.draft,{
    enhanced:source?.designMode?source.designMode==='enhanced':!!d?.enhanced,
    aiReview:source?.aiReview??!!d?.aiReview,autoGap:source?.autoGap??!!d?.autoGap
  });
  state.fromId = from?.id;
  if (page === 'cases') {
    const review = from || state.tasks.find(t=>t.id===qaDraft.cases.reviewId);
    if (review) Object.assign(qaDraft.cases,{reviewId:review.id, reviewRevision:review.qualitySummary.revision,url:review.sourceUrl});
  }
  if (page === 'bugs') {
    const run = from || state.runs.find(r=>r.id===qaDraft.bugs.runId) || (scope && state.runs.length === 1 ? state.runs[0] : null);
    if(scope){
      const previous=state.tasks.find(t=>t.kind==='bugs'&&!t.derivedFrom&&t.status==='completed');
      const refs=retry?.options?.plans||previous?.plans;
      qaDraft.bugs.selected=from?[from.id]:refs?state.runs.filter(r=>refs.some(x=>x.id===r.id)).map(r=>r.id):previous?(previous.runId?[previous.runId]:[]):state.runs.map(r=>r.id);
      delete qaDraft.bugs.plans;
      delete qaDraft.bugs.runId;
      delete qaDraft.bugs.runRevision;
    }else if (run) Object.assign(qaDraft.bugs,{runId:run.id, version:run.version,runRevision:run.revision});
    qaDraft.bugs.actor = (state.login.user?.name || '飞书用户').slice(0,100);
    qaDraft.bugs.confirmScope = false;
  }
}

function render() {
  if(state.selected?.design&&['publishing','reviewing'].includes(state.selected.status))schedulePoll();
  if (!state.login?.authenticated) { if (state.login) $('#app').innerHTML = loginPage(); return; }
  if (!state.config) return;
  const path = route();
  if (path !== state.loadedPath) return;
  const page = scopedForm.test(path) || fromPath.test(path) ? path.split('/')[0] : path;
  let content;
  if (page === 'overview') content = overview(state, {escape,icon,link,date});
  else if (page.startsWith('review/')) content = state.selected ? controls(state.selected,escape)+reportPage(state.selected) + workspace.taskPanel(state.selected) : '<div class="boot">正在读取报告…</div>';
  else if (page === 'cases' || page === 'bugs') content = qaForm(page);
  else if (page==='learning') content=learning.page();
  else if (projectPath.test(page)) content = projects.page(page);
  else content = workspace.page(page) || ({ home, history: historyPage, standards, settings })[page]?.() || home();
  if(state.selected||page.startsWith('run/'))content=trail(state,state.selected,state.runs.find(r=>page==='run/'+r.id))+content;
  if(['settings','standards','costs'].includes(page))content=`<div class="setting-tabs">${[['settings','连接设置'],['standards','评审标准'],['costs','成本台账']].map(([id,title])=>`<a class="${page===id?'current':''}" href="#${link(id)}">${title}</a>`).join('')}</div>`+content;
  const open = render.lastRoute === path ? new Map([...document.querySelectorAll('details[data-persist]')].map(el => [el.dataset.persist, el.open])) : new Map();
  if (state.scope) content = content.replace(/href="#(home|cases|bugs|runs|costs|history|learning|overview)"/g, (_,id)=>`href="#${link(id)}"`);
  const navScroll = document.querySelector('.sidebar nav')?.scrollLeft || 0;
  $('#app').innerHTML = shell(content);
  const nav = document.querySelector('.sidebar nav');
  nav.scrollLeft = navScroll;
  const active = nav.querySelector('.active');
  if (active && nav.scrollWidth>nav.clientWidth) {
    const offset=active.getBoundingClientRect().left-nav.getBoundingClientRect().left;
    if (offset<0 || offset+active.offsetWidth>nav.clientWidth) nav.scrollLeft+=offset-12;
  }
  document.querySelectorAll('details[data-persist]').forEach(el => { if (open.has(el.dataset.persist)) el.open = open.get(el.dataset.persist); });
  render.lastRoute = path;
  if(page.startsWith('run/'))workspace.restore();
  if(state.selected?.kind==='cases')desk.restore();
  if(page==='bugs')void previewRelease();
}

const chosenPlans=()=>state.runs.filter(r=>qaDraft.bugs.selected.includes(r.id)).map(({id,revision})=>({id,revision}));
async function previewRelease(){
  const panel=$('#release-preview'),ctx=state.scope;
  if(!panel||!ctx)return;
  try{
    const summary=await api('/release/preview',{method:'POST',body:JSON.stringify({projectId:ctx.project.id,versionId:ctx.version.id,plans:chosenPlans()})});
    if(!panel.isConnected)return;
    if(!qaDraft.matched||qaDraft.bugs.closed!==ctx.project.defaults.closedStatuses.join('，')){
      summary.closureRate=null;
      summary.alerts=summary.alerts.filter(a=>!a.includes('缺陷'));
      summary.fetchedAt=null;
      summary.alerts.push('生成时按当前映射重新统计缺陷');
    }
    panel.innerHTML=rollup(summary,escape);
  }catch(error){panel.textContent=error.message;}
}
let routeGeneration = 0;
async function loadRoute() {
  const generation = ++routeGeneration;
  state.loadedPath = null;
  if (!state.config || !$('#main')) $('#app').innerHTML = '<div class="boot">正在读取工作台…</div>';
  else $('#main').inert=true;
  clearTimeout(state.poll); state.error = '';
  let path = route();
  const restoreScope = !location.hash || path==='welcome' || path==='login';
  state.busy = false;
  try {
    state.login = await api('/auth/session');
    if (generation !== routeGeneration) return;
    if (!state.login.authenticated) {
      state.config = null; state.tasks = []; state.selected = null; state.scope=null; state.projects=[];
      render(); return;
    }
    if(state.login.member){
      state.config=null;state.selected=null;state.scope=null;state.tasks=[];state.projects=[];state.agent=null;
      state.inbox=await api('/team');
      $('#app').innerHTML=memberPage(state.inbox,escape);
      return;
    }
    if (path === 'welcome' || path === 'login') {
      if (path === 'login' && state.login.error) toast(state.login.error);
      path = destination(sessionStorage.getItem('afterLogin'));
      sessionStorage.removeItem('afterLogin');
      window.history.replaceState(null, '', '#' + path);
    }
    path = destination(path);
    const [config, catalog, allTasks, allRuns] = await Promise.all([state.config || api('/config'),api('/projects?versions=1'),api('/tasks'),api('/runs')]);
    if (generation !== routeGeneration) return;
    state.config = config;
    state.projects = catalog;
    const remembered = findScope(...(localStorage.getItem('qa-scope') || '/').split('/'));
    if (restoreScope && path==='overview' && remembered) path=link('overview',remembered);
    const parts = path.split('/');
    if (parts[0]==='projects' && parts.length===3) path='overview/'+parts.slice(1).join('/');
    if (route()!==path) window.history.replaceState(null,'','#'+path);
    const match = scopedForm.exec(path), origin = fromPath.exec(path);
    const page = path.split('/')[0];
    let scope = null, from, selected, run;
    if (match) {
      scope = findScope(match[2],match[3]);
      if (!scope) throw new Error('该项目下没有此版本。');
    } else if (origin || page==='review' || page==='run') {
      if (origin) {
        from = (page==='bugs'?allRuns:allTasks).find(item=>item.id===origin[2]);
        if (!from || page==='cases' && (!from.sourceUrl || from.kind!=='review' || from.status!=='completed') ||
            page==='runs' && (from.kind!=='cases' || from.status!=='completed')) throw new Error('来源任务不可用。');
      } else if (page==='review') selected=await api('/tasks/'+parts[1]);
      else run=await api('/runs/'+parts[1]);
      const source = from || selected || run;
      scope = findScope(source.projectId,source.versionId);
      if (source.projectId && !scope) throw new Error('未找到来源任务所属的项目版本。');
    } else if (['settings','standards','projects'].includes(page)) {
      scope = remembered;
      if (page==='projects' && parts[1] && parts[1]!==remembered?.project.id) {
        const p=catalog.find(item=>item.id===parts[1]);
        scope=findScope(parts[1],localStorage.getItem('qa-version-'+parts[1])) || findScope(parts[1],p?.versions[0]?.id);
      }
    }
    if (generation !== routeGeneration) return;
    const memory=scope&&['overview','learning','home','cases','bugs'].includes(page)
      ?await api('/learning/'+scope.project.id+'/'+scope.version.id+(page==='learning'?'':page==='overview'?'?settings=1&pending=1':'?settings=1')):null;
    if (generation !== routeGeneration) return;
    const agent=page==='overview'&&scope&&config.features?.agent?await api('/agent/'+scope.project.id+'/'+scope.version.id):null;
    if(generation!==routeGeneration)return;
    state.agent=agent;
    state.learning=memory;
    if(page==='learning'&&state.scope?.project.id!==scope?.project.id)learning.setTab('entries');
    if(page==='learning'&&sessionStorage.getItem('qa-candidates')===path){
      learning.setTab('candidates');sessionStorage.removeItem('qa-candidates');
    }
    if (projectPath.test(path)) await projects.load(path);
    if (generation !== routeGeneration) return;
    if (page!=='projects' || scope) remember(scope);
    state.scope = scope;
    state.selected = selected || null;
    const inScope = item=>!scope || (item.projectId===scope.project.id && item.versionId===scope.version.id);
    state.tasks=allTasks.filter(inScope);
    state.runs=allRuns.filter(inScope);
    workspace.load(run);desk.load();state.pendingOnly=false;
    if(scope&&(selected||run))localStorage.setItem(resumeKey(scope),path);
    state.priority = 'all'; state.category = 'all'; state.query = ''; state.historyQuery=''; state.evidence = null;
    if (['home','cases','bugs','runs'].includes(page)) initializeDrafts(scope,page,from);
    state.loadedPath = path;
    render(); schedulePoll();
    if (page==='bugs' && qaDraft.bugs.url) void loadBaseSchema(qaDraft.bugs.tableId);
    if (page==='bugs' && scope) refreshPlans(generation,inScope);
    if (page==='overview' && (state.agent?.watches.some(w=>w.minutes)||scope?.project.defaults.autoSync||state.tasks.some(t=>!['completed','failed'].includes(t.status)))) refreshOverview(generation,inScope);
    window.scrollTo(0, 0);
  } catch (error) { if (generation !== routeGeneration) return; if (!state.login?.authenticated) { $('#app').innerHTML = '<div class="boot">无法连接本地服务，请刷新重试。</div>'; return; } $('#app').innerHTML = shell(`<div class="panel error-page"><h1>暂时无法打开页面</h1><p>${escape(error.message)}</p><a class="button primary" href="#overview">返回工作台</a></div>`); }
}

function refreshPlans(generation,inScope) {
  state.poll=setTimeout(async()=>{
    const editing=()=>document.hidden||state.busy||document.activeElement?.matches('#qa-form input:not([type=checkbox]),#qa-form select');
    try {
      if(editing())return;
      const runs=(await api('/runs')).filter(inScope);
      if(generation!==routeGeneration||editing())return;
      const signature=list=>list.map(r=>r.id+'/'+r.revision).join(',');
      if(signature(runs)!==signature(state.runs)){
        const selected=new Set(qaDraft.bugs.selected);
        const changed=signature(runs.filter(r=>selected.has(r.id)))!==signature(chosenPlans());
        state.runs=runs;
        if(changed){
          qaDraft.bugs.selected=runs.filter(r=>selected.has(r.id)).map(r=>r.id);
          qaDraft.bugs.confirmScope=false;
          toast('执行结果有更新，请重新核对汇总范围');
        }
        render();
      }else await previewRelease();
    } catch (error) {
      if(generation===routeGeneration)toast(error.message);
    } finally {
      if(generation===routeGeneration)refreshPlans(generation,inScope);
    }
  },20000);
}

function refreshOverview(generation,inScope) {
  state.poll = setTimeout(async () => {
    try {
      const [tasks,runs] = await Promise.all([api('/tasks'),api('/runs')]);
      if (generation !== routeGeneration) return;
      const monitoring=state.agent?.watches.some(w=>w.minutes);
      if(!document.querySelector('.agent-grid>details[open]')){
        if(state.agent&&state.scope){
          const data=await api('/agent/'+state.scope.project.id+'/'+state.scope.version.id);
          if(generation!==routeGeneration)return;
          state.agent=data;
        }
        state.tasks = tasks.filter(inScope);state.runs=runs.filter(inScope);
        render();
      }
      if (monitoring||state.scope?.project.defaults.autoSync||state.tasks.some(t=>!['completed','failed'].includes(t.status))) refreshOverview(generation,inScope);
    } catch (error) { toast(error.message); }
  }, state.tasks.some(t=>!['completed','failed'].includes(t.status))?2500:30000);
}
function schedulePoll(attempt = 0) {
  clearTimeout(state.poll);
  if (!state.selected || ['completed', 'failed'].includes(state.selected.status)) return;
  const id = state.selected.id;
  state.poll = setTimeout(async () => {
    if (route() !== `review/${id}`) return;
    try { const task = await api(`/tasks/${id}`); if (route() !== 'review/'+id) return; state.selected = task; render(); schedulePoll(); }
    catch (error) { toast(error.message); if (attempt < 3) schedulePoll(attempt + 1); else toast('状态刷新中断，请刷新页面继续查看任务。'); }
  }, 1200);
}

async function submit(input) {
  if(input.kind!=='bugs')input.designMode=input.enhanced?'enhanced':'quick';
  if (state.loadedPath !== route()) return;
  const generation = routeGeneration;
  if (state.scope) Object.assign(input, {projectRevision:state.scope.project.revision,projectId:state.scope.project.id, versionId:state.scope.version.id});
  if (state.busy) return;
  if(input.kind!=='bugs'&&input.url){
    const canonical=value=>{try{const u=new URL(value);return u.origin+u.pathname.replace(/\/$/,'');}catch{return '';}};
    const prior=state.tasks.find(t=>!t.derivedFrom&&t.projectId===input.projectId&&t.versionId===input.versionId&&t.kind===(input.kind||'review')&&t.status!=='failed'&&canonical(t.sourceUrl)===canonical(input.url));
    if(prior){
      const dialog=document.createElement('dialog');
      dialog.className='defect-dialog qa-summary v-dialog';
      dialog.innerHTML=`<h2>已有同一文档的${input.kind==='cases'?'测试用例':'需求评审'}</h2>
        <p>${escape(prior.title)} · ${date(prior.createdAt)} · ${statusNames[prior.status]}</p>
        <p>可打开已有结果，重新生成会再次调用模型。</p><div class="v-actions">
        <a class="button primary" href="#review/${prior.id}">打开已有任务</a>
        ${prior.status==='completed'?'<button class="text-button" value="new">仍要重新生成</button>':''}
        <button class="text-button" value="cancel">取消</button></div>`;
      document.querySelector('main').append(dialog);
      const choice=await new Promise(resolve=>{
        dialog.onclose=()=>{resolve(dialog.returnValue);dialog.remove();};
        dialog.onclick=ev=>{if(ev.target.tagName==='BUTTON')dialog.close(ev.target.value);else if(ev.target.tagName==='A')dialog.close();};
        dialog.showModal();
      });
      if(choice!=='new'||generation!==routeGeneration)return;
    }
  }
  state.busy = true; state.error = ''; render();
  try {
    const task = await api('/tasks', { method: 'POST', headers: { 'Idempotency-Key': crypto.randomUUID() }, body: JSON.stringify(input) });
    if (generation === routeGeneration) navigate(`review/${task.id}`);
  } catch (error) { if (generation===routeGeneration) state.error = error.message; }
  finally { if (generation===routeGeneration) {state.busy=false; render();} }
}

document.addEventListener('submit', event => {
  if (event.target.id === 'model-form') { configureModel(event); return; }
  if (event.target.id === 'qa-form') {
    event.preventDefault(); const kind = event.target.dataset.kind, d = qaDraft[kind];
    if (kind==='bugs' && !qaDraft.schema?.fields?.length) return;
    const plans=kind==='bugs'&&state.scope&&d.selected.length?chosenPlans():undefined;
    submit({ kind, mode: 'live', ...d,plans, deferDestination:kind==='cases', ...(kind === 'bugs' ? { closedStatuses: closedValues(d) } : d.destinationMode === 'existing' ? { parentUrl: '' } : { targetMindnoteUrl: '' }) }); return;
  }
  if (event.target.id !== 'review-form') return;
  event.preventDefault();
  submit({ ...state.draft, mode: 'live', sourceType: 'feishu' });
});
document.addEventListener('input', event => {
  const el = event.target;
  if (el.form?.id === 'model-form') {
    const form = el.form, controls = form.elements, current = state.config.model;
    delete form.dataset.proof;
    form.querySelector('[value="save"]').disabled = true;
    form.querySelector('.model-result').textContent = '';
    if (el.name === 'provider') {
      const preset = state.config.providers[el.value];
      const active = el.value === current.provider;
      controls.key.value = '';
      controls.model.value = active ? current.name || '' : '';
      controls.baseUrl.value = active ? current.baseUrl : preset.baseUrl;
      controls.mode.value = active ? current.mode : preset.mode;
      controls.outputFormat.value = active ? current.outputFormat : preset.outputFormat;
      controls.vision.checked = active ? current.vision : ['gemini','openai'].includes(el.value);
      form.querySelector('.model-advanced').open = el.value === 'custom';
    }
    const reuse = current.hasKey && controls.provider.value === current.provider && controls.baseUrl.value === current.baseUrl;
    controls.key.required = !reuse;
    controls.key.placeholder = reuse ? '已配置，留空沿用当前密钥' : '';
    return;
  }
  if (el.closest('#qa-form')) {
    const kind = el.closest('#qa-form').dataset.kind;
    if (el.name && el.type !== 'checkbox' && el.name!=='tableId') qaDraft[kind][el.name] = el.value;
    if (kind==='bugs' && el.name==='closed') {
      qaDraft.bugs.confirmScope=false;
      void previewRelease();
      if (el.form.elements.confirmScope) el.form.elements.confirmScope.checked=false;
    }
    if (kind === 'bugs' && el.name === 'url') { qaDraft.matched=false; qaDraft.schema = null; qaDraft.bugs.tableId = ''; qaDraft.bugs.confirmScope=false;
      el.form.querySelector('[type=submit]').disabled=true;
      for (const field of el.form.querySelectorAll('#qa-table, [data-map],[data-action=save-defaults]')) field.disabled=true;
      if (el.form.elements.confirmScope) el.form.elements.confirmScope.checked=false; }
    return;
  }
  if (el.closest('#review-form') && el.name === 'url') state.draft.url = el.value;
  if (el.id === 'issue-search') { state.query = el.value; $('#issue-cards').innerHTML = issueCards(state.selected); }
  if (el.id === 'history-search') { state.historyQuery = el.value; $('#history-table').innerHTML = taskTable(state.tasks.filter(t => `${t.title} ${t.id}`.toLowerCase().includes(el.value.toLowerCase()))); }
});
document.addEventListener('change', async event => {
  const el = event.target;
  if(el.hasAttribute('data-design-option')){
    const target=el.closest('#qa-form')?qaDraft.cases:state.draft;
    target[el.name]=el.checked;return render();
  }
  if(el.id==='pending-only'){state.pendingOnly=el.checked;render();return;}
  if (el.id==='scope-project') return switchScope(el.value);
  if (el.id==='scope-version') return switchScope(state.scope.project.id,el.value);
  if (el.closest('#qa-form')) {
    const kind = el.closest('#qa-form').dataset.kind;
    if(el.dataset.plan){
      qaDraft.bugs.selected=[...el.form.querySelectorAll('[data-plan]:checked')].map(x=>x.dataset.plan);
      qaDraft.bugs.confirmScope=false;
      return render();
    }
    if(el.name==='analyze'){qaDraft.bugs.statsOnly=!el.checked;return;}
    if (el.id==='review-source') {
      if (el.value) return navigate('cases/from/'+el.value);
      if (fromPath.test(route())) return navigate(link('cases'));
      Object.assign(qaDraft.cases,{reviewId:'',url:''}); return render();
    }
    if (el.id==='run-source') {
      const r=state.runs.find(r=>r.id===el.value);
      Object.assign(qaDraft.bugs,{runId:r?.id||'',runRevision:r?.revision,version:r?.version||state.scope?.version.name||'',confirmScope:false});
      if (fromPath.test(route())) { window.history.replaceState(null,'','#'+link('bugs')); state.loadedPath=route(); }
      return render();
    }
    if (el.type === 'checkbox') {
      qaDraft[kind][el.name] = el.checked;
      if (kind==='cases' && el.name==='autoPublish') {
        if (el.checked) document.querySelector('[data-persist=dest]').open=true;
        render();
      }
    }
    if (el.dataset.map) { state.error=''; qaDraft.bugs.mapping[el.dataset.map] = el.value; qaDraft.matched=false; qaDraft.bugs.confirmScope=false; render(); }
    if (el.name === 'tableId') { qaDraft.matched=false; qaDraft.schema=null; qaDraft.bugs.mapping={}; await loadBaseSchema(el.value); }
    if (el.name === 'destinationMode') { qaDraft.cases.destinationMode = el.value; render(); }
    return;
  }
  if (el.id === 'publish-mode') { $('#publish-wiki-fields').hidden = el.value === 'existing'; $('#publish-existing-fields').hidden = el.value !== 'existing'; }
  if (['autoPublish', 'includeVisuals'].includes(el.name)) state.draft[el.name] = el.checked;
  if (el.id === 'category-filter') { state.category = el.value; $('#issue-cards').innerHTML = issueCards(state.selected); }
  if (el.dataset.issueStatus) {
    try { state.selected = await api(`/tasks/${state.selected.id}/issues`, { method: 'PATCH', body: JSON.stringify({ issueId: el.dataset.issueStatus, status: el.value }) }); workspace.follow(state.selected); }
    catch (error) { toast(error.message); render(); }
  }
});
document.addEventListener('click', async event => {
  const candidate=event.target.closest('[data-candidates]');
  if(candidate)sessionStorage.setItem('qa-candidates',candidate.hash.slice(1));
  const focus=event.target.closest('[data-focus-list]');
  if(focus)sessionStorage.setItem('qa-focus:'+focus.hash.split('/')[1],focus.dataset.focusList);
  if(event.target.closest('[data-plan-all]')){
    qaDraft.bugs.selected=qaDraft.bugs.selected.length===state.runs.length?[]:state.runs.map(r=>r.id);
    qaDraft.bugs.confirmScope=false;
    return render();
  }
  const el = event.target.closest('[data-action], [data-priority], [data-evidence]');
  if (!el) return;
  if (el.dataset.priority) { state.priority = el.dataset.priority; render(); return; }
  if (el.dataset.evidence) {
    state.evidence = el.dataset.evidence;
    document.querySelectorAll('.highlighted').forEach(p => p.classList.remove('highlighted'));
    const target = document.getElementById(`source-${state.evidence}`);
    target?.classList.add('highlighted'); target?.scrollIntoView({ behavior: 'smooth', block: 'center' }); return;
  }
  try {
    switch (el.dataset.action) {
      case 'focus-quality': {
        if(!el.dataset.target&&$('.v-suite')){desk.focusPending();break;}
        if(!el.dataset.target&&state.selected.report.issues?.length){
          Object.assign(state,{priority:'all',category:'all',query:'',pendingOnly:state.selected.qualitySummary.pendingItems>0});
          render();
          const first=$('[data-issue]');
          if(first){first.open=true;first.scrollIntoView({block:'start'});break;}
        }
        const feedback = $('[data-persist="feedback"]');
        feedback.open=true;
        const target = el.dataset.target ? document.querySelector('[data-persist="feedback-'+el.dataset.target+'"]') : feedback;
        target.open=true;
        target.scrollIntoView({behavior:'smooth',block:'start'}); break;
      }
      case 'save-defaults': await saveDefaults(el.form.dataset.kind); break;
      case 'base-schema': await loadBaseSchema(qaDraft.bugs.tableId); break;
      case 'refresh-config': state.config = await api('/config'); render(); toast('已刷新服务端配置状态'); break;
      case 'authorize-update':
      case 'authorize-defects':
      case 'login-feishu': {
        el.disabled = true; el.textContent = '正在打开飞书…';
        const result = await api('/auth/feishu/start', { method: 'POST', body: JSON.stringify({updateRecords:el.dataset.action==='authorize-update'||!!state.config?.feishu.oauth.canUpdateRecords,createRecords:el.dataset.action==='authorize-defects' || !!state.config?.feishu.oauth.canCreateRecords}) });
        const url = new URL(result.authorizationUrl);
        if (url.origin !== 'https://accounts.feishu.cn' || url.pathname !== '/open-apis/authen/v1/authorize') throw new Error('授权地址无效，请刷新重试。');
        if (route() !== 'login' || !sessionStorage.getItem('afterLogin')) sessionStorage.setItem('afterLogin', destination(route()));
        window.location.assign(url.href); break;
      }
      case 'cancel-feishu':
      case 'logout-feishu': {
        el.disabled = true;
        await api(`/auth/feishu/${el.dataset.action === 'logout-feishu' ? 'logout' : 'cancel'}`, { method: 'POST', body: '{}' });
        if (el.dataset.action === 'logout-feishu') {
          sessionStorage.removeItem('afterLogin'); window.history.replaceState(null, '', '#login'); location.reload(); return;
        }
        state.config = await api('/config'); render(); toast('已取消本次登录'); break;
      }
      case 'check-feishu': {
        const output = $('#connection-result');
        el.disabled = true; el.textContent = '正在检测…'; output.textContent = ''; output.classList.remove('auth-error');
        try {
          const result = await api('/connections/check', { method: 'POST', body: '{}' });
          output.textContent = result.message;
        } catch (error) {
          output.classList.add('auth-error'); output.textContent = error.message;
        } finally {
          el.disabled = false; el.textContent = '检测飞书连接';
        }
        break;
      }
      case 'publish':
        if (state.selected.kind==='cases' && $('#publish-mode') && !($('#publish-mode').value==='existing'?$('#publish-target'):$('#publish-parent')).value.trim()) {
          const panel=$('[data-persist="publish-destination"]'); panel.open=true; panel.scrollIntoView({block:'center'}); toast('请先填写思维笔记发布位置'); break;
        }
        if(state.selected.stale&&!confirm('数据已更新，仍要发布这份历史快照吗？'))break;
        const published = await api(`/tasks/${state.selected.id}/publish`, { method: 'POST', body: JSON.stringify(state.selected.kind === 'cases' && $('#publish-mode') ? ($('#publish-mode').value === 'existing' ? { targetMindnoteUrl: $('#publish-target').value } : { parentUrl: $('#publish-parent').value }) : {allowStale:state.selected.stale===true}) }); if (route()==='review/'+published.id) { state.selected=published; render(); schedulePoll(); } break;
      case 'recompute':
      case 'retry-task': {
        retryTask = state.selected;
        const page = ['cases','bugs'].includes(retryTask.kind) ? retryTask.kind : 'home';
        navigate(retryTask.projectId ? `${page}/${retryTask.projectId}/${retryTask.versionId}` : page);
        break;
      }
    }
  } catch (error) { toast(error.message); if (['login-feishu', 'logout-feishu', 'cancel-feishu'].includes(el.dataset.action)) await loadRoute(); }
});
bindAgent({state,api,toast,loadRoute,navigate});
window.addEventListener('hashchange', loadRoute);
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'visible' && state.login?.authenticated) {
    try { if (!(await api('/auth/session')).authenticated) location.reload(); } catch { /* Retry on the next request. */ }
  }
});
await loadRoute();
