const aliases={version:['版本号','版本','影响版本','发现版本','发布版本','Version'],title:['标题','缺陷标题','Bug标题','问题标题','问题描述','Title'],status:['状态','缺陷状态','当前状态','Bug状态','Status'],severity:['严重程度','严重级别','优先级','等级','Severity','Priority'],module:['模块','所属模块','功能模块','Module'],description:['描述','缺陷描述','备注','Description']};
const labels={version:'版本字段',title:'缺陷标题',status:'缺陷状态',severity:'严重程度',module:'所属模块',description:'缺陷描述'};
const valid=(f,k)=>[1,3].includes(f.type)||k==='version'&&f.type===4;
const norm=s=>s.trim().toLowerCase().replace(/\s+/g,'');
export function suggestFields(fields,saved={}){
  return Object.fromEntries(Object.entries(aliases).map(([k,names])=>{
    if(['description','module'].includes(k)&&saved[k]==='')return [k,''];
    const eligible=fields.filter(f=>valid(f,k));
    const selected=saved[k]?eligible.find(f=>f.field_name===saved[k]):names.map(n=>eligible.find(f=>norm(f.field_name)===norm(n))).find(Boolean);
    return [k,selected?.field_name||''];
  }));
}
export function suggestStatuses(names){
  return {closedStatuses:names.filter(n=>/^(已关闭|关闭|已解决并验证|验收通过|Closed|Done|已验收)$/i.test(n)),
    retestStatuses:names.filter(n=>/^(待回归|已修复|待验证|待验收|待复测|Resolved|Fixed)$/i.test(n))};
}
export function createWizard({api,state,e}){
  const steps=['基本信息','飞书数据源','自动化设置'];
  const tabs=()=>`<div class="v-steps">${steps.map((x,i)=>`<button type="button" data-page="${i}" aria-pressed="${!i}">${i+1}　${x}</button>`).join('')}</div>`;
  function page(form,n){
    form.dataset.pageIndex=n;
    form.querySelectorAll('[data-stage]').forEach(el=>el.hidden=Number(el.dataset.stage)!==n);
    form.querySelectorAll('[data-page]').forEach(el=>el.setAttribute('aria-pressed',Number(el.dataset.page)===n));
    form.querySelector('[data-prev]').hidden=!n;
    form.querySelector('[data-next]').hidden=n===2;
    form.querySelector('[type=submit]').hidden=!form.dataset.id&&n!==2;
  }
  function values(form){
    return Object.fromEntries([...form.querySelectorAll('[data-binding]')].map(el=>[el.dataset.binding,el.value]));
  }
  function display(form,data,chosen){
    const name=data.tables.find(t=>t.table_id===data.tableId)?.name;
    form.querySelector('[data-schema]').innerHTML=`
      <label class="field-label">数据表<select data-table><option value="">选择数据表</option>${data.tables.map(t=>`<option value="${e(t.table_id)}" ${t.table_id===data.tableId?'selected':''}>${e(t.name)}</option>`).join('')}</select></label>
      ${name?`<div class="qa-field-grid">${Object.entries(labels).map(([k,label])=>`<label class="field-label">${label}<select data-binding="${k}"><option value="">${['description','module'].includes(k)?'不映射':'请选择'}</option>${data.fields.filter(f=>valid(f,k)).map(f=>`<option ${chosen[k]===f.field_name?'selected':''}>${e(f.field_name)}</option>`).join('')}</select></label>`).join('')}</div>
      <small>请核对映射与状态后保存。选项来自当前数据表。</small><p data-state-options></p>`:''}`;
    form.querySelector('[name=versionField]').closest('label').hidden=!!name;
    if(name)form.elements.versionField.value=chosen.version;
  }
  function statuses(form,fill){
    const binding=values(form);
    const f=form.schema?.fields.find(f=>f.field_name===binding.status);
    const names=(f?.property?.options||[]).map(x=>x.name);
    const target=form.querySelector('[data-state-options]');
    if(target)target.textContent=names.length?'表内状态 · '+names.join('、'):'文本状态请按实际值填写';
    if(fill)for(const [k,list] of Object.entries(suggestStatuses(names))){
      if(list.length&&(!form.elements[k].value||(!form.dataset.id&&k==='retestStatuses'&&form.elements[k].value==='已修复，待验证，待验收，待复测')))form.elements[k].value=list.join('，');
    }
  }
  async function detect(form,tableId='',test=false){
    const testModel=test&&form.querySelector('[data-check-model]').checked;
    const url=form.elements.bugUrl.value.trim(),out=form.querySelector('[data-probe]');
    const saved=form.schema?values(form):null;
    const token=Symbol();form.probe=token;
    const lines=[];
    const line=s=>{lines.push(s);if(form.probe===token)out.textContent=lines.join('\n');};
    out.textContent='正在检测…';
    form.querySelector('[type=submit]').disabled=true;
    form.querySelector('[data-next]').disabled=true;
    try{
      if(test){
        const cfg=await api('/config');
        if(!form.isConnected||form.probe!==token)return;
        line(cfg.model.configured?'AI 模型 · 已配置 '+cfg.model.name+(testModel?'':'，未调用'):'AI 模型 · 请先前往连接设置');
        if(cfg.model.configured&&testModel){
          try{
            const {name,...options}=cfg.model;
            await api('/model/check',{method:'POST',body:JSON.stringify({...options,model:name})});
            line('模型连接 · 正常');
          }catch(err){line('模型连接 · '+err.message);}
        }
        try{await api('/connections/check',{method:'POST',body:'{}'});line('飞书文档 · 连接正常');}catch(err){line('飞书文档 · '+err.message);}
        const mode=form.elements.destinationMode.value;
        line('思维笔记 · '+(mode&&form.elements[mode==='wiki'?'parentUrl':'targetMindnoteUrl'].value.trim()?'已填写位置，写入待验证':'未指定发布位置'));
        line('缺陷写回 · '+(cfg.feishu.mode==='oauth'&&!cfg.feishu.oauth.canUpdateRecords?'需补充授权':'目标表写权限待验证'));
      }
      if(!url){line('BugList · 未填写多维表格链接');return;}
      const data=await api('/qa/base-schema',{method:'POST',body:JSON.stringify({url,tableId})});
      if(!form.isConnected||form.probe!==token||url!==form.elements.bugUrl.value.trim())return;
      const same=form.savedUrl===url&&(!tableId||new URL(url).searchParams.get('table')===tableId);
      const mapping=suggestFields(data.fields,saved&&form.schema.tableId===data.tableId?saved:same?form.savedMapping:{});
      form.schema=data;
      display(form,data,mapping);
      if(!data.tableId){line('请选择目标数据表。');return;}
      const u=new URL(data.url);u.searchParams.set('table',data.tableId);
      form.elements.bugUrl.value=u.href;
      statuses(form,true);
      const missing=['version','title','status','severity'].filter(k=>!mapping[k]).map(k=>labels[k]);
      line('BugList · 已读取字段，'+(missing.length?'请指定'+missing.join('、'):'关键字段已匹配'));
      if(test&&!missing.length){
        const p=await api('/qa/check-table',{method:'POST',body:JSON.stringify({url:u.href,field:mapping.status})});
        line('记录读取 · '+(p.visible?'正常':'查询成功，无可见样例'));
      }
    }catch(err){line('BugList · '+err.message);}
    finally{if(form.probe===token){
      form.querySelector('[type=submit]').disabled=false;form.querySelector('[data-next]').disabled=false;
    }}
  }
  function init(form,defaults){
    if(form.savedMapping)return;
    form.savedUrl=defaults.bugUrl||'';
    form.savedMapping={...defaults.fields,version:defaults.versionField};
  }
  function controls(){
    return '<div class="v-actions"><button type="button" class="button secondary" data-detect>识别字段</button><button type="button" class="text-button" data-health>一键检测</button><label class="checkbox-label"><input type="checkbox" data-check-model>同时测试模型（可能计费）</label><a class="text-button" href="#settings">连接设置 ↗</a></div><div class="v-proof" data-probe role="status"></div><div data-schema></div>';
  }
  document.addEventListener('input',ev=>{
    const el=ev.target,f=el.form;
    if(el.name!=='bugUrl'||f?.dataset.projectForm!=='project')return;
    f.probe=null;f.schema=null;
    f.querySelector('[data-schema]').innerHTML='';f.querySelector('[data-probe]').textContent='';
    f.querySelector('[name=versionField]').closest('label').hidden=false;
    f.querySelector('[type=submit]').disabled=false;f.querySelector('[data-next]').disabled=false;
  });
  document.addEventListener('change',ev=>{
    const el=ev.target,f=el.form;
    if(!f||f.dataset.projectForm!=='project')return;
    if(el.hasAttribute('data-table')){
      if(!el.value){el.value=f.schema.tableId;return;}
      const address=new URL(f.elements.bugUrl.value);
      address.searchParams.set('table',el.value);f.elements.bugUrl.value=address.href;
      f.schema=null;f.querySelector('[data-schema]').innerHTML='';
      f.querySelector('[name=versionField]').closest('label').hidden=false;
      void detect(f,el.value);
    }
    if(el.dataset.binding==='version')f.elements.versionField.value=el.value;
    if(el.dataset.binding==='status')statuses(f,true);
    if(el.dataset.binding)f.querySelector('[data-probe]').textContent='映射已调整，请保存或重新检测。';
  });
  document.addEventListener('click',ev=>{
    const b=ev.target.closest('button'),f=b?.form;
    if(!f||f.dataset.projectForm!=='project')return;
    const n=Number(f.dataset.pageIndex||0);
    if(b.hasAttribute('data-page'))page(f,Number(b.dataset.page));
    if(b.hasAttribute('data-next')){if(!n&&!f.elements.namedItem('name').reportValidity())return;page(f,n+1);}
    if(b.hasAttribute('data-prev'))page(f,n-1);
    if(b.hasAttribute('data-detect')||b.hasAttribute('data-health'))void detect(f,'',b.hasAttribute('data-health'));
  });
  document.addEventListener('invalid',ev=>{
    const stage=ev.target.closest('[data-stage]');
    if(stage)page(ev.target.form,Number(stage.dataset.stage));
  },true);
  return {tabs,controls,values,page,init};
}
