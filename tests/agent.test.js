import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sandbox,journey} from './fixtures/agent.mjs';
import {url,answer,rule,other,confirm} from './fixtures/design.mjs';
import {explicitRule} from '../src/rules.js';
import {parseSource,AppError} from '../src/review.js';
import {seedDelta,guard} from '../src/agent.js';
import {checkSuite} from '../src/case-checks.js';
import {hash} from '../src/review.js';
import {compareVisuals,boardNodeContext} from '../src/visual.js';
import {openDesign} from '../src/design.js';
import {evaluation} from '../src/evaluation.js';

async function setup(t,options){
  const f=await sandbox(options);
  t.after(f.close);
  return f;
}
test('目标 → 澄清 → 一轮修订 → 补缺和复核 → 审核建计划 → 冻结 → 定时检查 → 仅生成变化部分',async t=>{
  const f=await setup(t);
  const {copy,run}=await journey(f);
  assert.equal(copy.agent.used,3);
  assert.equal(run.summary.not_run,5);
  assert.equal((await f.action()).evaluation.fixed.tp,1);
  assert.equal(copy.quality.baselineComplete,false);
  assert.equal(copy.design.confirmed,false);
  assert.equal(copy.publish.status,'idle');
});
test('调用额度在请求前拦截，调整后不重复已完成阶段，取消后不能继续',async t=>{
  const f=await setup(t);
  let task=await f.start({maxCalls:1});
  const taskId=task.id;
  await f.edit(task,answer);
  task=await f.load(taskId);
  assert.match(task.design.error,/额度/);
  assert.equal(f.calls.length,1);
  await f.action({action:'resume',taskId,maxCalls:4});
  task=await f.load(taskId);
  assert.equal(task.agent.used,3);
  assert.equal(task.design.generated,true);
  await f.action({action:'pause',taskId});
  await f.edit(task,confirm(task),409);
  await f.action({action:'cancel',taskId});
  await f.action({action:'resume',taskId},409);
  await f.api('/tasks/'+taskId+'/publish',{},409);
});
test('价格未知和预算不足均在请求前停止',async t=>{
  const f=await setup(t);
  const task=await f.start({maxUsd:1});
  assert.equal(f.calls.length,0);
  assert.match(task.design.error,/价格/);
  assert.throws(()=>guard(task,{pricing:{},reserveUsd:1.5}),/预算/);
  await f.action({action:'start',url,maxCalls:0},400);
});
test('安全读重试，分步确认，重复提交复用任务，独立复核仅发争议项',async t=>{
  let reads=0;
  const f=await setup(t,{env:{REVIEWER_LLM_PROVIDER:'custom',REVIEWER_LLM_MODEL:'mock2',REVIEWER_LLM_BASE_URL:'http://127.0.0.1:2/v1',
    REVIEWER_LLM_API_MODE:'chat',REVIEWER_LLM_API_KEY:'mock2',REVIEWER_LLM_OUTPUT_FORMAT:'json_schema'},
    document:async u=>{if(!reads++)throw new AppError('sim',503);return parseSource(rule+'\n'+other,'模拟',u);}});
  const b={action:'start',url,level:'assist',second:true};
  const id=(await f.action(b,200,'unique-test')).id;
  assert.equal((await f.action(b,200,'unique-test')).id,id);
  let task=await f.load(id);
  assert.equal(reads,2);
  await f.edit(task,answer);
  await f.action({action:'resume',taskId:id});
  task=await f.load(id);
  assert.equal(task.design.error,undefined);
  assert.equal(task.design.stages.at(-1).independent,true);
  assert.equal(task.design.stages.at(-1).model,'mock2');
  assert.equal(task.design.second.TC001.verdict,'match');
  assert.deepEqual(task.checks.conflicts,['TC001']);
  assert.equal(f.calls.length,4);
});
test('执行中暂停不会重复计费已完成步骤',async t=>{
  const ready=Promise.withResolvers(),release=Promise.withResolvers();
  const f=await setup(t,{override:async (name,input,raw)=>{
    if(name==='design_points'){ready.resolve();await release.promise;return {...raw,questions:[]};}
  }});
  const taskId=(await f.action({action:'start',url})).id;
  await ready.promise;
  await f.action({action:'pause',taskId});
  release.resolve();
  const task=await f.load(taskId);
  assert.equal(task.agent.state,'paused');
  assert.equal(f.calls.length,1);
  await f.action({action:'resume',taskId});
  assert.equal((await f.load(taskId)).report.cases.length,1);
  assert.equal(f.calls.length,3);
});
test('评审目标不触发项目自动发布或下游生成',async t=>{
  const f=await setup(t);
  const r=await f.start({goal:'review'});
  const s=await f.edit(r,answer);
  assert.equal(s.next,undefined);
  assert.equal(f.calls.length,1);
  assert.equal(r.publish.status,'idle');
});
test('权限、迁移、组合和枚举只对明确的完整原句判定',()=>{
  const rows=[
    ['普通用户禁止导出。','以普通用户身份导出','允许导出','拒绝导出'],
    ['从草稿执行提交后状态变为待审。','在草稿状态执行提交','状态变为已通过','状态变为待审'],
    ['仅当登录且认证时允许提现，否则拒绝。','登录=是，认证=否，提现','允许提现','拒绝提现'],
    ['颜色仅允许红、蓝，其他值拒绝。','设置颜色为绿','允许提交','拒绝提交']];
  for(const [quote,action,wrong,correct] of rows){
    assert.equal(explicitRule(quote,action,wrong)?.expected,correct);
    assert.equal(explicitRule(quote,action,correct)?.match,true);
    assert.equal(explicitRule('示例：'+quote,action,wrong),null);
    assert.equal(explicitRule(quote,'若离线'+action,wrong),null);
  }
});
test('不同项目不可复用快照；重启中断不会自动再发付费请求',async t=>{
  const f=await setup(t);
  const a=await f.start();
  const v=await f.api('/projects/'+f.project.id+'/versions',{name:'Other'},201);
  await f.api('/agent/'+f.project.id+'/'+v.id,{action:'scan',taskId:a.id},403);
  f.app.store.change(a.id,x=>{x.status='reviewing';x.design.stages.at(-1).state='running';x.usage.calls[0].status='started';});
  f.app.store.recover();
  const saved=await f.load(a.id);
  assert.equal(saved.agent.state,'paused');
  assert.equal(saved.usage.calls[0].status,'interrupted');
  assert.equal(f.calls.length,1);
});
test('独立回放、人工核准、经验命中、撤销与留出隔离',async t=>{
  const f=await setup(t);
  const {t:task}=await journey(f);
  const store=f.app.store,scope=f.scope;
  const original=store.get(task.id);
  const create=()=>{
    const a=structuredClone(original);
    a.id=store.create(a.options,crypto.randomUUID()).task.id;
    a.generatedReport=structuredClone(a.report);
    const c=a.generatedReport.cases.at(-1);
    c.steps[0].expected='自动重试';
    a.report.cases=[a.report.cases.at(-1)];
    a.design.judgements={};
    return store.save(a);
  };
  const one=create(),two=create();
  const get=()=>evaluation(store,scope);
  const mutate=body=>evaluation(store,scope,{revision:get().revision,...body},{id:'mock'});
  mutate({action:'freeze',taskId:two.id,split:'fixed'});
  const item=get().candidates.find(x=>x.taskId===two.id||x.taskId===one.id);
  assert.equal(item.reason,'');
  assert.throws(()=>mutate({action:'activate',key:item.key}),/确认/);
  mutate({action:'activate',key:item.key,confirm:true});
  assert.equal(get().active.length,1);
  two.report=two.generatedReport;
  two.design.rules=get().records;
  assert.ok(checkSuite(two).findings.some(x=>x.code==='MEMORY'));
  mutate({action:'revoke',id:get().active[0]});
  assert.equal(get().active.length,0);
});
test('取消在途模型阶段后，记录用量但不采用返回结果',async t=>{
  const ready=Promise.withResolvers(),release=Promise.withResolvers();
  const f=await setup(t,{override:async name=>{
    if(name==='design_points'){ready.resolve();await release.promise;}
  }});
  const taskId=(await f.action({action:'start',url})).id;
  await ready.promise;
  await f.action({action:'cancel',taskId});
  release.resolve();
  const task=await f.load(taskId);
  assert.equal(task.agent.state,'cancelled');
  assert.equal(task.agent.used,1);
  assert.equal(task.design.points.length,0);
});
test('同一表格的表头改变时，旧行审批不能继承',async t=>{
  const f=await setup(t);
  const {t:old}=await journey(f);
  const row='|普通账号|只读|';
  old.source=parseSource('|角色|线上权限|\n'+row+'\n'+other,'原表',url);
  const point=old.design.points.at(-1);
  point.quote=row;
  const next={source:parseSource('|角色|内测权限|\n'+row+'\n'+other,'新表',url),kind:'cases'};
  openDesign(next);
  seedDelta(next,old);
  assert.ok(next.design.delta.changed.includes('line-2'));
  assert.equal(next.design.delta.retained.length,0);
});
test('画板预览未变但节点变化能检出，权限异常为未知',async()=>{
  const source=parseSource(rule+'\n<board token="abcdefghijk"/>','模拟',url);
  const nodes=[{id:'1',type:'text',text:{text:'重新登录'}}];
  const previous={visuals:[{id:'V001',kind:'whiteboard',token:'abcdefghijk',rendition:'preview',fingerprint:hash('mock'),nodeFingerprint:hash(JSON.stringify(boardNodeContext(nodes)))}]};
  const client={visualRequest:async (asset,n)=>n?nodes:{buffer:Buffer.from('mock'),rendition:'preview'}};
  assert.deepEqual((await compareVisuals(source,previous,client)).changed,[]);
  nodes[0].text.text='免登录';
  assert.deepEqual((await compareVisuals(source,previous,client)).changed,['V001']);
  assert.deepEqual((await compareVisuals(source,previous,{})).unknown,['V001']);
});
