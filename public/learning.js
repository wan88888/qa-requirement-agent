const categories={rule:'业务规则',module:'模块说明',term:'术语',decision:'历史决策',lesson:'审核经验',risk:'回归风险'};
const actions={add:'新增',edit:'编辑',archive:'停用',restore:'恢复',revive:'重新确认',ignore:'忽略',approve:'确认',import:'读取缺陷',reuse:'调整增量生成'};
const fmt=n=>n==null?'—':Number((n*100).toFixed(1))+'%';
const price=row=>row.calls?(row.calls===row.unknown?'未知':'$'+row.cost.toFixed(4)+(row.unknown?' + 未知':'')):'—';

export function learningTrace(task,e) {
  const t=task.learning;
  if(!t||(!t.knowledge.length&&!t.incremental&&!t.duplicates))return '';
  return `<details class="panel qa-summary learning-trace"><summary>项目记忆 · 引用 ${t.knowledge.length} 条${t.generated!=null?'　复用 '+t.reused+' · 新增 '+t.added+' · 去重 '+t.duplicates:''}</summary>
    ${t.knowledge.map(k=>`<p><b>${e(k.title)}</b> · ${categories[k.category]}<br>${e(k.content)}</p>`).join('')}
    <p class="field-help">生成时的参考信息，仍以本次需求为准。<a class="text-button" href="#learning">管理项目知识 →</a></p></details>`;
}

