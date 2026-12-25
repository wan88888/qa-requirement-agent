export function executionDesk({w,state,e,api,render,toast,redrawRun,statuses,configured,canWrite,defectRequest,showDialog}) {
  let view={},busy=false;
  const current=()=>w.run, $=s=>document.querySelector(s);
  const key=(id='')=>'qa-desk:'+current().id+':'+id;
  function read(k) {try{return JSON.parse(sessionStorage.getItem(k))||{};}catch{return {};}}
  function remember() {sessionStorage.setItem(key(),JSON.stringify(view));}
  function load() {
    if(!current())return;
    view={...read(key()),checked:[]};
    const jump=sessionStorage.getItem('qa-focus:'+current().id);
    if(jump) {
      sessionStorage.removeItem('qa-focus:'+current().id);
      view={status:jump,checked:[]};
    }
  }
  const result=c=>current().results[c.id]||{status:'not_run'};
  const ready=id=>current().defectInfo.retest.includes(id);
  const tester=c=>result(c).tester||current().owner;
  function list() {
    return current().cases.filter(c=>(!view.status||(view.status==='retest'?ready(c.id):result(c).status===view.status))
      &&(!view.module||c.module===view.module)&&(!view.priority||c.priority===view.priority)&&(!view.tester||tester(c)===view.tester));
  }
  function choose(id) {view.id=id;remember();render();}
  function step(delta,skipDone=false) {
    const rows=list(),index=rows.findIndex(c=>c.id===view.id);
    if(!rows.length)return;
    const order=rows.slice(index+1).concat(rows.slice(0,index));
    const next=skipDone?order.find(c=>result(c).status==='not_run'||ready(c.id)):rows[(index+delta+rows.length)%rows.length];
    if(next)choose(next.id);
  }
  function restore() {
    const box=$('.desk-list'),active=box?.querySelector('.is-current');
    if(!active)return;
    box.scrollTop=view.scroll||0;
    const a=active.getBoundingClientRect(),b=box.getBoundingClientRect();
    if(a.top<b.top||a.bottom>b.bottom)box.scrollTop+=a.top-b.top;
    box.onscroll=()=>{view.scroll=box.scrollTop;remember();};
  }
  const draft=id=>read(key(id));
  function saveDraft(form) {
    const data=Object.fromEntries(new FormData(form));
    const old=draft(form.dataset.id);
    data.recordedAt=old.status?old.recordedAt:current().results[form.dataset.id]?.recordedAt;
    sessionStorage.setItem(key(form.dataset.id),JSON.stringify(data));
    form.dataset.edited='yes';
    form.querySelector('[data-note]').textContent='草稿已保存 · 本标签页';
  }
  function panel(){
    const r=current(),rows=list(),s=r.summary;
    view.checked=view.checked.filter(id=>rows.some(c=>c.id===id&&result(c).status==='not_run')&&!draft(id).status);
    const c=rows.find(c=>c.id===view.id)||rows.find(c=>ready(c.id))||rows.find(c=>result(c).status==='not_run')||rows[0];
    view.id=c?.id;remember();
    const filter=(name,label,values)=>`<select aria-label="${label}" data-filter="${name}"><option value="">${label}</option>${Object.entries(values).map(([val,text])=>`<option value="${e(val)}" ${view[name]===val?'selected':''}>${e(text)}</option>`).join('')}</select>`;
    const values=f=>Object.fromEntries(r.cases.map(c=>[f(c),f(c)]));
    return `<div class="desk-tools">
      ${filter('status','全部状态',{...statuses,retest:'待复测'})}${filter('module','全部模块',values(c=>c.module))}
      ${filter('priority','优先级',values(c=>c.priority))}${filter('tester','执行人',values(tester))}
      <button class="text-button" data-desk="reset">重置</button>
      <span class="desk-space"></span><small>已执行 ${s.executed}/${s.planned} · 通过 ${s.passed} · 失败 ${s.failed} · 阻塞 ${s.blocked}</small>
    </div>
    <section class="panel desk">
      <div class="desk-left"><div class="desk-bar"><label class="checkbox-label"><input type="checkbox" aria-label="全选当前列表未执行用例" data-all> 用例 · ${rows.length}</label><button type="button" class="text-button" data-desk="batch" ${view.checked.length?'':'disabled'}>批量通过 ${view.checked.length||''}</button></div>
        <div class="desk-list">${rows.map(x=>`<div class="desk-row ${x===c?'is-current':''}">
          <input type="checkbox" aria-label="选择 ${x.id}" data-select="${x.id}" ${view.checked.includes(x.id)?'checked':''} ${result(x).status!=='not_run'||draft(x.id).status?'disabled':''}>
          <button data-desk="focus" data-id="${x.id}"><span><small>${x.id} · ${e(x.module)} · ${x.priority}</small>${e(x.title)}</span>
          <em class="badge-${result(x).status}">${ready(x.id)?'待复测':statuses[result(x).status]}</em></button></div>`).join('')||'<p>没有匹配用例</p>'}</div>
      </div>
      <div class="desk-detail">${c?detail(c):'<button class="text-button" data-desk="reset">查看全部用例 →</button>'}</div>
    </section>`;
  }
  function detail(c) {
    const r=current(),saved=r.results[c.id],d=draft(c.id),stale=d.status&&d.recordedAt!==saved?.recordedAt;
    const row={...result(c),...d},ids=saved?.bugIds||[];
    const images=d.attachments?JSON.parse(d.attachments):saved?.attachments||[];
    const cfg=state.scope?.project.defaults;
    const update=state.config.feishu.mode==='manual'||state.config.feishu.oauth.canUpdateRecords;
    const chips=ids.map(id=>{
      const b=r.defects?.records.find(x=>x.id===id);
      const to=saved.status==='passed'?cfg?.closeStatus||cfg?.closedStatuses[0]:saved.status==='failed'?cfg?.reopenStatus:null;
      const allow=b?.ready&&saved.retestIds?.includes(id)&&to&&to!==b.status&&!r.statusPending&&r.defects?.projectRevision===state.scope?.project.revision;
      return `<div class="desk-chip"><span>${e(id)} · ${e(b?.status||'待核对')} · ${e(b?.title||'')}</span>
       ${allow?update?`<button class="text-button" type="button" data-desk="update" data-id="${e(id)}" data-to="${e(to)}">写回「${e(to)}」</button>`:'<a href="#settings">补充更新权限 →</a>':''}</div>`;
    }).join('');
    return `<div class="desk-bar"><span class="priority ${c.priority.toLowerCase()}">${c.priority}</span><small>${c.id} · ${e(c.module)}${ready(c.id)?' · 待复测':''}</small><span class="desk-space"></span><button data-desk="prev" title="上一条 ↑">↑</button><button data-desk="next" title="下一条 N">下一条 ↓</button></div>
      <h2>${e(c.title)}</h2>${c.preconditions?`<p>前置 · ${e(c.preconditions)}</p>`:''}
      <ol>${c.steps.map(x=>`<li>${e(x.action)}<div>预期 · ${e(x.expected)}</div></li>`).join('')}</ol>
      <details><summary>审核与需求依据</summary><p>${e(r.feedback[c.id]?.note)} · ${e(c.quote)} · ${e((r.links[c.id]||[]).join('、'))}</p></details>
      <form data-desk-form data-id="${c.id}" ${d.status?'data-edited="yes"':''}>
      <div class="desk-actions"><button type="button" class="button primary" data-desk="pass">通过 P</button>
      <button type="button" class="button secondary" data-desk="fail">失败 F</button>
      <button type="button" class="button secondary" data-desk="block">阻塞 B</button>
      <span class="desk-space"></span><small data-note>${stale?'结果已变更，请核对草稿':d.status?'已恢复草稿':''}</small></div>
      <div class="qa-field-grid"><label>执行状态<select name="status">${Object.entries(statuses).map(([id,v])=>`<option value="${id}" ${id===row.status?'selected':''}>${v}</option>`).join('')}</select></label>
      <label>执行人<input name="tester" value="${e(row.tester||state.login.user?.name||r.owner)}"></label></div>
      <label>实际结果<textarea name="actual" rows="2" placeholder="失败、阻塞或跳过时填写原因">${e(row.actual||'')}</textarea></label>
      <div class="desk-actions">
        <input name="evidence" aria-label="执行证据" placeholder="证据链接或说明" value="${e(row.evidence||'')}">
        <label class="text-button">＋ 截图<input hidden type="file" accept="image/png,image/jpeg,image/webp" data-upload></label>
        <small>可粘贴 · 仅本地</small>
      </div>
      <input type="hidden" name="attachments" value="${e(JSON.stringify(images))}">
      <div class="attachments">${images.map(id=>`<span><a target="_blank" rel="noopener" href="/api/runs/${r.id}/evidence/${e(id)}"><img src="/api/runs/${r.id}/evidence/${e(id)}" alt="本地截图"></a><button type="button" aria-label="移除引用" data-remove="${e(id)}">×</button></span>`).join('')}</div>
      ${chips}
      <details><summary>管理缺陷编号</summary><input aria-label="缺陷编号" name="bugIds" value="${e(d.bugIds??ids.join(','))}"></details>
      <div class="desk-actions">
        <button class="button primary" type="submit">${ready(c.id)?'保存复测结果':'保存结果'}</button>
        ${saved&&configured()?`<button type="button" class="text-button" data-defect="search" data-case="${c.id}">搜索关联</button>
        ${saved.status==='failed'&&!r.defectWrite?canWrite()?`<button type="button" class="text-button" data-defect="new" data-case="${c.id}">＋ 创建飞书缺陷</button>`:'<a href="#settings">授权新增 →</a>':''}`:''}
        <button type="button" data-desk="clear" class="text-button">还原</button>
      </div></form>`;
  }
  async function commit(rows,advance=false) {
    const r=current();
    const saved=await api('/runs/'+r.id+'/results',{method:'POST',body:JSON.stringify({revision:r.revision,rows})});
    if(current()!==r)return;
    for(const row of rows)sessionStorage.removeItem(key(row.caseId));
    view.checked=[];
    const id=view.id;
    const pending=saved.results[id]?.retestIds?.some(b=>saved.defects?.records.some(x=>x.id===b&&x.ready&&!x.closed));
    if(pending){view.status='';view.tester='';advance=false;}
    redrawRun(saved);
    if(advance&&view.id===id)step(1,true);
    if(rows.length===1&&rows[0].status==='failed'&&configured()&&canWrite()&&!saved.results[id].bugIds.length&&!saved.defectWrite){
      if(view.id!==id){view.status='';choose(id);}
      $('[data-defect=new]')?.click();
    }
    toast('已保存 '+rows.length+' 条结果');
  }
  async function save(form,pass=false) {
    const id=form.dataset.id,prior=current().results[id],d=draft(id);
    if(d.status&&d.recordedAt!==prior?.recordedAt&&!confirm('此条结果已有新记录，仍按当前草稿保存？'))return;
    const row={caseId:id,...Object.fromEntries(new FormData(form))};
    row.attachments=JSON.parse(row.attachments);
    if(pass && ['failed','blocked'].includes(row.status)&&row.actual!==prior?.actual&&row.actual.trim()&&!confirm('当前填写了失败或阻塞说明，仍确认通过？'))return;
    if(pass)row.status='passed';
    if(row.status==='passed'&&(!row.actual.trim()||prior?.status!=='passed'&&row.actual===prior?.actual))row.actual=ready(id)?'复测符合预期':'符合预期';
    if(row.status!=='not_run'&&!row.actual.trim())throw Error('请填写实际结果或原因');
    await commit([row],row.status==='passed');
  }
  async function locked(fn) {
    if(busy)return;
    busy=true;
    const desk=$('.desk');
    if(desk)desk.inert=true;
    try{await fn();}catch(error){toast(error.message);}
    finally{busy=false;if(desk)desk.inert=false;}
  }
  async function attach(file,form) {
    const r=current(),id=form.dataset.id,images=JSON.parse(form.elements.attachments.value);
    if(file.size>6*1024*1024||images.length>=5)throw Error('每条最多 5 张，每张上限 6 MB');
    const data=await api('/runs/'+r.id+'/evidence/'+id,{method:'POST',headers:{'Content-Type':file.type},body:file});
    if(!form.isConnected)return;
    form.elements.attachments.value=JSON.stringify([...images,data.id]);saveDraft(form);render();
  }
  document.addEventListener('paste',ev=>{
    const form=$('[data-desk-form]'),file=ev.clipboardData?.files[0];
    if(form&&file&&!$('dialog[open]')){ev.preventDefault();locked(()=>attach(file,form));}
  });
  document.addEventListener('input',ev=>{
    const form=ev.target.form;
    if(form?.hasAttribute('data-desk-form')&&ev.target.type!=='file')saveDraft(form);
  });
  document.addEventListener('submit',ev=>{
    if(!ev.target.hasAttribute('data-desk-form'))return;
    ev.preventDefault();locked(()=>save(ev.target));
  });
  document.addEventListener('change',ev=>{
    const el=ev.target;
    if(el.hasAttribute('data-upload')&&el.files[0])locked(()=>attach(el.files[0],el.form));
    if(el.dataset.filter){view[el.dataset.filter]=el.value;view.checked=[];choose(null);}
    if(el.hasAttribute('data-all')||el.dataset.select){
      const boxes=[...document.querySelectorAll('[data-select]:enabled')];
      if(el.hasAttribute('data-all'))boxes.forEach(b=>b.checked=el.checked);
      view.checked=boxes.filter(b=>b.checked).map(b=>b.dataset.select);
      const button=$('[data-desk=batch]');
      button.disabled=!view.checked.length;button.textContent='批量通过 '+view.checked.length;
      $('[data-all]').checked=!!boxes.length&&boxes.every(b=>b.checked);
    }
  });
  document.addEventListener('keydown',ev=>{
    if(!$('[data-desk-form]')||$('dialog[open]')||ev.target.closest('input,textarea,select,[contenteditable]')||ev.metaKey||ev.ctrlKey||ev.altKey||ev.isComposing||ev.repeat)return;
    const act={p:'pass',f:'fail',b:'block',n:'next',arrowdown:'next',arrowup:'prev'}[ev.key.toLowerCase()];
    if(act){ev.preventDefault();$('[data-desk='+act+']')?.click();}
  });
  document.addEventListener('click',ev=>{
    const el=ev.target.closest('[data-desk],[data-remove],[data-jump]');
    if(!el||!current()||busy)return;
    const form=$('[data-desk-form]'),r=current(),action=el.dataset.desk;
    if(el.dataset.jump){view={checked:[]};choose(el.dataset.jump);$('.desk')?.scrollIntoView({block:'start'});return;}
    if(el.dataset.remove){
      form.elements.attachments.value=JSON.stringify(JSON.parse(form.elements.attachments.value).filter(v=>v!==el.dataset.remove));
      saveDraft(form);render();return;
    }
    if(action==='reset'){view={checked:[]};choose(null);}
    if(action==='focus')choose(el.dataset.id);
    if(action==='next'||action==='prev')step(action==='next'?1:-1);
    if(action==='clear'){sessionStorage.removeItem(key(view.id));render();}
    if(action==='pass')locked(()=>save(form,true));
    if(action==='fail'||action==='block'){
      const status=action==='fail'?'failed':'blocked';
      if(form.elements.status.value!==status&&form.elements.actual.value===r.results[view.id]?.actual)form.elements.actual.value='';
      form.elements.status.value=status;saveDraft(form);form.elements.actual.focus();
    }
    if(action==='batch'){
      const ids=view.checked.filter(id=>!draft(id).status&&(!r.results[id]||r.results[id].status==='not_run'));
      if(!ids.length||!confirm('确认已实际验证以下 '+ids.length+' 条未执行用例并标记通过？\n'+ids.join('、')))return;
      locked(()=>commit(ids.map(caseId=>({caseId,status:'passed',actual:'批量确认符合预期',tester:state.login.user?.name||r.owner}))));
    }
    if(action==='update'){
      if(form.dataset.edited)return toast('请先保存复测结果');
      const id=el.dataset.id,b=r.defects.records.find(b=>b.id===id),cfg=state.scope.project.defaults,to=el.dataset.to;
      const dialog=showDialog('确认更新飞书状态',`<p>${e(state.scope.project.name)} · ${e(r.version)} · ${e(id)}</p>
      <a class="text-button" href="${e(cfg.bugUrl)}" target="_blank" rel="noopener">核对目标 BugList ↗</a><p>${e(b.title)}</p><p>${e(b.status)} → <strong>${e(to)}</strong></p>
      <button class="button primary" data-commit>确认写回飞书</button>`);
      const button=dialog.querySelector('[data-commit]');
      button.onclick=async()=>{
        button.disabled=true;
        dialog.oncancel=ev=>ev.preventDefault();
        dialog.querySelector('[data-dismiss]').disabled=true;
        try{
          const data=await defectRequest('update',{caseId:view.id,id,from:b.status,to,url:cfg.bugUrl,version:r.version,confirm:true});
          if(data){dialog.close();redrawRun(data.run);toast('飞书状态已更新并回读');}
        }catch(error){
          dialog.querySelector('[role=alert]').textContent=error.message;
          dialog.oncancel=null;
          dialog.querySelector('[data-dismiss]').disabled=false;
          if(error.code==='STATUS_UNCERTAIN'){
            const next=await api('/runs/'+r.id);
            if(current()===r){dialog.close();redrawRun(next);toast(error.message);}
          }
        }
      };
    }
  });
  return {load,panel,restore};
}
