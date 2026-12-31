// The URL is canonicalized by the server. Never join on title or version name.
export function groupRequirements(tasks,runs) {
  const groups=new Map(),suites=new Map(),byRun=new Map();
  for(const t of tasks){
    if(t.derivedFrom||t.sourceType!=='feishu'||!t.sourceUrl||!['review','cases'].includes(t.kind))continue;
    const key=JSON.stringify([t.projectId,t.versionId,t.sourceUrl]);
    const g=groups.get(key)||{projectId:t.projectId,versionId:t.versionId,key,title:t.title,url:t.sourceUrl,reviews:[],suites:[],runs:[],reports:[]};
    groups.set(key,g);
    if(t.kind==='review')g.reviews.push(t);
    else {g.suites.push(t);suites.set(t.id,g);}
  }
  for(const r of runs){
    const g=suites.get(r.taskId);
    if(g&&r.projectId===g.projectId&&r.versionId===g.versionId){g.runs.push(r);byRun.set(r.id,g);}
  }
  for(const t of tasks.filter(t=>t.kind==='bugs'&&!t.derivedFrom)){
    const matches=new Set([t.runId,...(t.plans||[]).map(p=>p.id)].map(id=>byRun.get(id)).filter(Boolean));
    for(const g of matches)if(t.projectId===g.projectId&&t.versionId===g.versionId)g.reports.push(t);
  }
  return [...groups.values()];
}
const done=t=>t.status==='completed';
export function nextAction(g){
  const review=g.reviews[0],suite=g.suites[0];
  const run=g.runs.find(r=>r.taskId===suite?.id);
  const retest=g.runs.find(r=>r.defectInfo.retest.length);
  if(retest)return ['待复测','run/'+retest.id,'retest'];
  if(review&&!done(review))return [review.status==='failed'?'查看原因':'评审中','review/'+review.id];
  if(review?.designSummary?.open)return ['处理澄清','review/'+review.id];
  if(review?.qualitySummary.pendingItems)return ['审核意见','review/'+review.id];
  if(review&&(!suite||suite.createdAt<review.createdAt||suite.options?.reviewId===review.id&&suite.options.reviewRevision!==review.qualitySummary.revision))return ['生成用例','cases/from/'+review.id];
  if(!suite)return [];
  if(!done(suite))return [suite.status==='failed'?'查看原因':'生成中','review/'+suite.id];
  if(suite.designSummary&&(suite.designSummary.pending||suite.designSummary.blocked||suite.designSummary.waiting||suite.designSummary.open))return ['处理增强检查','review/'+suite.id];
  if(suite.qualitySummary.pendingItems||!suite.qualitySummary.adoptedItems)return ['审核用例','review/'+suite.id];
  if(!run||run.qualityRevision!==suite.qualitySummary.revision)return ['创建计划','runs/from/'+suite.id];
  const active=g.runs.find(r=>r.taskId===suite.id&&(r.summary.not_run||r.summary.blocked||r.summary.failed||r.defectInfo.pendingReview?.length));
  if(active)return ['继续执行','run/'+active.id];
  const report=g.reports.find(t=>done(t)&&(t.runId===run.id||t.plans?.some(p=>p.id===run.id)));
  if(!report)return ['生成报告','bugs/from/'+run.id];
  return [(report.plans?.find(p=>p.id===run.id)?.revision??report.runRevision)===run.revision?'查看报告':'更新快照','review/'+report.id];
}
export function resumeKey(scope){return 'qa-last:'+scope.project.id+'/'+scope.version.id;}
export function center(state,e,date) {
  const groups=groupRequirements(state.tasks,state.runs);
  const activity=(item,type,label)=>'<a href="#'+type+'/'+item.id+'">'+e(label)+'</a>';
  const rows=groups.map((g,i)=>{
    const [label,path,focus]=nextAction(g);
    const r=g.runs.find(x=>x.taskId===g.suites[0]?.id);
    const base=state.tasks.find(t=>done(t)&&(g.reviews.includes(t)||g.suites.includes(t)));
    const track=(name,items,fn,isRun=false)=>'<div><small>'+name+'</small>'+ (items.map(x=>activity(x,isRun?'run':'review',fn(x))).join('')||'—')+'</div>';
    const status=t=>!done(t)?t.stage:date(t.createdAt)+' · '+(t.qualitySummary.pendingItems?t.qualitySummary.pendingItems+' 待审':'已处理');
    return `<article class="req-row"><details data-persist="req-${base?.id||i}"><summary><span>${e(base?.title||g.title)}</span><small>${g.reviews.length} 次评审　${g.suites[0]?.caseCount||0} 条用例　${r?'执行 '+r.summary.executed+'/'+r.summary.planned:'本轮暂无计划'}</small></summary>
      <div class="req-stages">${track('评审',g.reviews,status)}${track('用例',g.suites,status)}
      ${track('计划与缺陷',g.runs,r=>r.build+' · '+r.defectInfo.linked+' 关联 / '+r.defectInfo.retest.length+' 待复测',true)}
      ${track('关联版本报告',g.reports,t=>date(t.createdAt)+' · '+(done(t)?'查看':'任务详情'))}</div>
      <div class="v-actions"><a href="${e(g.url)}" target="_blank" rel="noreferrer">飞书原文 ↗</a>
      ${base?`<button data-compare="${base.id}">${base.hasVisuals?'检查正文与图像':'检查正文变化'}</button><button data-again="${base.id}">重新评审</button>`:''}</div>
      <div data-impact aria-live="polite"></div></details>
      <a class="text-button" ${focus?'data-focus-list="'+focus+'"':''} href="#${path}">${label} →</a></article>`;
  });
  return `<section class="panel req-list"><h2>版本需求 <span class="count-tag">${groups.length}</span></h2>${rows.join('')||'<p class="v-hint">从飞书文档发起评审，或直接生成用例。关联记录会汇总在这里。</p>'}</section>`;
}
export function resume(state,e){
  const last=localStorage.getItem(resumeKey(state.scope));
  const r=state.runs.find(x=>'run/'+x.id===last),t=state.tasks.find(x=>'review/'+x.id===last);
  if(!r&&!t)return '';
  const progress=r?r.summary.executed+'/'+r.summary.planned+' 已执行':t.stage;
  const bar=r?'<progress value="'+r.summary.executed+'" max="'+r.summary.planned+'"></progress>':'';
  return `<section class="v-resume"><div><small>上次工作 · ${e(progress)}</small><strong>${e((r||t).title)}</strong>${bar}</div><a class="button secondary" href="#${last}">${r?'继续执行':'继续查看'} →</a></section>`;
}
export function connectCenter({api,e,state,again}){
  document.addEventListener('click',async ev=>{
    const btn=ev.target.closest('[data-compare],[data-again]');
    if(!btn)return;
    if(btn.dataset.again)return again(state.tasks.find(t=>t.id===btn.dataset.again));
    const output=btn.closest('details').querySelector('[data-impact]');
    const includeVisuals=!!state.tasks.find(t=>t.id===btn.dataset.compare)?.hasVisuals;
    btn.disabled=true;output.textContent=includeVisuals?'正在比对正文及图片、画板，不调用模型…':'正在只读检查飞书正文…';
    try{
      const d=await api('/tasks/'+btn.dataset.compare+'/compare',{method:'POST',body:JSON.stringify({includeVisuals})});
      output.innerHTML=(d.changed||d.affected.length?`<p>${d.changed?'新增 '+d.addedCount+' 行待核对设计 · 删除 '+d.removedCount+' 行':'与最近快照正文一致，早期用例依据已变化'} · ${d.affected.length} 条用例需复核</p>
        ${d.affected.map(c=>`<a href="#review/${c.taskId}" data-case-jump="${c.id}">${c.id} · ${e(c.title)} ↗</a>`).join(' ')}
        <details><summary>查看差异（各最多 50 行）</summary>${d.removed.map(s=>'<p class="risk-note">− '+e(s)+'</p>').join('')}${d.added.map(s=>'<p>＋ '+e(s)+'</p>').join('')}</details>`:'与最近快照正文一致。')+(d.visual?'<small>图片和画板变化 '+d.visual.changed.length+' 项 · 无法比对 '+d.visual.unknown.length+' 项。请重新核实受影响范围。</small>':'<small>仅对比正文，图像内容未核对。</small>');
    }catch(err){output.textContent=err.message;}finally{btn.disabled=false;}
  });
}
