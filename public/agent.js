const btn=(name,action,attr='',primary=false)=>'<button type="button" class="'+(primary?'button primary':'text-button')+'" data-agent="'+action+'" '+attr+'>'+name+'</button>';
const opt=(id,name,selected=false)=>'<option value="'+id+'" '+(selected?'selected':'')+'>'+name+'</option>';
const pct=n=>n==null?'—':Math.round(n*100)+'%';
const panel=(id,title,content)=>'<details data-persist="agent-'+id+'"><summary>'+title+'</summary>'+content+'</details>';
const line=s=>'<div class="agent-line">'+s+'</div>';
const budget=(a={})=>'<label>最多调用 <input aria-label="调用上限" type="number" name="maxCalls" min="1" max="50" value="'+(a.maxCalls??5)+'"></label>'+
  '<label>预算 USD <input type="number" name="maxUsd" min="0" max="100" step="0.01" value="'+(a.maxUsd??0)+'"></label>';
const roles={lead:'负责人',tester:'测试员',observer:'协作者'};
const field=(el,key)=>el.querySelector('[name="'+key+'"]')?.value;

export function controls(t,e){
  const a=t.agent;
  if(!a||t.derivedFrom)return '';
  const done=['completed','failed'].includes(t.status);
  return '<section class="panel agent" data-box>'+line('<b>Agent · '+({review:'评审',design:'测试设计',plan:'执行计划'})[a.goal]+'</b> '+e(a.reason)+
    (a.planId?' <a href="#run/'+a.planId+'">查看计划 →</a>':'')+
    ' <small>'+a.used+' / '+a.maxCalls+' 次 · '+(a.cost==null?'费用未知':'$'+a.cost.toFixed(4))+'</small>'+
    (a.state==='cancelled'||a.reason==='已完成'?'':(a.state==='active'?btn('暂停','pause'):'')+(done&&a.state==='paused'?btn('继续','resume'):'')+btn('取消任务','cancel')))+
    panel('budget','阶段与预算',line(a.steps.join(' → '))+(done&&a.state!=='cancelled'&&a.reason!=='已完成'?line(budget(a)+btn('更新并继续','resume')):'')+
    (a.rounds?line('已纠错并复查 '+a.fixed.length+' 条，等待人工采纳。'):'')+
    (t.design?.delta?line('保留 '+t.design.delta.retained.length+' 条，移出 '+t.design.delta.removed.length+' 条 · <a href="#review/'+t.design.delta.from+'">原任务</a>'):'')+
    t.events.slice(-8).map(x=>'<small>'+e(x.text)+'</small>').join(' · '))+'</section>';
}
function evaluate(v,tasks,e){
  const row=(name,r)=>line('<b>'+name+' · '+r.count+'</b> 召回 '+pct(r.recall)+'　误报 '+pct(r.falseRate)+'　漏判 '+r.fn+'　未评 '+r.unknown);
  const replay=v.comparisons.map(x=>line((x.split==='fixed'?'固定集':'留出集')+' · '+e(x.model||'—')+' / P'+(x.prompt??'—')+' / 记忆 '+(x.memory??0)+' · '+x.after.count+' 条　规则回放召回 '+pct(x.before.recall)+' → '+pct(x.after.recall)+'　误报 '+pct(x.before.falseRate)+' → '+pct(x.after.falseRate))).join('');
  const history=[...v.current,...v.snapshots].map(x=>line('<a href="#review/'+x.taskId+'">'+e(x.title)+'</a> '+
    ({holdout:'留出',fixed:'固定'}[x.split]||'当前')+' · '+e(x.model||'—')+' / P'+(x.prompt??'—')+' / 记忆 '+(x.memory??0)+
    '　采纳 '+pct(x.adoption)+'　修改 '+x.modified+'　设计覆盖 '+pct(x.coverage)+'　未复核 '+x.unknown+
    '　单条采纳 '+(x.cost==null?'—':'$'+x.cost.toFixed(5))+'　审核跨度 '+(x.reviewMinutes==null?'—':x.reviewMinutes.toFixed(1)+' 分'))).join('');
  return row('固定集',v.fixed)+row('留出集',v.holdout)+
    (tasks?line('<select name="sample" aria-label="已审核的用例">'+tasks+'</select><select name="split" aria-label="分组">'+opt('fixed','固定集')+opt('holdout','留出集')+'</select>'+btn('冻结已审样本','freeze')):'')+
    panel('history','按模型、提示版本和记忆版本比较',replay+history||'暂无数据')+
    line('历史缺陷关联 '+pct(v.linkedRate)+' · '+v.unlinked+' 条待补回归关联')+
    v.regression.map(x=>line(e(x.module)+' · '+x.count+'　'+e(x.examples.join('、')))).join('')+
    v.candidates.map(x=>line('<a href="#review/'+x.taskId+'">'+e(x.rule.action)+' → '+e(x.rule.expected)+'</a>　回放 '+x.before.tp+' → '+x.after.tp+' 命中 · '+(x.reason?e(x.reason):btn('核准 90 天','activate','data-id="'+x.key+'"')))).join('')+
    v.records.map(x=>line(e(x.action)+' → '+e(x.expected)+(v.active.includes(x.id)?btn('撤销','revoke','data-id="'+x.id+'"'):x.revoked?'已撤销':'已到期'))).join('');
}
function work(data,e){
  return data.work.map(w=>{
    const who=data.team.find(m=>m.key===w.assignee);
    const msg=who?'QA 待办 · '+who.name+' · '+(w.run?'执行':'审核')+' '+w.c.id+' · '+w.c.title:'';
    return '<div data-item="'+w.id+'">'+line('<b>'+e(who?.name||'成员已移除')+' · '+e(w.caseId)+' '+e(w.c.title)+'</b> '+e(({accepted:'已采纳',modified:'已修改',dismissed:'已驳回',passed:'通过',failed:'失败',blocked:'阻塞',pending:'待审核',not_run:'待执行',skipped:'跳过'})[w.status]||w.status)+
      (msg&&data.canNotify?btn('提醒预览','notify','data-preview="'+e(msg)+'"'):''))
      +panel(w.id,'操作与讨论',e(w.c.preconditions)+w.c.steps.map(s=>line(e(s.action)+' → '+e(s.expected))).join('')+
      data.events.filter(a=>a.target===w.target&&a.caseId===w.caseId&&a.op!=='assign').map(a=>line(e(a.operator.name)+' · '+e(a.note))).join('')+
      line('<input name="note" aria-label="评论或结果" placeholder="评论或实测结果">'+btn('评论','comment')+
        (w.run&&data.access!=='observer'?'<select name="status">'+opt('passed','通过')+opt('failed','失败')+opt('blocked','阻塞')+'</select>'+btn('记录结果','result'):
         !w.run&&['lead','admin'].includes(data.access)?'<select name="status">'+opt('accepted','采纳')+opt('dismissed','驳回')+'</select>'+btn('审核','review'):'')))+'</div>';
  }).join('');
}
function teamPanel(data,tasks,runs,e){
  if(!data.enabled)return '<p>单人模式。配置 TEAM_MODE=true 并重启后，可添加同企业飞书成员。</p>';
  const people=data.team.map(m=>opt(m.key,e(m.name))).join('');
  return line('<input name="memberName" aria-label="成员姓名" placeholder="姓名"><input name="openId" aria-label="飞书 Open ID" placeholder="飞书 Open ID"><select name="role">'+Object.entries(roles).map(([id,n])=>opt(id,n)).join('')+'</select>'+btn('添加或更新','member'))+
    data.team.map(m=>line(e(m.name)+' · '+roles[m.role]+btn('移除','remove','data-id="'+m.key+'"'))).join('')+
    (people&&(tasks||runs.length)?line('<select name="target">'+tasks+runs.map(r=>opt('run/'+r.id,'执行 · '+e(r.title))).join('')+'</select><input name="caseId" placeholder="TC001" aria-label="用例编号"><select name="assignee">'+people+'</select>'+btn('分派','assign')):'')+
    work(data,e)+panel('trail','操作记录',data.events.map(x=>line(e(x.time)+' · '+e(x.operator.name)+' · '+e(x.op)+' · '+e(x.note))).join(''));
}
export function memberPage(items,e){
  return '<main class="agent-guest"><h1>我的协作任务</h1>'+btn('刷新','refresh')+' '+btn('退出','logout')+items.map((x,i)=>
    '<section class="panel agent" data-team="'+i+'"><b>'+e(x.name)+' · '+roles[x.access]+'</b>'+(work(x,e)||'<p>暂无分派</p>')+'</section>').join('')+'</main>';
}
export function agentPanel(state,e){
  const data=state.agent;
  if(!data||!state.scope)return '';
  const suites=state.tasks.filter(t=>t.kind==='cases'&&t.status==='completed'&&!t.derivedFrom&&t.caseCount&&t.agent?.state!=='cancelled');
  const tasks=suites.map(t=>opt(t.id,e(t.title)+' · '+t.id.slice(0,6))).join('');
  const changes=data.watches.filter(w=>w.changed||w.error||w.visual?.unknown.length).length;
  const decisions=data.watches.map(w=>'<div data-watch="'+w.taskId+'">'+line('<a href="#review/'+w.taskId+'">'+e(suites.find(t=>t.id===w.taskId)?.title||'原任务')+'</a> '+
    e(new Date(w.time).toLocaleString())+(w.minutes?' · 每 '+w.minutes+' 分钟 '+btn('停止','stop'):'')+
    (w.error?e(w.error):'新增 '+w.addedCount+' · 移除 '+w.removedCount+' · 图或画板变化 '+w.visual.changed.length+' / 未知 '+w.visual.unknown.length+' · 影响 '+w.affected.length+' 条用例、'+w.plans.length+' 个计划')+
    (w.changed&&w.canDelta&&!w.visual.unknown.length?btn('生成增量草稿','delta'):''))+
    (w.changed?panel('diff'+w.taskId,'查看差异',w.removed.map(x=>line('− '+e(x))).join('')+w.changes.map(x=>line('+ '+x.type+' · '+e(x.after))).join('')+
      w.affected.map(x=>line('<a href="#review/'+x.taskId+'">'+e(x.id+' '+x.title)+'</a>')).join('')+w.plans.map(x=>line('<a href="#run/'+x.id+'">'+e(x.title)+'</a>')).join('')):'')+'</div>').join('');
  return '<section class="panel agent agent-grid">'+
    panel('goal','✦　目标任务',line('飞书文档链接 <input name="doc" type="url" aria-label="飞书文档链接"><select name="goal">'+opt('design','完成测试设计')+opt('review','评审需求')+opt('plan','审核后建计划')+'</select><select name="level">'+opt('assist','辅助 · 生成和复核')+opt('auto','自主 · 纠错与补缺')+opt('manual','分步确认')+'</select>'+btn('开始','start','',true))+
      line(budget()+'<label><input type="checkbox" name="visual" checked> 图片和画板</label>'+(data.second?'<label><input type="checkbox" name="second"> 争议项独立复核</label>':''))+
      '<small>预算为 0 时仅限次数。发布与采纳需确认。增量草稿沿用以上调用预算与自主程度。</small>')+
    panel('watch','变更追踪'+(changes?' · '+changes:''),(tasks?line('<select name="watch">'+tasks+'</select><select name="minutes">'+[[0,'仅本次'],[15,'每 15 分钟'],[60,'每小时'],[360,'每 6 小时'],[1440,'每天']].map(([id,n])=>opt(id,n)).join('')+'</select>'+btn('检查变更','scan')):'<p>生成用例后可开启追踪。</p>')+decisions)+
    panel('eval','评测与学习',evaluate(data.evaluation,tasks,e))+
    panel('team','团队协作'+(data.team.work.length?' · '+data.team.work.length:''),teamPanel(data.team,tasks,state.runs,e))+'</section>';
}

