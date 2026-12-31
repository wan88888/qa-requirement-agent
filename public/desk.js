import {findings} from './design.js';
const labels={pending:'待审核',accepted:'已采纳',dismissed:'不采纳',modified:'修改后采纳'};
const decision=(task,id)=>task.quality.feedback[id]?.status||'pending';
const origin=c=>c.gap?'缺口补齐':c.manual?'手动编辑':c.reusedFrom?'历史复用':'AI 新增';
export function filterCases(task,v){
  return task.report.cases.filter(c=>(!v.ids||v.ids.includes(c.id))&&(!v.module||v.module===c.module)&&(!v.priority||v.priority===c.priority)&&
    (!v.status||v.status===decision(task,c.id))&&(!v.origin||(v.origin==='建议回归'?c.regression:v.origin===origin(c))));
}
export function createDesk({state,e,render,toast,api,follow}){
  const $=s=>document.querySelector(s);
  const task=()=>state.selected;
  let v={},busy=false;
  const key=()=> 'qa-suite:'+task().id;
  const read=k=>{try{return JSON.parse(sessionStorage.getItem(k))||{};}catch{return {};}};
  function load(){
    v={};if(!task())return;
    v=read(key());
    const jump=sessionStorage.getItem('qa-jump:'+task().id);
    if(jump){v={id:jump};sessionStorage.removeItem('qa-jump:'+task().id);}
  }
  const remember=()=>sessionStorage.setItem(key(),JSON.stringify({...v,full:false}));
  const btn=(label,cmd,id='',css='text-button')=>`<button type="button" class="${css}" data-desk-op="${cmd}" data-ref="${e(id)}">${label}</button>`;
  function undo(t){
    return t.quality.undo?.revision===t.quality.revision&&!t.derivedFrom?btn('撤销上次审核','undo'):'';
  }
  function controls(t,c){
    const f=t.quality.feedback[c.id],review=t.kind==='review';
    if(t.derivedFrom)return '<small>发布修订快照 · '+labels[decision(t,c.id)]+'</small>';
    return `<div class="v-feedback"><div class="v-actions">
      ${btn(review?'采纳':'采纳并下一条','accepted',c.id,'button primary')}
      ${review?btn('修改','modified',c.id):''}
      ${btn('不采纳','dismissed',c.id)}${review?btn('标记误报','falsePositive',c.id):''}
      ${f&&f.status!=='pending'?btn('退回待审','pending',c.id):''}
      </div><small>${f?.falsePositive?'已标记误报':labels[decision(t,c.id)]}${f?.note?' · '+e(f.note):''}</small>
      <div data-reason></div></div>`;
  }
  function reason(t,c,op){
    const accept=op==='accepted',edit=op==='modified',error=op==='falsePositive';
    const presets=accept?['已核对需求原文','符合已确认业务规则']:edit?['补充边界条件','修正业务预期']:error?['原文已有说明','与实际规则不符']:['超出本次范围','与现有项重复'];
    const fields={title:'标题',description:'问题描述',impact:'影响',suggestion:'建议'};
    return `<form class="v-reason" data-review-op="${op}" data-ref="${c.id}">
      ${edit?Object.entries(fields).map(([k,label])=>input(k,label,c[k],k!=='title')).join(''):''}
      <div class="v-actions">${presets.map(s=>btn(s,'preset',s,'v-chip')).join('')}</div>
      <label>${accept||edit?'审核依据':'不采纳原因'}<input name="note" maxlength="2400" required></label>
      ${t.projectId&&!t.derivedFrom&&t.mode==='live'?`<label class="checkbox-label"><input name="remember" type="checkbox">同时记入项目知识库</label>
      <div data-lesson hidden>${input('lessonTitle','知识标题',c.title,false,false)}
      ${input('lessonContent','经验内容（确认后用于后续模型请求）','',true,false)}
      <select name="versionId" aria-label="经验范围"><option value="">全项目</option><option value="${t.versionId}">仅当前版本</option></select></div>`:''}
      <div class="v-actions"><button class="button primary" type="submit">确认${error?'误报':edit?'修改并采纳':accept?'采纳':'不采纳'}</button>${btn('取消','cancel')}</div></form>`;
  }
  function input(name,label,value='',area=false,required=true){
    return `<label>${label}${area?`<textarea name="${name}" rows="2" maxlength="${name==='lessonContent'?1200:2400}" ${required?'required':''}>${e(value)}</textarea>`:`<input name="${name}" maxlength="180" ${required?'required':''} value="${e(value)}">`}</label>`;
  }
  function suite(t){
    const all=t.report.cases,list=filterCases(t,v);
    const item=list.find(c=>c.id===v.id)||list.find(c=>t.checks?.blocked.includes(c.id))||list[0];
    v.id=item?.id;
    const modules=[...new Set(all.map(c=>c.module))];
    const select=(k,title,values)=>`<select data-suite-filter="${k}" aria-label="${title}"><option value="">${title}</option>${values.map(x=>`<option value="${e(x)}" ${v[k]===x?'selected':''}>${e(labels[x]||x)}</option>`).join('')}</select>`;
    const rows=modules.map(m=>{
      const sub=list.filter(c=>c.module===m);
      if(!sub.length)return '';
      return `<details open><summary>${e(m)} · ${sub.length}</summary>${sub.map(c=>`<button type="button" class="v-case ${item.id===c.id?'picked':''}" data-desk-op="pick" data-ref="${c.id}"><small>${c.id} · ${c.priority} · ${labels[decision(t,c.id)]}${t.checks?.blocked.includes(c.id)?' · 待核实':''}</small>${e(c.title)}</button>`).join('')}</details>`;
    }).join('');
    const pending=list.filter(c=>decision(t,c.id)==='pending');
    const canEdit=!t.derivedFrom&&item&&decision(t,item.id)==='pending';
    return `<section class="panel v-suite ${v.full?'v-full':''}">
      <div class="v-head"><h2>用例工作台 <small>${all.length-t.qualitySummary.pendingItems} / ${all.length} 已审</small></h2>
      <div class="v-actions">${undo(t)}${t.derivedFrom?'':btn('＋ 新增用例','add')}${btn(v.full?'退出专注':'全屏专注','full')}</div></div>
      <div class="v-actions v-filters">${select('module','全部模块',modules)}${select('priority','优先级',['P0','P1','P2'])}
      ${select('status','审核状态',Object.keys(labels))}${select('origin','全部来源',['AI 新增','缺口补齐','历史复用','建议回归','手动编辑'])}
      ${v.ids?'检查结果 · '+list.length:''}${btn('清空筛选','reset')}${pending.length&&!t.derivedFrom?btn('批量审核 · '+pending.length,'batch'):''}</div>
      ${item?`<div class="v-cols"><aside>${rows}</aside>
        <article><div class="v-actions"><span class="priority ${item.priority.toLowerCase()}">${item.priority}</span><small>${item.id} · ${e(item.category)} · ${origin(item)}${item.regression?' · 建议回归':''}</small></div>
        <h3>${e(item.title)}</h3><div class="v-actions">${canEdit?btn('编辑','edit',item.id):''}${t.derivedFrom?'':btn('复制','copy',item.id)}${canEdit?btn('删除草稿','delete',item.id):''}</div>
        <h4>前置条件</h4><p>${e(item.preconditions)||'无'}</p><h4>步骤与预期</h4>
        ${item.steps.map((s,i)=>`<div class="v-step"><strong>${i+1}. ${e(s.action)}</strong><p>${e(s.expected)}</p></div>`).join('')}
        ${item.assumptions.map(a=>'<p class="risk-note">'+e(a)+'</p>').join('')}</article>
        <section><h4>审核与追溯</h4>${findings(t,item,e)}${controls(t,item)}
        <h4>需求依据</h4><p>${e(item.quote)||'缺少原文依据'}</p><small>${e(item.location)}${item.evidence!=='text'?' · 请核实':''}</small>
        ${(t.quality.links[item.id]||[]).map(id=>'<p>'+e(t.quality.requirements.find(r=>r.id===id)?.title)+'</p>').join('')}
        ${t.options?.reviewId?'<p><a href="#review/'+t.options.reviewId+'">来源评审 ↗</a></p>':''}
        ${item.reusedFrom?'<p><a href="#review/'+item.reusedFrom.taskId+'" data-case-jump="'+item.reusedFrom.target+'">历史用例 '+item.reusedFrom.target+' ↗</a></p>':''}</section></div>`:'<p>没有匹配的用例，请调整筛选。</p>'}
      </section>`;
  }
  function restore(){
    const chosen=$('.v-case.picked');
    if(chosen)chosen.parentElement.parentElement.scrollTop=chosen.offsetTop-95;
  }
  async function save(body,modal){
    if(busy)throw Error('正在保存，请稍候');
    const t=task();
    busy=true;
    try{
      const data=await api('/tasks/'+t.id+'/quality',{method:'PATCH',body:JSON.stringify({actor:state.login.user?.name||'审核员',revision:t.quality.revision,...body})});
      if(modal){if(modal.storageKey)sessionStorage.removeItem(modal.storageKey);modal.close();}
      if(task()?.id!==t.id)return;
      const all=t.report.cases?filterCases(t,v):t.report.issues||[];
      const i=all.findIndex(c=>c.id===body.targetId);
      const next=[...all.slice(i+1),...all.slice(0,i)].find(c=>decision(data,c.id)==='pending');
      state.selected=data;
      if(body.action==='add-case')v={id:data.report.cases.at(-1).id,full:v.full};
      else if(body.action==='edit-case')v={id:body.targetId,full:v.full};
      else if(body.action==='feedback'&&next&&body.status!=='pending')v.id=next.id;
      else if(body.action==='undo')v={id:t.quality.undo.previous[0].id,full:v.full};
      remember();
      follow(data);
      if(data.next&&!data.next.existing)return;
      if(!data.automationError&&body.action!=='feedback')toast(body.action==='undo'?'已撤销上次审核，已有计划与发布内容不变':'已保存');
      if(t.kind==='review'){
        const cards=[...document.querySelectorAll('[data-issue]')];
        const current=cards.find(c=>c.dataset.issue===body.targetId);
        const pending=cards.filter(c=>decision(data,c.dataset.issue)==='pending');
        const target=body.action==='undo'?cards.find(c=>c.dataset.issue===v.id):pending.find(c=>current&&cards.indexOf(c)>cards.indexOf(current))||pending[0]||current;
        if(target){target.open=true;target.scrollIntoView({block:'start'});}
      }
    }finally{busy=false;}
  }
  function dialog(title,content,submit){
    const modal=document.createElement('dialog');
    modal.className='defect-dialog qa-summary v-dialog';
    modal.innerHTML=`<div class="v-head"><h2>${title}</h2>${btn('关闭','close')}</div><form>${content}<p role="alert"></p><button type="submit" class="button primary">确认保存</button></form>`;
    document.querySelector('main').append(modal);
    modal.onclose=()=>modal.remove();
    modal.querySelector('form').onsubmit=async ev=>{
      ev.preventDefault();
      try{await submit(ev.currentTarget,modal);}catch(error){modal.querySelector('[role=alert]').textContent=error.message;}
    };
    modal.showModal();return modal;
  }
  const step=s=>`<div class="v-edit-step">${input('action','步骤',s?.action,true)}${input('expected','预期',s?.expected,true)}${btn('移除','remove-step')}</div>`;
  function edit(t,c,op){
    const k='qa-case-edit:'+t.id+':'+op+':'+(c?.id||'');
    const cached=read(k);
    const initial={...c,title:op==='copy'?(c.title+' 副本').slice(0,180):c?.title,module:c?.module||v.module,category:c?.category||'功能',priority:c?.priority||'P1'};
    const d=cached.draft||initial;
    function parse(form){
      const values=Object.fromEntries(new FormData(form));
      const {title,module,category,priority,preconditions,quote,assumptions}=values;
      const steps=[...form.querySelectorAll('.v-edit-step')].map(el=>({action:el.querySelector('[name=action]').value,expected:el.querySelector('[name=expected]').value}));
      return {title,module,category,priority,preconditions,quote,assumptions:assumptions.split('\n').filter(Boolean),steps};
    }
    const stale=cached.draft&&cached.revision!==t.quality.revision;
    const modal=dialog(op==='edit'?'编辑用例':op==='copy'?'复制用例':'新增用例',`
      <small data-draft>${stale?'原任务已有新修订，请对照后再保存':cached.draft?'已恢复本标签页草稿':'编辑时自动暂存到本标签页'}</small>
      ${input('title','标题',d.title)}<div class="qa-field-grid">${input('module','模块',d.module)}${input('category','类型',d.category)}
      <label>优先级<select name="priority">${['P0','P1','P2'].map(p=>`<option ${d.priority===p?'selected':''}>${p}</option>`).join('')}</select></label></div>
      ${input('preconditions','前置条件',d.preconditions,true,false)}
      <div data-steps>${(d.steps||[{}]).map(step).join('')}</div>${btn('＋ 添加步骤','step')}
      ${input('quote','需求原句',d.quote,true,false)}${input('assumptions','待澄清项（每行一条）',d.assumptions?.join('\n'),true,false)}
      ${op==='edit'?'<small>保存后请重新核对关联需求，已有计划保持不变。</small>':''}
      ${btn('放弃暂存','discard')}`,(form,m)=>{
        const draft=parse(form);
        if(!draft.steps.length||draft.steps.length>15)throw Error('请填写 1–15 个步骤');
        if(stale&&!confirm('确认已对照新修订，使用当前草稿？'))return;
        return save({action:op==='edit'?'edit-case':'add-case',targetId:op==='edit'?c.id:undefined,draft},m);
      });
    modal.storageKey=k;
    modal.oninput=()=>{
      try{sessionStorage.setItem(k,JSON.stringify({revision:t.quality.revision,draft:parse(modal.querySelector('form'))}));modal.querySelector('[data-draft]').textContent='草稿已暂存 · 本标签页';}
      catch{modal.querySelector('[data-draft]').textContent='暂存失败，请及时保存';}
    };
  }
  document.addEventListener('change',ev=>{
    const el=ev.target;
    if(el.hasAttribute('data-suite-filter')){v[el.dataset.suiteFilter]=el.value;v.id=null;remember();render();}
    if(el.name==='remember'&&el.form?.hasAttribute('data-review-op')){
      el.form.querySelector('[data-lesson]').hidden=!el.checked;
      const a=el.form.elements;
      a.lessonContent.required=a.lessonTitle.required=el.checked;
      if(el.checked&&!a.lessonContent.value)a.lessonContent.value=a.note.value;
    }
  });
  document.addEventListener('submit',async ev=>{
    const form=ev.target,op=form.dataset.reviewOp;
    if(!op)return;
    ev.preventDefault();
    const d=Object.fromEntries(new FormData(form));
    const patch=op==='modified'?{title:d.title,description:d.description,impact:d.impact,suggestion:d.suggestion}:undefined;
    const lesson=d.remember?{title:d.lessonTitle,content:d.lessonContent,versionId:d.versionId}:undefined;
    try{await save({action:'feedback',targetId:form.dataset.ref,note:d.note,status:op==='falsePositive'?'dismissed':op,falsePositive:op==='falsePositive',patch,lesson});}
    catch(error){toast(error.message);}
  });
  document.addEventListener('keydown',ev=>{if(ev.key==='Escape'&&v.full&&$('.v-full')&&!$('dialog[open]')){v.full=false;render();}});
  document.addEventListener('click',async ev=>{
    const jump=ev.target.closest('[data-case-jump]');
    if(jump)sessionStorage.setItem('qa-jump:'+jump.hash.split('/')[1],jump.dataset.caseJump);
    const el=ev.target.closest('[data-desk-op]');
    if(!el||busy)return;
    const {deskOp:op,ref}=el.dataset,t=task(),modal=el.closest('dialog');
    const c=(t.report.cases||t.report.issues||[]).find(x=>x.id===ref);
    try{
      if(op==='undo')return await save({action:'undo'});
      if(op==='pending')return await save({action:'feedback',targetId:ref,status:'pending',note:''});
      if(op==='pick'||op==='reset'||op==='full'){
        if(op==='pick')v.id=ref;
        if(op==='reset')v={full:v.full};
        if(op==='full')v.full=!v.full;
        remember();render();return;
      }
      if(op==='preset'){
        const fields=el.form.elements;
        fields.note.value=ref;
        if(fields.remember?.checked&&!fields.lessonContent.value)fields.lessonContent.value=ref;
        fields.note.focus();return;
      }
      if(op==='cancel'){el.closest('[data-reason]').innerHTML='';return;}
      if(op==='step'){modal.querySelector('[data-steps]').insertAdjacentHTML('beforeend',step());modal.oninput();return;}
      if(op==='remove-step'){el.closest('.v-edit-step').remove();modal.oninput();return;}
      if(op==='discard'){sessionStorage.removeItem(modal.storageKey);modal.close();return;}
      if(op==='close'){modal.close();return;}
      if(['add','edit','copy'].includes(op))return edit(t,c,op);
      if(op==='delete'){if(confirm('删除此待审草稿？已创建的执行计划保持不变。'))await save({action:'delete-case',targetId:ref});return;}
      if(op==='batch'){
        const items=filterCases(t,v).filter(c=>decision(t,c.id)==='pending');
        return dialog('批量审核 · '+items.length+' 条',`
          <p>仅包含筛选结果中的待审用例</p>
          <div class="v-checks">${items.map(c=>`<label class="checkbox-label"><input type="checkbox" name="ids" value="${c.id}" ${t.checks?.blocked.includes(c.id)?'':'checked'}>${c.id}${t.checks?.blocked.includes(c.id)?'（冲突待处理）':''} · ${e(c.title)}${c.needsConfirmation?'（需澄清）':''}</label>`).join('')}</div>
          <label>审核决定<select name="status" required><option value="">请选择</option><option value="accepted">采纳</option><option value="dismissed">不采纳</option></select></label>
          ${input('note','共同依据或原因','',true)}`,(form,m)=>save({action:'batch-feedback',targetIds:new FormData(form).getAll('ids'),note:form.elements.note.value,status:form.elements.status.value},m));
      }
      const box=el.closest('.v-feedback').querySelector('[data-reason]');
      box.innerHTML=reason(t,c,op);
      box.querySelector('input')?.focus();
    }catch(error){toast(error.message);}
  });
  function focusPending(){
    v=task().qualitySummary.pendingItems?{status:'pending'}:{};
    remember();render();
    $('.v-suite')?.scrollIntoView({block:'start'});
  }
  function pick(id,ids){
    v={id,ids,full:v.full};remember();render();
    $('.v-suite')?.scrollIntoView({block:'center'});
  }
  return {suite,controls,undo,load,restore,focusPending,pick,refresh:render};
}
