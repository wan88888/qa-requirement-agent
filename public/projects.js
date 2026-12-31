import {createWizard} from './wizard.js';
const projectRoute = /^projects(?:\/[A-Za-z0-9_-]+){0,2}$/;
const taskStates = {
  queued: '排队中', reading: '读取中', reviewing: '分析中', validating: '核验中',
  publishing: '发布中', completed: '已完成', failed: '未完成',
};

export function createProjects({ state,api, escape: e, navigate, render, toast, onUpdate }) {
  const wizard=createWizard({api,e,state});
  let loadedPath, data, sequence = 0;

  async function load(path) {
    const current = ++sequence;
    if (!projectRoute.test(path)) return;
    const [, projectId, versionId] = path.split('/');
    const endpoint = versionId ? `/projects/${projectId}/versions/${versionId}` : '/' + path;
    const result = await api(endpoint);
    if (current === sequence) {
      loadedPath = path;
      data = result;
    }
  }

  function input(name, label, value = '', type = 'text', required = false) {
    return `<label class="field-label">${e(label)}
      <input type="${type}" name="${name}" value="${e(value)}" ${required ? 'required' : ''}></label>`;
  }

  function projectForm(project) {
    const defaults = project?.defaults || {};
    const toggle=(name,label)=>`<label class="checkbox-label"><input type="checkbox" name="${name}" ${defaults[name]?'checked':''}>${label}</label>`;
    const mode = defaults.targetMindnoteUrl ? 'existing' : defaults.parentUrl ? 'wiki' : '';
    return `<form data-project-form="project" data-id="${e(project?.id || '')}" data-revision="${e(project?.revision ?? '')}">
      ${wizard.tabs()}<section data-stage="0">
      ${input('name', '项目名称', project?.name || '', 'text', true)}
      <p class="field-help">飞书数据源和自动化均可选，稍后可在项目设置中调整。</p></section>
      <section data-stage="1" hidden>
        ${input('bugUrl', 'BugList 多维表格链接', defaults.bugUrl, 'url')}
        ${wizard.controls()}
        <div class="qa-field-grid">
          ${input('versionField', '版本字段', defaults.versionField)}
          ${input('closedStatuses', '已关闭状态（多个用逗号分隔）', (defaults.closedStatuses || []).join('，'))}
        </div>
        ${input('retestStatuses', '待复测状态（多个用逗号分隔，已关闭状态自动纳入）', (defaults.retestStatuses || ['已修复','待验证','待验收','待复测']).join('，'))}
        ${defaults.fields && Object.keys(defaults.fields).length ? `<p class="field-help" data-saved-fields>已保存字段 · ${Object.values(defaults.fields).filter(Boolean).map(e).join(' / ')}</p>`:''}
        <label class="field-label">用例默认发布位置
          <select name="destinationMode">
            <option value="" ${!mode ? 'selected' : ''}>发布前选择</option>
            <option value="wiki" ${mode === 'wiki' ? 'selected' : ''}>在知识库下新建思维笔记</option>
            <option value="existing" ${mode === 'existing' ? 'selected' : ''}>追加到已有思维笔记</option>
          </select></label>
        <div data-destination="wiki" ${mode !== 'wiki' ? 'hidden' : ''}>
          ${input('parentUrl', '知识库父节点链接', defaults.parentUrl, 'url')}</div>
        <div data-destination="existing" ${mode !== 'existing' ? 'hidden' : ''}>
          ${input('targetMindnoteUrl', '原生思维笔记链接', defaults.targetMindnoteUrl, 'url')}</div>
        ${input('reportFolder', '报告目录（飞书文件夹链接或目录 token）', defaults.reportFolderToken)}
        <p class="field-help">留空使用飞书默认位置。</p>
      </section>
      <section data-stage="2" hidden>
        <div class="automation">
          <div class="design-options">${toggle('enhanced','增强检查')}
          <div>${toggle('aiReview','AI 复核首批 20 条')}${toggle('autoGap','自动补缺一轮，最多 10 条')}
          <small>用例生成含测试点提取，最多 2–4 次文本请求</small></div></div>
          ${toggle('autoCases','评审意见全部处理后生成用例（会调用模型）')}
          ${toggle('autoPlan','用例审核完毕后，自动为已采纳项建计划')}
          <div class="qa-field-grid">
            ${input('environment','测试环境',defaults.environment)}
            ${input('build','默认构建号',defaults.build)}
            ${input('owner','负责人（默认当前账号）',defaults.owner)}
          </div>
          ${toggle('autoSync','后台同步活跃计划的飞书缺陷')}
          <div class="qa-field-grid">${input('syncMinutes','间隔（1–1440 分钟）',defaults.syncMinutes??5,'number')}${input('initialStatus','新建缺陷状态',defaults.initialStatus)}
          ${input('closeStatus','复测通过（默认首个关闭状态）',defaults.closeStatus)}
          ${input('reopenStatus','复测失败（留空不重开）',defaults.reopenStatus)}</div>
          <p class="field-help">状态需与飞书一致。后台只读，复测后需确认才会写回。</p>
          <div class="qa-field-grid">${input('minPassRate','最低通过率（%）',defaults.minPassRate??100,'number')}${input('maxOpen','未关闭缺陷上限',defaults.maxOpen??0,'number')}</div>
        </div>
      </section>
      <div class="v-actions"><button type="button" class="text-button" data-prev hidden>上一步</button>
      <button type="button" class="button secondary" data-next>下一步</button>
      <button class="button primary" type="submit" ${project?'':'hidden'}>${project ? '保存项目设置' : '创建项目'}</button></div>
      <p role="alert" hidden></p>
    </form>`;
  }

  function projectList(projects) {
    return `<div class="page-heading"><h1>项目工作区</h1></div>
      <section class="panel qa-summary"><h2>项目 <span class="count-tag">${projects.length}</span></h2>
        ${projects.map(p => `<a class="workspace-run" href="#projects/${e(p.id)}"><strong>${e(p.name)}</strong></a>`).join('') || '<p>暂无项目。</p>'}
      </section>
      <details class="panel qa-summary" ${projects.length ? '' : 'open'}><summary>新建项目</summary>${projectForm()}</details>`;
  }

  function projectPage({ project, versions, tasks = [], runs = [] }) {
    const versionNames = new Map(versions.map(v => [v.id, v.name]));
    return `<a class="back-link" href="#projects">← 返回项目</a>
      <div class="page-heading"><h1>${e(project.name)}</h1></div>
      <section class="panel qa-summary"><h2>版本 <span class="count-tag">${versions.length}</span></h2>
        ${versions.map(v => `<a class="workspace-run" href="#overview/${e(project.id)}/${e(v.id)}"><strong>${e(v.name)}</strong></a>`).join('') || '<p>暂无版本。</p>'}
        <details class="workspace-item" ${versions.length ? '' : 'open'}><summary>新建版本</summary>
          <form data-project-form="version" data-id="${e(project.id)}">
            ${input('name', '版本号（与 BugList 中的值一致）', '', 'text', true)}
            <button class="button primary" type="submit">创建版本</button><p role="alert" hidden></p>
          </form></details>
      </section>
      <details class="panel qa-summary" data-persist="project-records"><summary>跨版本查看</summary>
        ${resultGroups(tasks, runs).map(([title, , route, items]) => `<details class="workspace-item">
          <summary>${title} <span class="count-tag">${items.length}</span></summary>
          ${items.map(item => {
            const version = versionNames.get(item.versionId);
            return route === 'runs' ? runItem(item, version) : taskItem(item, version);
          }).join('') || '<p>暂无记录。</p>'}
        </details>`).join('')}
      </details>
      <details class="panel qa-summary"><summary>项目设置</summary>${projectForm(project)}</details>`;
  }

  function taskItem(task, version) {
    let summary = taskStates[task.status] || task.status;
    if (task.kind === 'cases' && Number.isInteger(task.caseCount)) summary += ` · ${task.caseCount} 条用例`;
    if (task.kind === 'bugs' && Number.isInteger(task.bugCount)) summary += ` · ${task.bugCount} 条缺陷`;
    if ((!task.kind || task.kind === 'review') && Number.isInteger(task.issueCount)) summary += ` · ${task.issueCount} 条意见`;
    if (task.publish?.status === 'published') summary += task.publish.outOfDate ? ' · 已发布，有新修订' : ' · 已发布';
    return `<a class="workspace-run" href="#review/${e(task.id)}"><strong>${e(task.title)}</strong><span>${version ? '版本 ' + e(version) + ' · ' : ''}${e(summary)}</span></a>`;
  }

  function runItem(run, version) {
    const s = run.summary;
    const details = [version && `版本 ${version}`, run.environment, run.build, s && `通过 ${s.passed} · 失败 ${s.failed} · 阻塞 ${s.blocked} · 未执行 ${s.not_run}`].filter(Boolean);
    return `<a class="workspace-run" href="#run/${e(run.id)}"><strong>${e(run.title)}</strong><span>${e(details.join(' · '))}</span></a>`;
  }

  function resultGroups(tasks, runs) {
    return [
      ['需求评审', '发起评审', 'home', tasks.filter(t => !t.kind || t.kind === 'review')],
      ['测试用例', '生成用例', 'cases', tasks.filter(t => t.kind === 'cases')],
      ['执行结果', '创建执行计划', 'runs', runs],
      ['版本测试报告', '生成报告', 'bugs', tasks.filter(t => t.kind === 'bugs')],
    ];
  }

  function page(path) {
    if (!projectRoute.test(path)) return null;
    if (loadedPath !== path) return '<p role="status">正在读取项目…</p>';
    if (path === 'projects') return projectList(data);
    return projectPage(data);
  }

  function updateDestination(form) {
    const mode = form.elements.destinationMode.value;
    for (const panel of form.querySelectorAll('[data-destination]')) {
      const selected = panel.dataset.destination === mode;
      panel.hidden = !selected;
      const input = panel.querySelector('input');
      input.disabled = !selected;
      input.required = selected;
    }
  }
  document.addEventListener('click',event=>{
    const f=event.target.closest('[data-project-form="project"]');
    if(f)wizard.init(f,data?.project?.defaults||{});
  },true);
  document.addEventListener('change', event => {
    const el = event.target;
    if (el.name === 'destinationMode' && el.form?.dataset.projectForm === 'project') updateDestination(el.form);
  });
  document.addEventListener('submit', async event => {
    const form = event.target;
    if (!form.dataset.projectForm) return;
    event.preventDefault();
    if(form.dataset.projectForm==='project'&&!form.dataset.id&&Number(form.dataset.pageIndex||0)<2){form.querySelector('[data-next]').click();return;}
    const submit = form.querySelector('[type="submit"]');
    if (submit.disabled) return;
    submit.disabled = true;
    const alert = form.querySelector('[role="alert"]');
    alert.hidden = true;
    const projectId = form.dataset.id;
    const d = Object.fromEntries(new FormData(form));
    try {
      const name = d.name.trim();
      if (!name) throw new Error('请填写名称。');
      const isVersion = form.dataset.projectForm === 'version';
      const endpoint = isVersion ? `/projects/${projectId}/versions` : projectId ? `/projects/${projectId}` : '/projects';
      const body = { name };
      if (!isVersion) {
        const mode = d.destinationMode;
        if (mode && !(mode === 'wiki' ? d.parentUrl : d.targetMindnoteUrl)?.trim()) throw new Error('请填写选定的思维笔记发布位置。');
        body.defaults = {
          bugUrl: d.bugUrl.trim(), versionField: d.versionField.trim(), reportFolderToken: d.reportFolder.trim(),
          retestStatuses: [...new Set(d.retestStatuses.split(/[，,]/).map(v => v.trim()).filter(Boolean))],
          closedStatuses: [...new Set(d.closedStatuses.split(/[，,]/).map(v => v.trim()).filter(Boolean))],
          parentUrl: mode === 'wiki' ? d.parentUrl.trim() : '',
          targetMindnoteUrl: mode === 'existing' ? d.targetMindnoteUrl.trim() : '',
        };
        for(const k of ['enhanced','aiReview','autoGap','autoCases','autoPlan','autoSync']) body.defaults[k]=d[k]==='on';
        for(const k of ['environment','build','owner','initialStatus','closeStatus','reopenStatus']) body.defaults[k]=d[k].trim();
        for(const k of ['minPassRate','maxOpen','syncMinutes']) body.defaults[k]=d[k]===''?null:Number(d[k]);
        if(form.schema){
          const {version,...fields}=wizard.values(form);
          if(!form.schema.tableId||!version||!fields.title||!fields.status||!fields.severity){
            wizard.page(form,1);throw new Error('请选择数据表并补齐版本、标题、状态、严重程度。');
          }
          body.defaults.fields=fields;
          body.defaults.versionField=version;
        }
        if (projectId) body.revision = Number(form.dataset.revision);
      }
      const result = await api(endpoint, { method: !isVersion && projectId ? 'PATCH' : 'POST', body: JSON.stringify(body) });
      if (!form.isConnected) return;
      if (isVersion) navigate(`overview/${projectId}/${result.id}`);
      else if (!projectId) navigate(`projects/${result.id}`);
      else {
        data.project = result;
        onUpdate(result);
        render();
        toast('项目设置已保存');
      }
    } catch (error) {
      alert.textContent = error.message;
      alert.hidden = false;
    } finally { submit.disabled = false; }
  });

  return { load, page };
}
