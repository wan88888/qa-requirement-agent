export function trail(state,task,run) {
  const {tasks,runs}=state;
  const report=task?.kind==='bugs'?task:null;
  const linked=report?.executions||[];
  const direct=report?.execution||linked[0];
  const plan=run||direct;
  let cases=task?.kind==='cases'?task:tasks.find(t=>plan&&plan.taskId===t.id);
  const review=task?.kind==='review'?task:tasks.find(t=>cases?.options?.reviewId===t.id);
  cases??=tasks.find(t=>review&&t.options?.reviewId===review.id&&!t.derivedFrom);
  const execution=plan||runs.find(r=>r.taskId===cases?.id);
  const last=report||tasks.find(t=>execution&&(t.runId===execution.id||t.plans?.some(p=>p.id===execution.id))&&!t.derivedFrom);
  const steps=[['需求评审',review,'home'],['测试用例',cases,review?'cases/from/'+review.id:'cases'],['测试执行',execution,cases?'runs/from/'+cases.id:'runs'],['版本报告',last,execution?'bugs/from/'+execution.id:'bugs']];
  if(linked.length>1)return `<div class="flow-track"><a href="#runs">汇总 ${linked.length} 个执行计划</a><span>›</span><strong>版本报告</strong></div>`;
  return `<nav class="flow-track" aria-label="测试流程">${steps.map(([name,item,path],i)=>{
    const current=item && item.id===(task||run)?.id;
    const done=item&&(i===2?item.summary?.executed===item.summary?.planned&&!!item.summary:item.status==='completed');
    return `<a class="${current?'current':done?'done':''}" href="#${item?(i===2?'run/':'review/')+item.id:path}" ${current?'aria-current="step"':''}><i>${done?'✓':i+1}</i>${name}</a>`;
  }).join('<span>›</span>')}</nav>`;
}
const pct=n=>n==null?'—':(n*100).toFixed(1)+'%';
export function rollup(s,e) {
  const cells=[['执行进度',s.executed+'/'+s.planned],['通过率',pct(s.passRate)],['去重通过率',pct(s.uniqueRate)],['复测通过率',pct(s.retestRate)],['关闭率',pct(s.closureRate)],['已确认需求关联覆盖',pct(s.coverage)]];
  return `<div class="rollup">${cells.map(([label,value])=>`<div><small>${label}</small><strong>${value}</strong></div>`).join('')}</div>
    <div class="roll-note">累计 ${s.attempts} 次执行 · 按用例集最新计划去重 ${s.unique} 条 · ${s.retested} 次复测${s.fetchedAt?' · 缺陷快照 '+e(new Date(s.fetchedAt).toLocaleString('zh-CN')):''}</div>
    ${s.alerts.length?`<div class="risk-note">${s.alerts.map(e).join('　·　')}</div>`:''}`;
}
export function planChooser(plans,d,e) {
  return `<div class="plan-chooser"><div class="desk-bar"><strong>执行范围 · ${d.selected.length} / ${plans.length}</strong>
  <button type="button" class="text-button" data-plan-all>${d.selected.length===plans.length?'仅 BugList':'全选计划'}</button></div>
  ${plans.map(r=>`<label class="checkbox-label"><input type="checkbox" data-plan="${r.id}" ${d.selected.includes(r.id)?'checked':''}>
  <span>${e(r.title)} · ${e(r.environment)} / ${e(r.build)} · 已执行 ${r.summary.executed}/${r.summary.planned}</span></label>`).join('')}
  ${d.selected.length?`<div id="release-preview" aria-live="polite"></div>
  <label class="checkbox-label"><input name="confirmScope" type="checkbox" required ${d.confirmScope?'checked':''}>已核对选中计划与 BugList 范围一致</label>`:''}</div>`;
}