export function bindAgent({state,api,toast,loadRoute,navigate}){
  document.addEventListener('click',async ev=>{
    const el=ev.target.closest('[data-agent]');
    if(!el||el.disabled)return;
    const op=el.dataset.agent,box=el.closest('.agent'),v=k=>field(box,k);
    const post=(path,body)=>api(path,{method:'POST',body:JSON.stringify(body),headers:{'Idempotency-Key':crypto.randomUUID()}});
    el.disabled=true;
    try{
      if(op==='login'){location.assign((await post('/auth/feishu/start',{member:true})).authorizationUrl);return;}
      if(op==='logout'){await post('/auth/feishu/logout',{});location.reload();return;}
      if(op==='refresh')return await loadRoute();
      const summary=state.agent;
      const scope=state.login.member?state.inbox[Number(box.dataset.team)]:{projectId:state.scope.project.id,versionId:state.scope.version.id};
      const body={action:op};
      const endpoint='/agent/'+scope.projectId+'/'+scope.versionId;
      if(['pause','cancel','resume'].includes(op)){
        if(op==='cancel'&&!confirm('取消后无法续跑。已发出的请求可能产生费用。'))return;
        body.taskId=state.selected.id;
      }
      if(['start','resume','delta'].includes(op))Object.assign(body,{maxCalls:Number(v('maxCalls')),maxUsd:Number(v('maxUsd'))});
      if(op==='start'||op==='delta'){
        Object.assign(body,{url:v('doc'),level:v('level'),goal:op==='delta'?'design':v('goal'),includeVisuals:box.querySelector('[name=visual]').checked,second:!!box.querySelector('[name=second]')?.checked});
      }
      if(op==='scan')Object.assign(body,{taskId:v('watch'),minutes:Number(v('minutes'))});
      if(['stop','delta'].includes(op)){
        body.taskId=el.closest('[data-watch]').dataset.watch;
        body.time=summary.watches.find(w=>w.taskId===body.taskId).time;
        if(op==='delta'&&!confirm('将重新读取文档和图像生成独立草稿，最多调用 '+body.maxCalls+' 次。继续吗？'))return;
      }
      if(['freeze','activate','revoke'].includes(op)){
        if(op==='activate'&&!confirm('启用此回放通过的规则，应用于本版本后续目标任务？'))return;
        Object.assign(body,{revision:summary.evaluation.revision,confirm:true,taskId:v('sample'),split:v('split'),key:el.dataset.id,id:el.dataset.id});
      }
      if(['member','remove','assign','comment','notify','result','review'].includes(op)){
        const item=el.closest('[data-item]');
        const w=(state.login.member?scope:summary.team).work.find(w=>w.id===item?.dataset.item);
        Object.assign(body,{action:'team',op,projectId:scope.projectId,versionId:scope.versionId,
          name:v('memberName'),role:v('role'),openId:v('openId'),assignee:el.dataset.id||v('assignee'),
          target:w?.target||v('target')?.replace('run/',''),run:w?.run??v('target')?.startsWith('run/'),caseId:w?.caseId||v('caseId')});
        if(w)Object.assign(body,{note:field(item,'note'),status:field(item,'status'),revision:w.revision});
        if(op==='notify'){
          if(!confirm('确认发送以下消息到已配置的飞书群？\n'+el.dataset.preview))return;
          Object.assign(body,{assignment:w.id,confirm:true,preview:el.dataset.preview});
        }
        if(op==='remove'&&!confirm('移除成员并注销其会话？'))return;
      }
      const out=await post(state.login.member?'/team':endpoint,body);
      if(['start','delta'].includes(op))return navigate('review/'+out.id);
      await loadRoute();
      toast(op==='scan'?'检查完成':'已更新');
    }catch(err){toast(err.message);}
    finally{el.disabled=false;}
  });
}
