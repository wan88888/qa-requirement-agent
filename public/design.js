
const names={functional:'设计覆盖',consistent:'预期一致',complete:'完整性',boundary:'边界覆盖',exception:'异常覆盖'};
const kind={boundary:'边界',state:'状态',permission:'权限',normal:'正常',exception:'异常'};
const status={pending:'待回答',answered:'已回答',excluded:'已排除',deferred:'暂缓'};
const stageName={design_points:'测试点',test_cases:'用例',case_review:'语义复核',case_gap:'补缺',requirement_review:'需求评审'};
const button=(label,op,id='',primary=false)=>'<button type="button" class="'+(primary?'button primary':'text-button')+'" data-design="'+op+'" data-id="'+id+'">'+label+'</button>';
const checkbox=(label,name,value,on)=>'<label class="checkbox-label"><input type="checkbox" name="'+name+'" value="'+value+'" '+(on?'checked':'')+'>'+label+'</label>';
const memo=label=>'<input type="text" data-note aria-label="'+label+'" placeholder="'+label+'" maxlength="1200">';
export function designOptions(d,review=false,lock=false){
  const option=(k,title)=>checkbox(title,k,'1',d[k]).replace('type="checkbox"','data-design-option type="checkbox"'+(lock&&k==='enhanced'?' disabled':''));
  return '<div class="design-options">'+option('enhanced','增强检查')+(d.enhanced?
    '<div>'+option('aiReview','AI 复核首批 20 条')+option('autoGap','确认范围后自动补缺一次（最多 10 条）')+
    '<small>'+(review?'本次评审 1 次 · 后续':'')+'用例最多 '+(2+Number(!!d.aiReview)+Number(!!d.autoGap))+' 次文本请求，不含图像与手动重试</small></div>':'')+'</div>';
}
function questions(t,e){
  const list=t.design.questions;
  if(!list.length)return '';
  return '<details data-persist="questions" '+(t.checks.open?'open':'')+'><summary>需求澄清 · '+t.checks.open+' 待处理 / '+list.length+' 项</summary>'+list.map(q=>{
    const issue=t.report.issues?.find(x=>x.title===q.title||q.sources.some(s=>s.quote===x.quote));
    const prior=t.quality.feedback[issue?.id]?.note;
    const note=q.answer||(prior==='快捷确认'?'':prior)||'';
    return '<div class="design-row" data-box><strong>'+q.id+'　'+e(q.title)+'</strong> · '+status[q.status]+
      (q.blocking?' · 影响验收预期':'')+(q.sources.length?'':' · 暂无原文依据')+'<small>'+q.sources.map(s=>(t.kind==='review'?'<button type="button" class="text-button" data-evidence="'+e(s.blockId)+'">定位原文 ↗</button>':e(s.blockId))+'　'+e(s.quote)).join('<br>')+'</small>'+
      (q.actor?'<small>'+e(q.actor)+' · '+e(q.time)+'</small>':'')+
      '<div class="v-actions">'+q.choices.map((c,i)=>button(e(c),'choice',i)).join('')+'</div>'+
      '<input data-note maxlength="1200" aria-label="澄清决定" value="'+e(note)+'" placeholder="补充决定或排除理由">'+
      '<div class="v-actions">'+button('确认回答','answered',q.id,true)+button('暂缓','deferred',q.id)+button('排除','excluded',q.id)+
      (t.projectId?checkbox('回答同时记入本版本知识库','remember','1',false):'')+'</div></div>';
  }).join('')+'</details>';
}
function scope(t,e){
  const d=t.design,s=t.checks;
  if(!d.points.length)return '';
  const rest=t.quality.requirements.filter(r=>r.status!=='excluded'&&!d.points.some(p=>p.requirementId===r.id));
  return '<details data-persist="point-scope" data-box><summary>测试点 · '+d.points.length+(d.confirmed?' · 已纳入 '+d.points.filter(p=>p.status==='confirmed').length:' 待确认范围')+'</summary>'+
    '<small>勾选本轮范围，其余点将排除。设计覆盖只计已采纳且通过检查的用例。</small>'+
    d.points.map(p=>{
      const ids=t.report.cases.filter(c=>d.links[c.id]?.includes(p.id));
      return '<div class="design-row" data-kind="'+p.kind+'">'+checkbox(p.id+' · '+kind[p.kind]+'　'+e(p.title),'point',p.id,p.status!=='excluded')+
        '<small>'+e(t.quality.requirements.find(r=>r.id===p.requirementId)?.title)+' · '+e(p.blockId)+'　'+e(p.quote)+' → '+e(p.expected)+(p.visual?' · 视觉推断':'')+'</small>'+
        '<div class="v-actions">'+ids.map(c=>button(c.id,'jump',c.id)).join('')+
        (s.covered.includes(p.id)?'已覆盖':s.mapped.includes(p.id)?'有草稿':s.gaps.includes(p.id)?'可补缺':s.manual.includes(p.id)?'需核对':'已排除')+'</div></div>';
    }).join('')+
    (d.points.some(p=>p.visual)?checkbox('已核对所选视觉依据','visual','1',false):'')+
    (rest.length?checkbox('确认排除无测试点的规则 · '+rest.map(r=>e(r.title)).join('、'),'exclude','1',false):'')+
    (d.generated?'<details data-box><summary>从原文补充测试点</summary><select data-block aria-label="原文位置">'+
      t.source.blocks.map(b=>'<option value="'+e(b.id)+'">'+e(b.id+' · '+b.text.slice(0,75))+'</option>').join('')+'</select>'+
      '<textarea data-quote aria-label="逐字引文">'+e(t.source.blocks[0].text)+'</textarea>'+
      '<input data-title placeholder="测试点名称"><input data-expected placeholder="可验证的预期">'+
      '<select data-type aria-label="测试点类型">'+Object.entries(kind).map(([k,label])=>'<option value="'+k+'">'+label+'</option>').join('')+'</select>'+
      button('添加到待确认范围','add-point')+'</details>':'')+
    memo('范围确认依据')+'<div class="v-actions">'+button(d.confirmed?'更新范围':'确认范围','scope','',true)+
    (t.options.autoGap&&!d.autoTried?'如有缺口，将调用一次模型':'')+'</div></details>';
}
function batches(t,e){
  const s=t.checks,d=t.design;
  const batch=(gap,ids,max,label)=>{
    if(!ids.length)return '';
    return '<details data-box><summary>'+label+' · '+ids.length+'</summary>'+ids.map((id,i)=>{
      const x=(gap?d.points:t.report.cases).find(x=>x.id===id);
      return checkbox(id+'　'+e(x.title),'batch',id,i<max);
    }).join('')+(max?button((gap?'补齐所选缺口':'复核所选用例')+' · 1 次请求',gap?'gap':'ai','',true):'已达用例上限')+
    (gap?'':memo('未复评项的人工核查依据')+button('已人工核查，跳过所选 AI 复核','waive'))+'</details>';
  };
  return batch(true,s.gaps,Math.min(10,80-t.report.cases.length),'待补测试点')+
    batch(false,s.missing,20,'AI 未复评')+
    (s.manual.length&&d.confirmed?'<small>需人工核对 '+s.manual.join('、')+'</small>':'');
}
export function designPanel(t,e){
  const s=t.checks,d=t.design;
  if(!d||!s)return '';
  if(t.status!=='completed')return '<div class="v-resume">'+e(t.stage)+'…</div>';
  const metrics=Object.entries(s.metrics).map(([k,v])=>button('<small>'+names[k]+'</small><b>'+(v.partial?'待确认':!v.total?(['exception','boundary'].includes(k)?'不适用':'未评测'):v.num+' / '+v.total)+'</b>','metric',k)).join('');
  const active=t.report.cases?.filter(c=>t.quality.feedback[c.id]?.status!=='dismissed').length||0;
  const labels={completed:'完成',failed:'失败',stale:'过期',interrupted:'中断',partial:'部分完成'};
  return '<section class="panel qa-summary design"><fieldset '+(t.derivedFrom?'disabled':'')+'>'+
    (d.error?'<p class="risk-note">'+e(d.error)+'</p>':'')+
    (d.generated?'<div class="v-head"><strong>测试点设计覆盖</strong><div class="v-actions">'+
      (s.blocked.length?button(s.blocked.length+' 条待解决 · '+s.blocked[0],'blocked',s.blocked[0]):'无阻塞冲突')+
      '　'+s.gaps.length+' 个缺口 · 一致性未评 '+(active-s.metrics.consistent.total)+' 条</div></div><div class="design-metrics">'+metrics+'</div>':'')+
    (d.generated?'<div class="v-actions">'+['冲突','需核实','未评估','依据充分'].map(k=>{
      const rows=s.queue.filter(x=>x.level===k);
      return rows.length?button(k+' '+rows.length,'queue',k):'';
    }).join('')+'</div>':'')+
    questions(t,e)+scope(t,e)+(d.generated?batches(t,e):'')+
    (d.waiting&&!d.questions.some(q=>q.blocking&&['pending','deferred'].includes(q.status))?
      button('继续生成 · 最多 '+((d.points.length?1:2)+Number(t.options.aiReview)+Number(t.options.autoGap))+' 次请求','resume','',true):'')+
    (d.partial?'<small>来源未完整解析，仅显示已检查数量。</small>':'')+
    (d.gapNotes||[]).map(n=>'<small>'+e(n)+'</small>').join('')+
    (t.designGate?'<small>'+e(t.designGate)+'</small>':'')+
    (d.generated?'<details><summary>生成摘要与限制</summary><p>'+e(t.report.summary)+'</p>'+t.report.limitations.map(l=>'<small>'+e(l)+'</small>').join('')+'</details>':'')+
    '<details><summary>阶段记录 · '+t.usage.calls.length+' 次调用</summary>'+d.stages.map(a=>'<small>'+stageName[a.name]+' · '+e(a.model)+' · '+labels[a.state]+' · '+e(a.startedAt)+'</small>').join('')+'</details></fieldset></section>';
}
export function findings(t,c,e){
  if(!t.design)return '';
  const d=t.design,rows=t.checks.findings.filter(f=>f.caseId===c.id);
  const links=d.points.filter(p=>p.quote===c.quote&&p.status!=='excluded');
  const h=d.judgements[c.id];
  return '<div class="findings">'+rows.map(f=>'<div class="design-row" data-box><strong class="'+(f.block&&!f.decision?'risk-note':'')+'">'+(({ai:'AI 复核',second:'独立复核',memory:'项目经验'})[f.origin]||'本地检查')+' · '+e(f.reason)+'</strong>'+
    '<small>'+e(f.evidence)+'</small>'+(f.decision?'<small>已核实 · '+e(f.decision.note)+'</small>':t.derivedFrom?'':(
      (f.patch?'<p>'+e(c.steps[f.patch.stepIndex].expected)+' → <b>'+e(f.patch.expected)+'</b></p>'+button('应用建议，保留待审','patch',f.id,true):'')+
      (!['EMPTY','WRONG_POINT','RANGE_OUTCOME_CONFLICT','EXPLICIT_CONFLICT','UNLINKED'].includes(f.code)?memo('核实说明')+button('已核实并忽略','dismiss',f.id):'')))+'</div>').join('')+
    (h&&!t.checks.unknown.includes(c.id)&&h.verdict==='match'&&!t.checks.conflicts.includes(c.id)?'<small>AI 复核 · '+e(h.reason)+'</small>':'')+
    (links.length?'<details data-box><summary>关联测试点 · '+(d.links[c.id]||[]).join('、')+'</summary>'+
      links.map(p=>checkbox(e(p.title),'point',p.id,d.links[c.id]?.includes(p.id))).join('')+(t.derivedFrom?'':button('更新关联','map',c.id))+'</details>':'')+'</div>';
}
export function bindDesign({state,api,desk,workspace,schedulePoll,toast}){
  let busy=false;
  document.addEventListener('change',ev=>{
    const el=ev.target;
    if(el.matches('[data-block]'))el.closest('[data-box]').querySelector('[data-quote]').value=state.selected.source.blocks.find(b=>b.id===el.value).text;
  });
  document.addEventListener('click',async ev=>{
    const el=ev.target.closest('[data-design]'),t=state.selected;
    if(!el||!t?.design||busy)return;
    const op=el.dataset.design,id=el.dataset.id;
    const box=el.closest('[data-box]'),note=box?.querySelector('[data-note]')?.value.trim();
    const checked=name=>[...box.querySelectorAll('input[name="'+name+'"]:checked')].map(i=>i.value);
    if(op==='choice'){box.querySelector('[data-note]').value=el.textContent;return;}
    if(op==='jump')return desk.pick(id);
    if(op==='queue'){
      const items=t.checks.queue.filter(x=>x.level===id).map(x=>x.id);
      return desk.pick(items[0],items);
    }
    if(op==='blocked')return desk.pick(id,t.checks.blocked);
    if(op==='metric'){
      if(['consistent','complete'].includes(id)){
        const ids=t.checks.findings.filter(f=>t.quality.feedback[f.caseId]?.status!=='dismissed'&&!f.decision&&(id==='complete'?f.code==='EMPTY':f.code!=='EMPTY')).map(f=>f.caseId);
        if(!ids.length)return toast('该项暂无已识别问题');
        return desk.pick(ids[0],ids);
      }
      const section=document.querySelector('[data-persist="point-scope"]');
      section.open=true;
      for(const row of section.querySelectorAll('[data-kind]'))row.hidden=id!=='functional'&&row.dataset.kind!==id;
      const scopeButton=section.querySelector('[data-design="scope"]');
      scopeButton.disabled=id!=='functional';
      if(scopeButton.disabled)toast('仅显示所选类型。点击设计覆盖可恢复完整范围。');
      section.ontoggle=()=>{if(!section.open)scopeButton.disabled=false;if(!section.open)for(const row of section.querySelectorAll('[data-kind]'))row.hidden=false;};
      section.scrollIntoView({block:'center'});return;
    }
    let body={revision:t.quality.revision,note},url='/quality';
    if(op==='add-point'){
      const value=k=>box.querySelector('[data-'+k+']').value;
      Object.assign(body,{action:op,blockId:value('block'),quote:value('quote'),title:value('title'),expected:value('expected'),kind:value('type')});
    }else if(op in status){
      const q=t.design.questions.find(q=>q.id===id);
      if(t.design.generated&&!confirm('变更澄清决定会将已采纳用例退回待审，并要求重新确认范围。继续吗？'))return;
      Object.assign(body,{action:'answer-question',questionId:id,status:op});
      if(op==='answered'&&checked('remember').length)body.lesson={title:q.title,content:note,versionId:t.versionId};
    }else if(op==='scope')Object.assign(body,{action:'confirm-points',pointIds:checked('point'),verifyVisual:!!checked('visual').length,excludeUnlinked:!!checked('exclude').length});
    else if(op==='patch'||op==='dismiss')Object.assign(body,{action:op==='patch'?'apply-suggestion':'dismiss-finding',findingId:id});
    else if(op==='map')Object.assign(body,{action:'map-points',caseId:id,pointIds:checked('point')});
    else if(op==='waive')Object.assign(body,{action:'waive-review',caseIds:checked('batch')});
    else {
      url=op==='resume'?'/design/resume':'/design/run';
      if(op==='ai')Object.assign(body,{stage:'case_review',caseIds:checked('batch')});
      if(op==='gap')Object.assign(body,{stage:'case_gap',pointIds:checked('batch')});
    }
    busy=true;el.disabled=true;
    try{
      const data=await api('/tasks/'+t.id+url,{method:url==='/quality'?'PATCH':'POST',headers:{'Idempotency-Key':crypto.randomUUID()},body:JSON.stringify(body)});
      if(state.selected?.id!==t.id)return;
      state.selected=data;
      if(data.status==='completed'){
        if(op==='patch'||op==='dismiss'){
          const next=data.checks.blocked[0];
          if(next&&next!==t.checks.findings.find(x=>x.id===id)?.caseId)desk.pick(next,data.checks.blocked);
        }
        workspace.follow(data);
      }
      else {desk.refresh();schedulePoll();}
    }catch(err){toast(err.message);}
    finally{busy=false;el.disabled=false;}
  });
}