export function createLearning({state,api,escape:e,toast,render,date,link}) {
  let tab='entries',query='',filter='',limit=20;
  const data=()=>state.learning;
  const version=id=>data().metrics.find(v=>v.id===id)?.name||'全项目';
  const button=(label,action,key='',style='text-button')=>`<button type="button" class="${style}" data-learn="${action}" data-key="${e(key)}">${e(label)}</button>`;
  const tag=s=>`<span class="tag">${e(s)}</span>`;
  const empty=(title,tip)=>`<div class="learn-empty"><strong>${title}</strong><p>${tip}</p></div>`;
  function source(item) {
    const s=item.source;
    if(!s)return '';
    if(s.records)return `<small>历史缺陷 · ${s.count} 条 · ${s.high} 条高风险</small>`;
    return `<a class="text-button" href="#review/${s.taskId}">${e(version(s.versionId))} · ${e(s.target)} ↗</a> <small>${e(s.actor)} ${e(s.decision)}</small>`;
  }
  function entry(item,candidate){
    const active=item.status==='active',key=item.id||item.key;
    return `<article class="learn-row"><div><div class="learn-title">${tag(categories[item.category])}<strong>${e(item.title)}</strong>
      ${item.obsolete?tag('审核依据已变化 · 暂停引用'):''}</div>
      <p>${e(item.content)}</p>
      <div class="learn-info">${item.module?`<small>${e(item.module)}</small>`:''}
      ${candidate?'':`<small>${e(version(item.versionId))} · ${e(item.operator.name)} · ${date(item.time)}</small>`}${source(item)}</div>
      ${item.history?.length?`<details><summary>修订历史 · ${item.history.length}</summary>${item.history.slice().reverse().map(r=>`<p>${date(r.time)} · ${e(r.operator.name)} · ${e(r.title)}<br>${e(r.content)}</p>`).join('')}</details>`:''}
      </div><div class="learn-ops">${candidate?button('审核','approve',key,'button secondary')+button('忽略','ignore',key):
        active?(!item.obsolete?button('编辑','edit',key):'')+button('停用','archive',key):!item.obsolete?button(item.status==='ignored'?'重新审核':'恢复',item.status==='ignored'?'reconsider':'restore',key):''}</div></article>`;
  }
  function risk(item) {
    return `<article class="learn-row"><div><div class="learn-title"><strong>${e(item.module)}</strong>${tag(item.count+' 条缺陷')}<small>${item.versions.length} 个版本 · 高风险 ${item.high} · 未关联用例 ${item.unlinked}</small></div>
      ${item.repeated.map(r=>`<p>重复出现 ${r.n} 次　${e(r.title)}</p>`).join('')}
      <details><summary>查看记录样例</summary>${item.examples.map(r=>`<p>${e(version(r.versionId))} · ${e(r.severity)} · ${e(r.title)} · ${e(r.id)}
        ${r.taskId?`<a href="#review/${r.taskId}" class="text-button">来源报告 ↗</a>`:r.runId?`<a href="#run/${r.runId}" class="text-button">来源计划 ↗</a>`:''}</p>`).join('')}</details></div>
      ${data().candidates.some(c=>c.category==='risk'&&c.module===item.module)?button('审核风险','approve',data().candidates.find(c=>c.category==='risk'&&c.module===item.module).key):''}</article>`;
  }
  function library(c) {
    return `<article class="learn-row"><div><div class="learn-title"><span class="priority ${c.priority.toLowerCase()}">${c.priority}</span>
      <strong>${e(c.title)}</strong>${c.regression?tag('建议回归'):''}</div><div class="learn-info"><small>${e(c.module)} · 已采纳 ${c.count} 次</small>${source(c)}</div>
      <details><summary>步骤与依据</summary><p>${e(c.preconditions)}</p>${c.steps.map((s,i)=>`<p>${i+1}. ${e(s.action)} → ${e(s.expected)}</p>`).join('')}<p>原文 · ${e(c.quote)}</p></details></div></article>`;
  }
  function metrics() {
    const rows=data().metrics, v=rows.find(r=>r.id===state.scope.version.id);
    const cards=[['采纳率',fmt(v.acceptance),`${v.accepted+v.modified} / ${v.reviewed} 已审`],['修改率',fmt(v.editRate),v.modified+' 条修改后采纳'],['误报率',fmt(v.falsePositiveRate),`${v.errors} / ${v.issues} 已审意见`],['已确认需求关联覆盖',fmt(v.coverage),`${v.covered} / ${v.coverageBase} 已确认需求`]];
    const designs=rows.flatMap(r=>(r.designs||[]).map(d=>`<p><a class="text-button" href="#review/${d.taskId}">${e(r.name)} · ${e(d.model||'未完成')}</a> · 设计覆盖 ${fmt(d.metrics.functional.ratio)}（${d.metrics.functional.num}/${d.metrics.functional.total}） · 预期一致 ${d.metrics.consistent.num}/${d.metrics.consistent.total} · AI 未复评 ${d.missing} · 冲突 ${d.conflicts} · 补缺 ${d.added} · ${d.calls} 次 · ${d.cost==null?'费用未知':'USD '+d.cost.toFixed(4)+(d.accepted?' · 每条采纳 USD '+(d.cost/d.accepted).toFixed(5):'')}</p>`));
    return `${designs.length?'<details class="qa-summary"><summary>增强检查 · 按模型与版本对照</summary>'+designs.join('')+'</details>':''}<div class="learn-metrics">${cards.map(([label,n,sub])=>`<div><small>${label}</small><strong>${n}</strong><small>${sub}</small></div>`).join('')}</div>
      <div class="desk-bar"><h2>版本趋势</h2><a href="#costs" class="text-button">成本台账 →</a></div>
      <div class="table-scroll"><table><thead><tr>${['版本','采纳率','修改率','误报率','覆盖率','去重 / 生成','复用','知识引用','调用','估算费用'].map(t=>`<th>${t}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(r=>`<tr class="${r.id===v.id?'learn-current':''}"><td><a href="#learning/${state.scope.project.id}/${r.id}">${e(r.name)}</a></td>
        <td>${fmt(r.acceptance)}</td><td>${fmt(r.editRate)}</td><td>${fmt(r.falsePositiveRate)}</td><td>${fmt(r.coverage)}</td><td>${r.duplicates} / ${r.generated}</td><td>${r.reused}</td><td>${r.hits}</td><td>${r.calls}</td><td>${price(r)}</td></tr>`).join('')}</tbody></table></div>
      <details><summary>统计口径与模型</summary><p>按版本创建时间倒序。采纳率含修改后采纳，修改率单列，以已审的 AI 意见和新增用例为分母。误报率只统计显式标记的误报占已审评审意见的比例。覆盖率按完整基线的用例任务累计，仅计已采纳用例。无分母显示 —，已知费用为美元估算。</p>
      ${rows.map(r=>`<p>${e(r.name)} · ${e(r.models.join('、')||'无模型记录')} · ${r.unknown} 次费用未知</p>`).join('')}</details>`;
  }
  function list(){
    const d=data();
    if(tab==='metrics')return metrics();
    const items=d[tab].filter(i=>{
      if(tab==='entries'&&(filter==='inactive'?i.status==='active':i.status!=='active'||filter&&i.category!==filter))return false;
      if(tab==='cases'&&filter==='regression'&&!i.regression)return false;
      return [i.module,i.title,i.content,i.source?.decision,i.source?.actor,...(i.examples||[]).map(b=>b.title)].join(' ').toLowerCase().includes(query.trim().toLowerCase());
    });
    if(!items.length){
      if(query||filter)return empty('没有匹配内容','换个关键词或调整筛选条件。');
      if(tab==='entries')return empty('还没有已确认的项目知识',d.candidates.length?button('去审核 '+d.candidates.length+' 条候选','tab','candidates'):'添加业务规则，或从审核和历史缺陷中积累经验。');
      if(tab==='candidates')return empty('暂无待确认经验','审核意见、修改用例或读取历史缺陷后，候选会自动出现在这里。');
      return tab==='cases'?empty('暂无可复用用例','审核并采纳能定位到正文的用例后，将自动收录。'):empty('暂无缺陷记录','读取当前版本 BugList 或生成版本报告后查看。');
    }
    return items.slice(0,limit).map(item=>tab==='cases'?library(item):tab==='risks'?risk(item):entry(item,tab==='candidates')).join('')+
      (items.length>limit?button('再显示 20 条','more'):'');
  }
  function page(){
    if(!state.scope)return `<div class="page-heading"><h1>知识与学习</h1></div><div class="panel">${empty('请选择一个项目','在顶部切换项目与版本，或前往 <a class="text-button" href="#projects">项目与版本 →</a>')}</div>`;
    const d=data(), active=d.entries.filter(i=>i.status==='active'&&!i.obsolete).length;
    const tabs=[['entries','知识库',active],['candidates','待确认',d.candidates.length],['risks','缺陷分析'],['cases','用例库',d.cases.length],['metrics','质量评估']];
    const filters=tab==='entries'?{...categories,inactive:'已停用 / 已忽略'}:tab==='cases'?{regression:'建议回归'}:{};
    const intro={entries:'确认的知识按范围匹配，用于评审、用例和 AI 风险分析。',candidates:'从人工审核和缺陷记录中提取。确认后才会用于新任务。',risks:'按表和记录 ID 去重。未关联只提示追溯缺口。',cases:'优先推荐曾失败或关联缺陷的用例，复用后需重新审核。',metrics:'当前版本 · '+state.scope.version.name};
    return `<div class="learn"><div class="page-heading"><h1>知识与学习</h1>${button('＋ 新增知识','add','','button primary')}</div>
      <div class="learn-tabs">${tabs.map(([key,label,n])=>`<button type="button" data-learn="tab" data-key="${key}" aria-pressed="${tab===key}">${label}${n!=null?` <small>${n}</small>`:''}</button>`).join('')}</div>
      <section class="panel learn-panel"><div class="desk-bar"><span>${e(intro[tab])}</span>
        ${tab==='risks'?button('读取本版本缺陷','import','','button secondary'):tab==='cases'?`<label class="checkbox-label"><input type="checkbox" data-reuse ${d.reuse?'checked':''}>项目默认增量生成</label>`:''}</div>
        ${tab==='risks'&&d.imported?`<p>本次留存 ${d.imported.count} 条 · ${date(d.imported.time)}</p>`:''}
        ${tab!=='metrics'?`<div class="learn-search"><input type="search" aria-label="搜索项目知识与经验" placeholder="搜索标题、模块或内容" value="${e(query)}" data-learn-search>
        ${Object.keys(filters).length?`<select aria-label="筛选类别" data-learn-filter><option value="">全部</option>${Object.entries(filters).map(([k,v])=>`<option value="${k}" ${k===filter?'selected':''}>${v}</option>`).join('')}</select>`:''}</div>`:''}
        <div id="learn-list">${list()}</div></section>
        ${d.audit.length?`<details class="learn-audit"><summary>最近操作 · 修订 ${d.revision}</summary>${d.audit.map(a=>`<p>${date(a.time)}　${e(a.operator.name)} · ${actions[a.action]}　${e(a.title||'')}</p>`).join('')}</details>`:''}</div>`;
  }
  function setTab(next){
    tab=next;filter='';query='';limit=20;
  }
  let pending=false;
  async function post(body){
    if(pending)throw Error('正在保存，请稍后重试');
    const scope=state.scope;
    pending=true;
    try{
      const result=await api('/learning/'+scope.project.id+'/'+scope.version.id,{method:'POST',body:JSON.stringify({...body,revision:data().revision,projectRevision:scope.project.revision})});
      if(state.scope!==scope)return;
      state.learning=result;
      if(body.action==='add'||body.action==='restore')setTab('entries');
      render();
      toast(body.action==='import'?'已读取 '+result.imported.count+' 条，风险建议请在待确认中审核':'已保存');
    }finally{pending=false;}
  }
  function editor(action,key){
    const d=data(),item=(action==='approve'?d.candidates.find(c=>c.key===key):d.entries.find(c=>c.id===key))||{};
    const modal=document.createElement('dialog');
    modal.className='defect-dialog qa-summary learn-dialog';
    const select=(name,label,choices,selected)=>`<label>${label}<select name="${name}">${Object.entries(choices).map(([id,name])=>`<option value="${id}" ${selected===id?'selected':''}>${e(name)}</option>`).join('')}</select></label>`;
    modal.innerHTML=`<div class="desk-bar"><h2>${action==='add'?'新增项目知识':action==='edit'?'编辑知识':'审核候选经验'}</h2>${button('取消','cancel')}</div>
      <form><label>标题<input name="title" required maxlength="180" value="${e(item.title)}"></label>
      <div class="qa-field-grid">${select('category','分类',categories,item.category)}<label>模块（可选）<input name="module" maxlength="100" value="${e(item.module)}"></label></div>
      <label>内容<textarea name="content" required maxlength="1200">${e(item.content)}</textarea></label>
      ${select('versionId','生效范围',{'':'全项目',...Object.fromEntries(d.metrics.map(r=>[r.id,r.name]))},item.versionId||'')}
      ${item.source?`<div>${source(item)}<p>${e(item.source.quote)}</p></div>`:''}
      <small>匹配的内容会提交给当前模型。请核实业务依据并移除敏感信息。</small>
      <p role="alert"></p><button class="button primary" type="submit">确认并生效</button></form>`;
    document.querySelector('main').append(modal);
    modal.showModal();
    modal.onclose=()=>modal.remove();
    modal.querySelector('form').onsubmit=async ev=>{
      ev.preventDefault();
      const submit=modal.querySelector('[type=submit]');
      submit.disabled=true;
      try {
        await post({action:action==='reconsider'?'revive':action,id:item.id,key:item.key,...Object.fromEntries(new FormData(ev.target))});
        modal.close();
      }catch(error){modal.querySelector('[role=alert]').textContent=error.message;submit.disabled=false;}
    };
  }
  const refresh=()=>{document.querySelector('#learn-list').innerHTML=list();};
  document.addEventListener('input',ev=>{if(ev.target.hasAttribute('data-learn-search')){query=ev.target.value;limit=20;refresh();}});
  document.addEventListener('change',async ev=>{
    if(ev.target.hasAttribute('data-learn-filter')){filter=ev.target.value;limit=20;refresh();}
    if(ev.target.hasAttribute('data-reuse')){
      ev.target.disabled=true;
      try{await post({action:'reuse',enabled:ev.target.checked});}
      catch(error){ev.target.checked=!ev.target.checked;ev.target.disabled=false;toast(error.message);}
    }
  });
  document.addEventListener('click',async ev=>{
    const el=ev.target.closest('[data-learn]');
    if(!el)return;
    const {learn:action,key}=el.dataset;
    if(action==='cancel')return el.closest('dialog').close();
    if(action==='tab'){setTab(key);return render();}
    if(action==='more'){limit+=20;return refresh();}
    if(['add','edit','approve','reconsider'].includes(action))return editor(action,key);
    if(action==='archive'&&!confirm('停用后新任务不再引用，历史任务保持原样。确认停用？'))return;
    if(action==='import'&&!state.scope.project.defaults.bugUrl)return toast('请先在版本报告中保存项目 BugList');
    el.disabled=true;
    try{await post({action,id:key,key});}catch(error){toast(error.message);}finally{el.disabled=false;}
  });
  return {page,setTab};
}
