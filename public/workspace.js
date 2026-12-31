import {learningTrace} from './learning.js';
import { executionDesk } from './execution.js';
export function createWorkspace({ api, state, escape: e, render, navigate, toast }) {
  const w = { runs: [], run: null, preview: null };
  const decisions = { pending:'待审核', accepted:'采纳', modified:'修改后采纳', dismissed:'不采纳' };
  const statuses = { not_run:'未执行', passed:'通过', failed:'失败', blocked:'阻塞', skipped:'跳过' };
  const field = (name, label, value='', required=false, area=false) => `<label class="field-label">${e(label)}${area ? `<textarea name="${e(name)}" rows="3" ${required?'required':''}>${e(value)}</textarea>` : `<input name="${e(name)}" value="${e(value)}" ${required?'required':''}>`}</label>`;
  const options = (map, value) => Object.entries(map).map(([k,label])=>`<option value="${e(k)}" ${k===value?'selected':''}>${e(label)}</option>`).join('');
  const button = label => `<button class="button primary" type="submit">${label}</button>`;
  const actor = () => field('actor','审核人',state.login.user?.name || localStorage.getItem('qa-reviewer') || '',true);
  const feedbackTargets = t => [{id:'summary', title:'总体摘要', value:t.report, fields:['summary']}, ...(t.report.issues||[]).map(i=>({id:i.id,title:i.title,value:i,fields:['title','description','impact','suggestion']})), ...(t.report.cases||[]).map(c=>({id:c.id,title:c.title,value:c,fields:['title','preconditions','steps']})), ...(t.report.risks||[]).map((r,i)=>({id:`RISK-${i+1}`,title:r.title,value:r,fields:['title','analysis','recommendation']}))];
  const fieldNames = { summary:'摘要', title:'标题', description:'问题描述', impact:'影响', suggestion:'建议', preconditions:'前置条件', analysis:'分析', recommendation:'建议' };
  const costText = t => { const s=t.usageSummary; return !s?.recorded ? '未记录（历史任务）' : !s.calls ? (t.mode==='demo'?'演示模式 · 无模型费用':'无模型调用记录') : `已知估算 $${s.estimatedUsd.toFixed(5)}${s.unknown?` + ${s.unknown} 次费用未知`:''}`; };
  const stats = entries => `<div class="workspace-stats">${entries.map(([label,value])=>`<div><small>${e(label)}</small><strong>${e(value)}</strong></div>`).join('')}</div>`;
  const rate = value => value === null || value === undefined ? '暂无数据' : `${(value*100).toFixed(1)}%`;
  function costs() {
    const s=state.tasks.reduce((a,t)=>{const u=t.usageSummary;if(u?.recorded){a.cost+=u.estimatedUsd;a.calls+=u.calls;a.unknown+=u.unknown;}else a.history++;return a;},{cost:0,calls:0,unknown:0,history:0});
    return `<div class="page-heading"><h1>模型成本台账</h1></div>${stats([['已知费用小计（USD）',`$${s.cost.toFixed(5)}`],['已记录调用',s.calls],['费用未知调用',s.unknown],['无历史用量任务',s.history]])}<section class="panel qa-summary"><p class="field-help">估算采用调用时保存的单价，不等于服务商实际账单；免费额度、税费和账户折扣未计入。未返回用量、未知模型或价格过期时显示未知。输出 token 已包含思考，思考数量不会重复收费。</p><div class="table-scroll"><table><thead><tr><th>任务</th><th>调用数</th><th>输入 / 输出 token</th><th>费用</th></tr></thead><tbody>${state.tasks.map(t=>`<tr><td><a href="#review/${t.id}">${e(t.title)}</a><br><small>${({cases:'测试用例',bugs:'版本报告'})[t.kind]||'需求评审'}</small></td><td>${t.usageSummary?.recorded?t.usageSummary.calls:'未知'}</td><td>${t.usageSummary?.recorded?`${t.usageSummary.input} / ${t.usageSummary.output}`:'未知'}</td><td>${e(costText(t))}</td></tr>`).join('')}</tbody></table></div><details><summary>其他模型如何设置估算单价</summary><p>在本地 .env 填入每百万 token 的美元价格并重启：LLM_INPUT_USD_PER_MILLION、LLM_OUTPUT_USD_PER_MILLION；可选 LLM_CACHED_USD_PER_MILLION。切换模型时请同时更新单价。留空时仅使用已核实且有效期内的官方预设。</p></details></section>`;
  }
  function requirements(t) {
    const q=t.quality, rs=q.requirements;
    const item = r => `<details class="workspace-item" data-persist="requirement-${e(r.id)}"><summary>${e(r.id)} · ${e(r.title)} <span class="tag">${({pending:'候选',confirmed:'已确认',excluded:'已排除'})[r.status]}</span></summary><form data-ws="requirement" data-id="${e(r.id)}">${field('title','需求点名称',r.title,true)}${field('quote','来源原句（必须能在文档快照中定位）',r.quote,true,true)}<label class="field-label">范围状态<select name="status">${options({pending:'待确认',confirmed:'纳入基线',excluded:'排除'},r.status)}</select></label>${actor()}${field('note','确认依据或排除原因',r.note,false,true)}${button('保存需求点')}</form></details>`;
    return `<details class="panel qa-summary" data-persist="requirements"><summary>需求基线与用例追溯 · ${q.baselineComplete?'范围已确认':'范围待确认'}</summary><p class="field-help">候选可能遗漏需求。请对照完整原文补充并确认范围，不能把候选条数当作完整需求数。修改需求点后需要重新确认范围。</p>${stats([['已确认需求',t.qualitySummary.confirmedRequirements],['已采纳用例覆盖的需求',t.qualitySummary.coveredRequirements],['已确认需求关联覆盖',rate(t.qualitySummary.coverage)],['未关联用例',t.qualitySummary.unlinkedCases]])}
    <details><summary>查看需求正文与视觉观察快照</summary>${t.source.url?`<p><a href="${e(t.source.url)}" target="_blank" rel="noopener noreferrer">打开飞书原文</a></p>`:''}${t.source.blocks.map(b=>`<p>${e(b.section)} · ${b.line}：${e(b.text)}</p>`).join('')}</details>${rs.map(item).join('')}<details class="workspace-item"><summary>＋ 补充需求点</summary><form data-ws="requirement">${field('title','需求点名称','',true)}${field('quote','来源原句','',true,true)}<input type="hidden" name="status" value="pending">${actor()}${field('note','说明','',false,true)}${button('添加候选')}</form></details>
    <form data-ws="baseline" class="workspace-item">${actor()}${field('note','此次基线业务范围说明',q.baseline?.note||'',true,true)}<label class="checkbox-label"><input type="checkbox" name="complete" ${q.baselineComplete?'checked':''}> 已核对完整原文，并补齐或排除候选需求点</label>${button('保存范围确认')}</form>
    <form data-ws="import-baseline" class="workspace-item"><label class="field-label">复用其他任务的基线<select name="sourceTaskId" required><option value="">选择同一文档的任务（服务端会核对正文指纹）</option>${state.tasks.filter(x=>x.projectId===t.projectId&&x.id!==t.id&&x.kind!=='bugs'&&x.status==='completed').map(x=>`<option value="${x.id}">${e(x.title)} · ${x.id.slice(0,8)}</option>`).join('')}</select></label>${actor()}<p class="field-help">只允许替换未经人工修改且未关联用例的候选基线。复用后仍需检查图像变化并确认范围。</p>${button('复用基线')}</form>
    ${t.kind==='cases'?`<form data-ws="suggest-links" class="workspace-item">${actor()}<p class="field-help">依据已定位原句，将用例与包含该原句的已确认需求点关联；请检查关联结果。</p>${button('按原句匹配关联')}</form>${t.report.cases.map(c=>`<details class="workspace-item" data-persist="links-${c.id}"><summary>${c.id} · ${e(c.title)} · ${(q.links[c.id]||[]).length} 项关联</summary><p class="field-help">引用：${e(c.quote)}</p><form data-ws="links" data-id="${c.id}"><label class="field-label">关联已确认需求（可多选）<select name="requirementIds" multiple size="5">${rs.filter(r=>r.status==='confirmed').map(r=>`<option value="${r.id}" ${(q.links[c.id]||[]).includes(r.id)?'selected':''}>${e(r.title)}</option>`).join('')}</select></label>${actor()}${button('保存关联')}</form></details>`).join('')}`:''}</details>`;
  }
  const enabled = () => state.config.features?.defects === true;
  const canWrite = () => state.config.feishu.mode==='manual' || state.config.feishu.oauth.canCreateRecords;
  function errorFlag(task,id,status,flag=false){
    return task.kind==='review'&&id!=='summary'?`<label class="checkbox-label" data-error-flag ${status==='dismissed'?'':'hidden'}><input type="checkbox" name="falsePositive" ${flag?'checked':''}>标记为 AI 误报</label>`:'';
  }
  function batch(t) {
    const items=(t.report.cases || t.report.issues || []).filter(i=>!t.quality.feedback[i.id] || t.quality.feedback[i.id].status==='pending');
    if (!items.length || !enabled()) return '';
    return `<details class="workspace-item batch" data-persist="batch"><summary>批量审核 · ${items.length} 项待处理</summary>
      <form data-ws="batch-feedback">
        <label class="checkbox-label"><input type="checkbox" data-select-pending> 全选待审项</label>
        <div class="batch-options">${items.map(i=>`<label class="checkbox-label"><input type="checkbox" name="targetIds" value="${e(i.id)}"><span>${e(i.id)} · ${e(i.title)}</span>${i.needsConfirmation?'<span class="tag demo">需澄清</span>':''}</label>`).join('')}</div>
        <div class="qa-field-grid"><label class="field-label">批量决定<select name="status" required><option value="">请选择</option>${options({accepted:'采纳',dismissed:'不采纳'})}</select></label>${actor()}</div>
        ${errorFlag(t)}${field('note','共同依据或驳回原因','',true,true)}
        <button type="submit" class="button primary" disabled>保存审核 · 0 项</button>
      </form></details>`;
  }
  function configured() {
    const d=state.scope?.project.defaults;
    return enabled() && d?.bugUrl && d.versionField && d.fields?.title && d.fields.status && d.fields.severity && d.closedStatuses.length;
  }
  function defectPanel(r) {
    if (!enabled()) return '';
    if (!configured()) return r.projectId ? '<p class="field-help"><a class="text-button" href="#bugs">在版本报告中保存 BugList 映射 →</a></p>' : '';
    const info=r.defectInfo, pending=r.defectWrite;
    return `<section class="panel qa-summary defect-panel">
      <div class="page-heading"><h2>缺陷跟踪 <span class="count-tag">${info.linked} 个关联</span></h2>
      <div class="defect-actions"><a class="text-button" target="_blank" rel="noopener noreferrer" href="${e(state.scope.project.defaults.bugUrl)}">打开 BugList ↗</a>
      <button class="button secondary" data-defect="sync">同步状态</button></div></div>
      <div class="defect-meta">${info.fetchedAt?'本计划关联中 '+info.open+' 个未关闭 · '+info.unmatched.length+' 个未匹配':'尚未同步'}${info.fetchedAt?' · 同步于 '+e(new Date(info.fetchedAt).toLocaleString('zh-CN')):''}
      ${info.projectRevision!=null && info.projectRevision!==state.scope.project.revision?' · 项目配置有更新，请重新同步':''}</div>
      ${state.scope.project.defaults.autoSync?` · 自动同步间隔 ${state.scope.project.defaults.syncMinutes} 分钟`:''}
      ${info.pendingReview.map(id=>`<button class="text-button" data-jump="${id}">核对写回 · ${id} →</button>`).join('')}
      ${r.syncError?`<p class="risk-note">${e(r.syncError)}</p>`:''}
      ${r.statusPending?'<p class="risk-note">状态写入待核实，请先同步。</p>':''}
      ${pending?`<div class="visual-warning">请先核对 ${e(pending.caseId)}「${e(pending.title)}」是否写入 <a href="${e(pending.url)}" rel="noopener noreferrer" target="_blank">原表 ↗</a>。已写入请用搜索关联恢复。<button class="text-button" data-defect="resolve">已核对未创建</button></div>`:''}
      ${info.retest.length?`<div class="retest-list"><strong>待复测 · ${info.retest.length}</strong>${info.retest.map(id=>`<button data-jump="${id}">${id} · ${e(r.cases.find(c=>c.id===id).title)} →</button>`).join('')}</div>`:''}
      ${r.statusWrites?.length?`<details><summary>飞书写回 · ${r.statusWrites.length}</summary>${r.statusWrites.slice().reverse().map(h=>`<p>${e(h.operator?.name)} · ${e(h.time)} · ${e(h.id)} · ${e(h.from)} → ${e(h.to)} · 回读 ${e(h.observed||'未匹配')}</p>`).join('')}</details>`:''}
      ${r.defectHistory?.length?`<details><summary>状态变化 · ${r.defectHistory.length}</summary>${r.defectHistory.slice().reverse().map(h=>`<p>${e(new Date(h.time).toLocaleString('zh-CN'))}　${h.id?e(h.id)+' · '+e(h.from||'未匹配')+' → '+e(h.to||'未匹配'):e(h.caseId)+' · 确认未创建'}</p>`).join('')}</details>`:''}
    </section>`;
  }
  function showDialog(title,html) {
    const modal=document.createElement('dialog');
    modal.className='defect-dialog qa-summary';
    modal.innerHTML=`<div class="page-heading"><h2>${e(title)}</h2><button type="button" class="text-button" data-dismiss>取消</button></div>${html}<p role="alert"></p>`;
    modal.querySelector('[data-dismiss]').onclick=()=>modal.close();
    modal.onclose=()=>modal.remove();
    document.querySelector('main').append(modal);
    modal.showModal();
    return modal;
  }
  function redrawRun(run) {
    w.run=run;
    w.preview=null;
    render();
  }
  const desk=executionDesk({w,state,e,api,render,toast,redrawRun,statuses,configured,canWrite,defectRequest,showDialog});
  async function defectRequest(action,values={}) {
    const run=w.run;
    const payload={action,revision:run.revision,projectRevision:state.scope.project.revision,...values};
    const data=await api('/runs/'+run.id+'/defects',{method:'POST',body:JSON.stringify(payload)});
    if (w.run!==run) return null;
    return data;
  }
  function searchDialog(data,caseId) {
    const ids=w.run.results[caseId].bugIds;
    const pending=w.run.defectWrite?.caseId===caseId && w.run.defectWrite.url===state.scope.project.defaults.bugUrl?w.run.defectWrite:null;
    const modal=showDialog('关联缺陷 · '+caseId,`<p>${e(data.title)} · ${e(w.run.version)} · ${data.records.length} 条可见记录</p>
      <input type="search" aria-label="搜索缺陷" placeholder="搜索标题、编号、状态或严重程度" autofocus>
      ${pending?'<p class="visual-warning">请选择上次实际创建的记录，关联后解除写入保护。</p>':''}
      <div class="bug-options"></div>`);
    const list=modal.querySelector('.bug-options');
    function filter(q='') {
      const matches=data.records.filter(b=>[b.id,b.title,b.status,b.severity].join(' ').toLowerCase().includes(q.trim().toLowerCase()));
      list.innerHTML=matches.slice(0,60).map(b=>`<button type="button" data-record="${e(b.id)}" ${ids.includes(b.id)?'disabled':''}>
        <span>${e(b.title)}<small>${e(b.id)} · ${e(b.status)} · ${e(b.severity)}</small></span><b>${ids.includes(b.id)?'已关联':'关联'}</b></button>`).join('') || '<p>没有匹配的缺陷</p>';
      if(matches.length>60) list.insertAdjacentHTML('beforeend','<p>仅展示前 60 条，请缩小搜索范围。</p>');
    }
    filter();
    modal.querySelector('input').oninput=event=>filter(event.target.value);
    list.onclick=async event=>{
      const el=event.target.closest('button[data-record]');
      if (!el || modal.dataset.busy) return;
      modal.dataset.busy='true';el.disabled=true;
      try {
        const result=await defectRequest('link',{caseId,id:el.dataset.record,token:pending?.token});
        if(result) { modal.close();redrawRun(result.run);toast('已关联缺陷'); }
      } catch(error) {modal.querySelector('[role=alert]').textContent=error.message;}
      finally {delete modal.dataset.busy;el.disabled=false;}
    };
  }
  function createDialog(data,caseId) {
    const r=w.run, c=r.cases.find(item=>item.id===caseId), row=r.results[caseId];
    const description=[r.environment+' · '+r.build+' · '+caseId,c.preconditions,...c.steps.map((s,i)=>(i+1)+'. '+s.action+' → '+s.expected),'实际结果 · '+row.actual,row.evidence].filter(Boolean).join('\n');
    const input=(key,label,value='')=>{
      const f=data.fields[key];
      if(!f)return '';
      const mandatory=['title','severity','status'].includes(key);
      if (f.type===1) return field(key,label,value,mandatory,key==='description');
      const items=f.options.filter(o=>key!=='status'||!data.ready.includes(o));
      return `<label class="field-label">${e(label)}<select name="${key}" ${mandatory?'required':''}><option value="">请选择</option>${items.map(o=>`<option ${o===value?'selected':''}>${e(o)}</option>`).join('')}</select></label>`;
    };
    const words=value=>{
      const plain=value.toLowerCase().replace(/[^a-z0-9\p{Script=Han}]+/gu,'');
      return new Set(Array.from({length:plain.length-1},(_,i)=>plain.slice(i,i+2)));
    };
    const terms=words(c.title+row.actual);
    const similar=data.records.map(b=>({...b,score:[...words(b.title)].filter(v=>terms.has(v)).length}))
      .filter(b=>b.score>=2||b.title===c.title).sort((a,b)=>b.score-a.score).slice(0,3);
    const modal=showDialog('创建飞书缺陷',`<p>${e(state.scope.project.name)} / <a class="text-button" href="${e(data.url)}" target="_blank" rel="noopener noreferrer">${e(data.title)} ↗</a> · ${e(r.version)} · ${caseId}</p>
      ${similar.length?`<div class="visual-warning">可能重复 · ${similar.map(b=>e(b.title)).join(' / ')} <button type="button" data-alternative class="text-button">查看并关联 →</button></div>`:''}
      <form>${input('title','缺陷标题',data.fields.description?c.title:c.title+' · '+row.actual.slice(0,100))}
      <div class="qa-field-grid">${input('status','初始状态',state.scope.project.defaults.initialStatus)}${input('severity','严重程度',c.priority)}</div>
      ${input('module','模块',c.module)}${input('description','复现步骤与实际结果',description)}
      <label class="checkbox-label"><input type="checkbox" name="confirm" required> 已核对项目、版本和内容，确认新增一条飞书记录</label>
      ${button('创建并关联')}</form>`);
    const alternative=modal.querySelector('[data-alternative]');
    if(alternative)alternative.onclick=()=>{modal.close();searchDialog({...data,records:[...similar,...data.records.filter(b=>!similar.some(x=>x.id===b.id))]},caseId);};
    const form=modal.querySelector('form');
    form.onsubmit=async event=>{
      event.preventDefault();
      const submit=form.querySelector('[type=submit]');
      if (submit.disabled)return;
      submit.disabled=true; modal.oncancel=ev=>ev.preventDefault();
      modal.querySelector('[data-dismiss]').disabled=true;
      try {
        const result=await defectRequest('create',{...Object.fromEntries(new FormData(form)),caseId,version:data.version,url:data.url,confirm:form.elements.confirm.checked});
        if(result){modal.close();redrawRun(result.run);toast('已创建并关联 '+result.id+(result.verified?'':'，稍后请同步核对'));}
      } catch(error) {
        modal.querySelector('[role=alert]').textContent=error.message;
        if(error.code==='DEFECT_UNCERTAIN' && w.run===r) {
          const refreshed=await api('/runs/'+r.id);
          if(w.run===r){ modal.close();redrawRun(refreshed);toast(error.message); }
        }
      } finally {submit.disabled=false;modal.oncancel=null;modal.querySelector('[data-dismiss]').disabled=false;}
    };
  }
  document.addEventListener('click',async event=>{
    const button=event.target.closest('[data-defect]');
    if(!button || button.disabled || !w.run)return;
    if(button.form?.dataset.edited) return toast('请先保存本条执行结果，再关联缺陷');
    const {defect,case:caseId}=button.dataset;
    button.disabled=true;
    const label=button.textContent;
    button.textContent='处理中…';
    try {
      if(defect==='resolve') {
        if(!window.confirm('仅在原表中确认没有创建该缺陷后继续，避免重复提交。'))return;
        const response=await defectRequest('resolve',{checkedAbsent:true,token:w.run.defectWrite.token});
        if(response)redrawRun(response.run);
      } else if(defect==='new'){
        const fresh=await defectRequest('sync');
        if(!fresh)return;
        redrawRun(fresh.run);
        const schema=await defectRequest('schema');
        if(schema)createDialog({...schema,records:fresh.records},caseId);
      } else {
        const data=await defectRequest('sync');
        if(!data)return;
        redrawRun(data.run);
        if(defect==='search')searchDialog(data,caseId);
        else toast(data.records.length?'已同步 · '+data.run.defectInfo.retest.length+' 条待复测':'该版本没有可见记录，请核对权限与版本');
      }
    }catch(error){toast(error.message);}
    finally {button.disabled=false;button.textContent=label;}
  });
  function reportLinks(t) {
    if(t.executions) return t.executions.map(execution=>`<p><a class="text-button" href="#run/${execution.id}">${e(execution.title)} · ${e(execution.environment)} / ${e(execution.build)} →</a></p>${reportLinks({...t,execution,executions:null})}`).join('');
    if (!t.execution) return '';
    const snap=t.execution.designSnapshot,metric=snap?.metrics.functional;
    const info=snap?'<p>测试点设计覆盖 '+metric.num+'/'+metric.total+(metric.partial?' · 范围待核实':'')+' · 未纳入计划 '+snap.excluded.length+' 条</p>':'';
    const rows=t.execution.cases.flatMap(c=>(t.execution.results[c.id]?.bugIds||[]).map(id=>{
      const match=t.source.records.find(b=>b.id===id);
      return `<p>${e(c.id)} → ${e(id)} · ${match?e(match.status)+' · '+e(match.title):'未匹配本报告'}</p>`;
    }));
    return info+(rows.length?`<details><summary>用例与缺陷 · ${rows.length} 条关联</summary>${rows.join('')}</details>`:'');
  }
  function taskPanel(t) {
    const usage = `<details class="panel qa-summary" data-persist="cost"><summary>本任务成本 · ${e(costText(t))}</summary><div class="table-scroll"><table><thead><tr><th>操作 / 模型</th><th>输入 / 输出 / 思考</th><th>状态 / 耗时</th><th>估算 USD</th></tr></thead><tbody>${(t.usage?.calls||[]).map(c=>`<tr><td>${e(c.operation)}<br>${e(c.model)}</td><td>${c.usage.input??'未知'} / ${c.usage.output??'未知'} / ${c.usage.reasoning??'未知'}</td><td>${e(c.status)} / ${c.durationMs??'—'} ms</td><td>${c.estimatedUsd===null?'未知':`$${c.estimatedUsd.toFixed(6)}`}<br><small>${e(c.pricing?.basis||'无有效单价')}</small></td></tr>`).join('')}</tbody></table></div><p class="field-help">费用为已知用量估算；连接失败可能已产生上游费用，未知不等于免费。历史任务不会补算。${t.source?.visualCoverage?.cacheHits ? `本任务复用了 ${t.source.visualCoverage.cacheHits} 项图像分析，没有再次调用视觉模型。` : ''}</p><a href="#costs">查看全部成本</a></details>`;
    if(!t.report||t.design&&(t.design.waiting||t.status!=='completed')) return usage;
    const q=t.quality, s=t.qualitySummary;
    return `<section class="workspace-tools" id="quality-tools"><div class="page-heading"><h2>审核、追溯与执行</h2></div>${learningTrace(t,e)}${usage}
    <details class="panel qa-summary" data-persist="feedback"><summary>人工审核 · ${s.reviewed}/${s.total} 项已处理 · ${s.adopted} 项采纳</summary><p class="field-help">引用已定位不代表结论正确。采纳需填写依据；修改后采纳会保存原始生成稿和修订记录。用例中的假设需在审核说明中逐项澄清。</p>${batch(t)}${feedbackTargets(t).map(target=>{const f=q.feedback[target.id]||{status:'pending'};return `<details class="workspace-item" data-persist="feedback-${e(target.id)}"><summary>${e(target.id)} · ${e(target.title)} <span class="tag">${decisions[f.status]}</span></summary><form data-ws="feedback" data-id="${e(target.id)}"><label class="field-label">审核决定<select name="status">${options(decisions,f.status)}</select></label>${actor()}${errorFlag(t,target.id,f.status,f.falsePositive)}${field('note','采纳依据 / 澄清结论 / 驳回原因',f.note||'',false,true)}<details><summary>修订内容（选择“修改后采纳”时生效）</summary>${target.fields.map(k=>k==='steps'?target.value.steps.map((step,i)=>`<div class="workspace-step">${field(`action-${i}`,`步骤 ${i+1}`,step.action,false,true)}${field(`expected-${i}`,`预期 ${i+1}`,step.expected,false,true)}</div>`).join(''):field(`edit-${k}`,fieldNames[k],target.value[k],false,true)).join('')}</details>${button('保存审核')}</form></details>`;}).join('')}<details><summary>审核操作记录（${q.audit.length}）</summary>${q.audit.slice().reverse().map(a=>`<p>${e(a.time)} · ${e(a.actor)} · ${e(a.action)} · ${e(a.target||'')}：${e(a.note||'')}</p>`).join('')||'<p>暂无记录。</p>'}</details></details>
    ${t.kind!=='bugs'?(t.design&&t.kind==='cases'?'':requirements(t)):t.executions?`<section class="panel qa-summary"><h2>汇总范围 · ${t.executions.length} 个计划</h2>${reportLinks(t)}</section>`:`<section class="panel qa-summary"><h2>关联测试执行结果</h2><p class="field-help">仅可关联版本精确一致的计划。需人工核对项目与范围；保存的是此刻快照，后续执行更新需要重新关联。</p>${t.execution?`<p>已关联 <a class="text-button" href="#run/${t.execution.id}">查看执行计划</a> · ${e(t.execution.version)} · ${e(t.execution.environment)} · ${e(t.execution.build)} · 修订 ${t.execution.revision}；通过率 ${rate(t.executionSummary.passRate)} ${w.runs.some(r=>r.id===t.execution.id && r.revision!==t.execution.revision)?' · 执行结果已变化，请重新确认范围并更新快照':''}</p>`:''}${reportLinks(t)}<form data-ws="attach"><label class="field-label">执行计划<select name="runId" required><option value="">请选择执行计划</option>${w.runs.filter(r=>r.projectId===t.projectId && r.versionId===t.versionId && r.version===t.source.version).map(r=>`<option value="${r.id}" ${r.id===t.execution?.id?'selected':''}>${e(r.title)} · ${e(r.version)} · ${e(r.environment)} · ${e(r.build)}</option>`).join('')}</select></label>${actor()}<label class="checkbox-label"><input type="checkbox" name="confirmScope" required> 已确认该执行计划与此 BugList 属于同一项目和测试范围</label>${button('保存执行快照')}</form></section>`}
    ${t.publish.outOfDate?`<section class="panel qa-summary"><p>本地内容已更新，原飞书报告保留旧快照。可以导出最新版，或发布一份独立的新版本。</p><button class="button primary" data-ws-click="republish">发布独立修订版</button></section>`:''}</section>`;
  }
  function runs() {
    const scope = state.scope;
    const inVersion = item => !scope || (item.versionId === scope.version.id && item.projectId === scope.project.id);
    const sources = state.tasks.filter(t => inVersion(t) && t.kind === 'cases' && t.status === 'completed' && (t.designSummary?t.designSummary.eligible:t.qualitySummary.adoptedItems) && (!t.derivedFrom || t.id===state.fromId));
    const source = sources.find(t=>t.id===state.fromId) || (!state.fromId && sources.length===1 ? sources[0] : null);
    const previous = scope && w.runs.find(inVersion);
    const defaults=scope?.project.defaults||{};
    return `<div class="page-heading"><h1>测试执行</h1></div><section class="panel qa-summary"><h2>新建执行计划</h2>${sources.length?`<form data-ws="create-run"><label class="field-label">用例来源<select name="taskId" required><option value="">选择已采纳的用例集</option>${sources.map(t=>`<option value="${t.id}" ${source===t?'selected':''}>${e(t.title)} · ${t.designSummary?'纳入 '+t.designSummary.eligible+' 条，排除 '+(t.caseCount-t.designSummary.eligible)+' 条':t.qualitySummary.adoptedItems+' 条已采纳'} · ${t.id.slice(0,8)}</option>`).join('')}</select></label><div class="qa-field-grid"><label class="field-label">版本<input name="version" value="${e(scope?.version.name || source?.options?.version || '')}" ${scope || source?.projectId ? 'readonly' : ''} required></label>${field('environment','测试环境',defaults.environment||previous?.environment||'',true)}${field('build','构建号',defaults.build||previous?.build||'',true)}${field('owner','负责人',defaults.owner||state.login.user?.name||localStorage.getItem('qa-reviewer')||'',true)}</div>${button('创建执行计划')}</form>`:`<p>请先采纳需要执行的用例。 <a class="text-button" href="#cases">前往测试用例 →</a></p>`}</section><section class="panel qa-summary"><h2>执行计划</h2>${w.runs.filter(inVersion).map(r=>`<a class="workspace-run" href="#run/${r.id}"><strong>${e(r.title)} · ${e(r.version)}</strong><span>${e(r.environment)} · ${e(r.build)} · ${r.summary.planned} 条用例 · 通过 ${r.summary.passed} · 失败 ${r.summary.failed} · 阻塞 ${r.summary.blocked} · 未执行 ${r.summary.not_run}${r.defectInfo?.retest.length?' · 待复测 '+r.defectInfo.retest.length:''}</span></a>`).join('')||'<p>尚无执行计划。先到用例报告完成审核，再创建计划。</p>'}</section>`;
  }
  function runPage() {
    const r=w.run; if(!r) return '<p>正在读取执行计划…</p>';
    const s=r.summary;
    return `<div class="page-heading desk-heading"><div><h1>${e(r.title)}</h1><p>${e(r.version)} · ${e(r.environment)} / ${e(r.build)} · ${e(r.owner)}　通过率 ${rate(s.passRate)}</p></div>
    <a class="button secondary" href="#bugs/from/${r.id}">汇总报告 →</a></div>
    ${desk.panel()}
    ${defectPanel(r)}
    <details class="panel qa-summary"><summary>导出与需求追溯</summary>
    <div class="plan-links"><a href="#review/${r.taskId}">来源用例</a><a href="/api/runs/${r.id}/export?format=markdown">导出报告</a><a href="/api/runs/${r.id}/export">完整 JSON</a><a href="/api/runs/${r.id}/export?format=template">导入模板</a></div>
    <p>已确认需求 ${s.requirements} 项 · 需求覆盖率 ${rate(s.coverage)} · 通过率仅计通过和失败。</p></details>
    <details class="panel qa-summary" data-persist="import"><summary>批量导入 JSON / CSV</summary><p class="field-help">字段：caseId,status,actual,tester；可选 evidence,bugIds。状态使用 not_run / passed / failed / blocked / skipped。导入按用例 ID 更新，未包含的用例保持不变。先预览再提交，任意一行出错则整批拒绝。</p><form data-ws="import"><label class="field-label">格式<select name="format"><option value="json">JSON</option><option value="csv">CSV</option></select></label><label class="field-label">选择文件<input type="file" name="file" accept=".json,.csv"></label>${field('content','导入内容','',true,true)}${button('校验并预览')}</form>${w.preview?`<div class="workspace-item"><h3>预览 ${w.preview.rows.length} 条，尚未保存</h3>${w.preview.rows.map(row=>`<p>${e(row.caseId)} · ${statuses[row.status]} · ${e(row.actual)} · ${e(row.tester)}</p>`).join('')}<button class="button primary" data-ws-click="commit-import">确认导入以上结果</button></div>`:''}</details>
    <details class="panel qa-summary"><summary>执行变更记录（${r.history.length}）</summary>${r.history.slice().reverse().map(h=>`<p>${e(h.time)} · ${e(h.caseId)} · ${h.action==='create'?'创建并关联缺陷':h.action==='link'?'关联缺陷':statuses[h.before?.status||'not_run']+' → '+statuses[h.after.status]} · ${e((h.after.bugIds||[]).join('、'))} · ${e(h.after.tester)} · ${e(h.after.actual)}</p>`).join('')}</details>`;
  }
  function load(run) { w.runs=state.runs; w.run=run; w.preview=null; desk.load(); }
  function follow(task){
    if(task.next){
      if(task.next.existing){
        render();
        toast('审核已保存，已有后续记录。需要更新时可根据当前修订重新生成。');
        return;
      }
      toast(task.next.kind==='run'?'审核已保存，已创建执行计划':'审核已保存，正在打开用例任务');
      navigate((task.next.kind==='run'?'run/':'review/')+task.next.id);
    }else{render();toast(task.automationError?'审核已保存 · '+task.automationError:'审核已保存');}
  }
  async function saveQuality(input) { const updated=await api(`/tasks/${state.selected.id}/quality`,{method:'PATCH',body:JSON.stringify({...input,revision:state.selected.quality.revision})}); if(state.selected?.id!==updated.id)return; state.selected=updated; follow(updated); }
  document.addEventListener('submit', async event=>{
    const form=event.target;if(!form.dataset.ws) return;event.preventDefault();
    const submitButton=form.querySelector('[type=submit]');if(submitButton?.disabled)return;if(submitButton)submitButton.disabled=true;
    const d=Object.fromEntries(new FormData(form)), action=form.dataset.ws;
    if(d.actor)localStorage.setItem('qa-reviewer',d.actor);
    try {
      if(action==='create-run'){d.qualityRevision=state.tasks.find(t=>t.id===d.taskId)?.qualitySummary.revision;const r=await api('/runs',{method:'POST',body:JSON.stringify(d)});navigate(`run/${r.id}`);}
      else if(action==='import'){const p=await api(`/runs/${w.run.id}/import`,{method:'POST',body:JSON.stringify({revision:w.run.revision,format:d.format,content:d.content})});if(!form.isConnected)return;w.preview={...p,runId:w.run.id};render();toast('校验通过，请查看预览并确认导入');}
      else if(action==='attach'){const updated=await api(`/tasks/${state.selected.id}/execution`,{method:'POST',body:JSON.stringify({...d,confirmScope:d.confirmScope==='on',runRevision:w.runs.find(r=>r.id===d.runId)?.revision,revision:state.selected.quality.revision})});if(updated.id!==state.selected?.id)return;state.selected=updated;render();toast('执行快照已保存；导出或发布修订版可查看');}
      else { const input={...d,action,falsePositive:d.status==='dismissed'&&d.falsePositive==='on'};
        if(action==='batch-feedback')input.targetIds=new FormData(form).getAll('targetIds');
        if(action==='feedback') {input.targetId=form.dataset.id;if(d.status==='modified'){const t=feedbackTargets(state.selected).find(t=>t.id===input.targetId);input.patch=Object.fromEntries(t.fields.map(k=>[k,k==='steps'?t.value.steps.map((_,i)=>({action:d[`action-${i}`],expected:d[`expected-${i}`]})):d[`edit-${k}`]]));}}
        if(action==='requirement') input.requirementId=form.dataset.id||undefined;
        if(action==='baseline') input.complete=d.complete==='on';
        if(action==='links'){input.caseId=form.dataset.id;input.requirementIds=new FormData(form).getAll('requirementIds');}
        await saveQuality(input);
      }
    } catch(error){toast(error.message);} finally{if(submitButton)submitButton.disabled=false;}
  });
  document.addEventListener('change', event => {
    const el = event.target;
    if(el.name==='status'&&el.form?.dataset.ws){
      const flag=el.form.querySelector('[data-error-flag]');
      if(flag)flag.hidden=el.value!=='dismissed';
    }
    if(el.form?.dataset.ws==='batch-feedback'){
      const form=el.form, boxes=[...form.querySelectorAll('[name=targetIds]')], all=form.querySelector('[data-select-pending]');
      if(el===all) boxes.forEach(box=>box.checked=el.checked);
      const n=boxes.filter(box=>box.checked).length;
      all.checked=n===boxes.length;
      all.indeterminate=!!n && n<boxes.length;
      const submit=form.querySelector('[type=submit]');
      submit.disabled=!n;
      submit.textContent='保存审核 · '+n+' 项';
    }
    if (el.name !== 'taskId' || el.form?.dataset.ws !== 'create-run') return;
    const task = state.tasks.find(t => t.id === el.value);
    const version = el.form.elements.version;
    const previouslyBound = version.readOnly;
    version.readOnly = Boolean(state.scope || task?.versionId);
    if (version.readOnly) version.value = state.scope?.version.name || task.options.version;
    else if (previouslyBound) version.value = '';
  });
  document.addEventListener('change',async event=>{const el=event.target;if(el.type==='file'&&el.closest('[data-ws="import"]')){const file=el.files[0];if(!file)return;if(file.size>200000){toast('文件最多 200 KB，请拆分');return;}try{const f=el.closest('form');f.elements.content.value=await file.text();f.elements.format.value=file.name.toLowerCase().endsWith('.csv')?'csv':'json';}catch{toast('文件读取失败');}}});
  document.addEventListener('click',async event=>{const el=event.target.closest('[data-ws-click]');if(!el||el.disabled)return;el.disabled=true;try{
    if(el.dataset.wsClick==='commit-import'){const p=w.preview;if(!p||p.runId!==w.run.id)throw new Error('导入预览已过期，请重新校验');const updated=await api(`/runs/${p.runId}/results`,{method:'POST',body:JSON.stringify({revision:p.revision,rows:p.rows})});if(updated.id!==w.run?.id)return;w.run=updated;w.preview=null;render();toast('已批量保存执行结果');}
    if(el.dataset.wsClick==='republish'){
      const task=state.selected;
      if(task.stale&&!confirm('数据已更新，仍要根据这份历史快照发布独立修订版吗？'))return;
      const t=await api(`/tasks/${task.id}/republish`,{method:'POST',body:JSON.stringify({revision:task.quality.revision,allowStale:task.stale===true})});
      navigate(`review/${t.id}`);
    }
  }catch(error){toast(error.message);}finally{el.disabled=false;}});
  setInterval(async()=>{
    const r=w.run;
    if(!r||!state.scope?.project.defaults.autoSync||!document.querySelector('.desk')||document.hidden||document.querySelector('dialog[open],.desk [data-edited],details[data-persist=import][open]'))return;
    try {
      const updated=await api('/runs/'+r.id);
      if(w.run===r&&!document.querySelector('dialog[open],.desk [data-edited]')&&(updated.revision!==r.revision||updated.syncError!==r.syncError||updated.defectInfo.fetchedAt!==r.defectInfo.fetchedAt))redrawRun(updated);
    }catch(error){toast(error.message);}
  },20000);
  return { load, follow, restore:desk.restore, taskPanel, page: name=>name==='costs'?costs():name==='runs'?runs():name.startsWith('run/')?runPage():null };
}
