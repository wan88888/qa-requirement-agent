import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server.js';
import { configuration } from '../src/integrations.js';
import { qualityBoard, summarize } from '../public/overview.js';
import { parseSource } from '../src/review.js';
import { FeishuAuth, oauthConfiguration } from '../src/feishu-auth.js';

const version='SIM-1.6.2', url='https://sandbox.feishu.cn/base/sim?table=tblSim';
const actor='模拟审核员';
const fields={title:'标题',severity:'等级',status:'状态',description:'备注'};
const sample={action:'create',version,url,caseId:'TC001',title:'重复通知触发两次',status:'待处理',severity:'P0',description:'模拟步骤与实际结果',confirm:true};
const other={record_id:'SIM-999',fields:{版本:[version+'0'],状态:'已修复',等级:'P1',标题:'其他版本'}};
const existing={record_id:'SIM-100',fields:{版本:[version],状态:'处理中',等级:'P1',标题:'模拟超时'}};
const choice=(field_name,values,type=3)=>({field_name,type,property:{options:values.map(name=>({name}))}});
const schema=[{field_name:'标题',type:1},{field_name:'备注',type:1},choice('等级',['P0','P1']),choice('版本',[version,version+'0'],4),choice('状态',['待处理','处理中','待回归','已关闭'])];

async function fixture(t,{manual=true}={}) {
  const directory=mkdtempSync(join(tmpdir(),'v12-qa-'));
  const rows=structuredClone([other,existing]), writes=[];
  const control={searches:0,updates:[]};
  const quote='支付结果通知按订单去重，超时允许重试，支付失败不发放权益。';
  const client={
    close:async()=>{},
    fetchDocument:async source=>parseSource(quote+'页面展示最新状态。','【模拟】支付',source),
    config:{token:'sim',fetchImpl:async (target,options)=>{
      const path=new URL(target), ok=data=>Response.json({code:0,data});
      const endpoint=path.pathname.split('/tblSim/').pop();
      if (endpoint==='records/search')control.searches++;
      if(endpoint==='records/SIM-100'&&options.method==='PUT'){
        const patch=JSON.parse(options.body);control.updates.push(patch);
        Object.assign(rows[1].fields,patch.fields);
        if(control.lostPut)throw Error('timeout');
        return ok({record:rows[1]});
      }
      if (endpoint==='records') {
        writes.push({token:path.searchParams.get('client_token'),...JSON.parse(options.body)});
        if(control.wait) await control.wait();
        if(control.deny) return Response.json({code:99991672,msg:'private'},{status:403});
        const record={record_id:'SIM-'+(100+writes.length),fields:writes.at(-1).fields};
        rows.push(record);
        if(control.timeout)throw Error('simulated lost response');
        return ok({record});
      }
      if (endpoint==='records/search' && control.lostRead) throw Error('simulated read failure');
      const items=endpoint==='fields'?schema:endpoint.endsWith('/tables')?[{table_id:'tblSim',name:'模拟缺陷'}]:endpoint==='records/search'?rows:null;
      assert.ok(items);
      return ok({items,has_more:false});
    }},
  };
  const app=createApp({
    directory,requireLogin:false,clientFactory:()=>client,
    config:configuration({LLM_API_KEY:'sim',LLM_MODEL:'sim',...(manual?{FEISHU_USER_ACCESS_TOKEN:'sim'}:{FEISHU_MCP_BEARER_TOKEN:'sim'})}),
    caseGenerator:async()=>({summary:'模拟用例',limitations:[],cases:['重复通知','超时','支付失败','重复条目','待确认'].map(title=>({
      title,quote,module:'模拟支付',category:'功能',priority:'P1',preconditions:'模拟账号',steps:[{action:'模拟操作',expected:'模拟预期'}],assumptions:[],
    }))}),
    bugGenerator:async()=>({summary:'模拟复测报告',limitations:[],risks:[]}),
  });
  app.server.listen(0,'127.0.0.1');await once(app.server,'listening');
  t.after(async()=>{
    await app.idle();await new Promise(resolve=>app.server.close(resolve));
    app.store.close();rmSync(directory,{recursive:true,force:true});
  });
  async function api(path,body,status=200,method=body?'POST':'GET') {
    const res=await fetch('http://127.0.0.1:'+app.server.address().port+'/api'+path,{
      method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error',
    });
    const data=res.headers.get('content-type').startsWith('text/')?await res.text():await res.json();
    assert.equal(res.status,status,path+' '+(data.error||''));
    return data;
  }
  const project=await api('/projects',{name:'【模拟】支付',defaults:{bugUrl:url,fields,versionField:'版本',closedStatuses:['已关闭'],retestStatuses:['待回归']}},201);
  const release=await api('/projects/'+project.id+'/versions',{name:version},201);
  const scope={projectId:project.id,versionId:release.id};
  const createTask=async input=>{
    const {id}=await api('/tasks',{...scope,mode:'live',includeVisuals:false,...input},202);
    await app.idle();
    const task=await api('/tasks/'+id);assert.equal(task.status,'completed',task.error);return task;
  };
  const task=await createTask({kind:'cases',deferDestination:true,url:'https://sandbox.feishu.cn/docx/sim'});
  const batch=(targetIds,revision=0,status='accepted',expected=200)=>api('/tasks/'+task.id+'/quality',{
    action:'batch-feedback',actor,note:'模拟评审',status,targetIds,revision,
  },expected,'PATCH');
  const approved=await batch(['TC001','TC002','TC003']);
  const plan=await api('/runs',{taskId:task.id,qualityRevision:1,environment:'模拟',build:'SIM-01',owner:actor},201);
  const path='/runs/'+plan.id;
  const results=await api(path+'/results',{revision:0,rows:plan.cases.map(({id},i)=>({caseId:id,tester:actor,actual:'模拟结果',status:['failed','blocked','passed'][i]}))});
  const defect=(input,expected=200)=>api(path+'/defects',{projectRevision:0,revision:results.revision,...input},expected);
  return {app,api,batch,task,approved,project,rows,writes,path,defect,control,createTask,plan};
}

test('V1.2 批量审核原子校验、逐项审计、拒绝覆盖历史和过期修订',async t=>{
  const {batch,approved,plan,api,task}=await fixture(t);
  assert.equal(plan.cases.length,3);
  assert.equal(approved.quality.audit.length,3);
  assert.equal(new Set(approved.quality.audit.map(i=>i.batchId)).size,1);
  await batch(['TC004','TC001'],1,'dismissed',400);
  await batch(['TC004','TC004'],1,'accepted',400);
  await batch(['TC004'],0,'accepted',409);
  assert.equal((await api('/tasks/'+task.id)).qualitySummary.pendingItems,2);
  const dismissed=await batch(['TC004','TC005'],1,'dismissed');
  assert.equal(dismissed.qualitySummary.rejected,2);
  assert.equal(dismissed.qualitySummary.adoptedItems,3);
});

test('V1.2 精确筛选、创建回填、关联、状态同步、复测、看板与报告',async t=>{
  const {defect,rows,writes,path,api,project,createTask,plan}=await fixture(t);
  const list=await defect({action:'sync'});
  assert.deepEqual(list.records.map(r=>r.id),['SIM-100']);
  await defect({action:'link',id:'SIM-999',caseId:'TC002'},400);
  const metadata=await defect({action:'schema'});
  assert.deepEqual(metadata.fields.severity.options,['P0','P1']);
  for (const invalid of [{confirm:false},{url:url+'1'},{version:version+'0'},{severity:'未知'},{caseId:'TC003'},{status:'已关闭'},{caseId:'TC004'}]) {
    await defect({...sample,...invalid},400);
  }
  await defect({...sample,projectRevision:3},409);
  assert.equal(writes.length,0);
  const created=await defect(sample);
  assert.equal(created.verified,true);
  assert.equal(created.run.defectInfo.stats.total,2);
  assert.deepEqual(created.run.results.TC001.bugIds,['SIM-101']);
  assert.match(writes[0].token,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.deepEqual(writes[0].fields,{标题:sample.title,等级:'P0',备注:sample.description,状态:sample.status,版本:[version]});
  await defect(sample,409);
  await defect({...sample,revision:created.run.revision},409);
  assert.equal(writes.length,1);
  const link=await defect({action:'link',id:'SIM-100',caseId:'TC002',revision:created.run.revision});
  assert.deepEqual(link.run.results.TC002.bugIds,['SIM-100']);
  rows[2].fields.状态='待回归';
  const sync=await defect({action:'sync',revision:link.run.revision});
  assert.deepEqual(sync.run.defectInfo.retest,['TC001']);
  assert.equal(sync.run.results.TC001.status,'failed');
  const rev=sync.run.revision;
  assert.equal((await defect({action:'sync',revision:rev})).run.revision,rev);
  const report=await createTask({kind:'bugs',runId:plan.id,confirmScope:true,actor,runRevision:rev});
  const after=await api(path+'/results',{revision:rev,rows:[{caseId:'TC001',status:'passed',tester:actor,actual:'复测只开通一次'}]});
  assert.deepEqual(after.results.TC001.bugIds,['SIM-101']);
  assert.deepEqual(after.defectInfo.retest,[]);
  assert.equal(after.summary.passRate,1);
  assert.equal((await api('/tasks/'+report.id)).executionSummary.passRate,0.5);
  assert.ok(summarize(await api('/tasks'),await api('/runs')).todo.some(t=>t.action==='更新快照'));
  rows[2].fields.状态='已关闭';
  const closed=await defect({action:'sync',revision:after.revision});
  const board=qualityBoard(await api('/tasks'),await api('/runs'),{project});
  assert.equal(board.stats.total,2);
  assert.equal(board.stats.closed,1);
  assert.equal(board.source,'缺陷同步');
  const fresh=await createTask({kind:'bugs',runId:plan.id,confirmScope:true,actor,runRevision:closed.run.revision});
  const markdown=await api('/tasks/'+fresh.id+'/export?format=markdown');
  assert.match(markdown,/SIM-101（已匹配本报告） · 已关闭/);
  assert.match(markdown,/100\.0%/);
  assert.equal(fresh.report.stats.unclosed,1);
  assert.equal(fresh.publish.status,'idle');
  assert.equal(fresh.usageSummary.calls,0);
  assert.equal(writes.length,1);
  t.diagnostic(JSON.stringify({writeCount:writes.length,linked:closed.run.defectInfo.linked,queue:sync.run.defectInfo.retest,after:after.summary,stats:fresh.report.stats}));
});

test('V1.2 无写权限仍可同步，不发送创建请求',async t=>{
  const {defect,writes}=await fixture(t,{manual:false});
  await defect({action:'sync'});await defect(sample,403);assert.equal(writes.length,0);
});

test('V1.2 远端成功但响应丢失时阻止重建，通过搜索关联恢复',async t=>{
  const {control,writes,defect,path,api}=await fixture(t);
  control.timeout=true;
  const error=await defect(sample,502);
  assert.equal(error.code,'DEFECT_UNCERTAIN');
  await defect({...sample,title:'修改过的标题'},409);
  const state=await api(path);
  assert.ok(state.defectWrite.token);
  const linked=await defect({action:'link',id:'SIM-101',caseId:'TC001',token:state.defectWrite.token});
  assert.equal(linked.run.defectWrite,undefined);
  assert.equal(writes.length,1);
  assert.deepEqual(linked.run.results.TC001.bugIds,['SIM-101']);
});

test('V1.2 写入中拒绝并发提交与改动表配置，明确拒绝后可重试',async t=>{
  const {control,writes,defect,project,path,api,task}=await fixture(t);
  const second=await api('/runs',{taskId:task.id,environment:'模拟',build:'SIM-02',owner:actor},201);
  const started=Promise.withResolvers(), resume=Promise.withResolvers();
  control.wait=async()=>{started.resolve();await resume.promise;};
  control.deny=true;
  const first=defect(sample,502);
  await started.promise;
  try {
    await defect(sample,409);
    await api('/runs/'+second.id+'/defects',{action:'sync',projectRevision:0,revision:0},409);
    await api('/projects/'+project.id,{revision:0,defaults:{bugUrl:''}},409,'PATCH');
    await api(path+'/results',{revision:1,rows:[]},409);
  } finally {resume.resolve();}
  assert.equal((await first).code,'FEISHU_PERMISSION_DENIED');
  control.deny=false;
  await defect(sample);
  assert.equal(writes.length,2);
});

test('V1.2 新增权限仅按需申请，普通登录保留只读范围',t=>{
  const directory=mkdtempSync(join(tmpdir(),'v12-auth-'));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const auth=new FeishuAuth({directory,config:oauthConfiguration({FEISHU_APP_ID:'sim',FEISHU_APP_SECRET:'sim'})});
  const url=write=>new URL(auth.start('http://127.0.0.1:3210',write).authorizationUrl).searchParams.get('scope').split(' ');
  assert.ok(!url(false).includes('base:record:create'));
  assert.ok(url(true).includes('base:record:create'));
  assert.ok(!url(true).includes('bitable:app'));
});

test('V1.2 新增后回读失败保留编号和回执，不重建，下一次同步可恢复',async t=>{
  const {control,defect,writes}=await fixture(t);
  control.lostRead=true;
  const result=await defect(sample);
  assert.equal(result.verified,false);
  assert.deepEqual(result.run.results.TC001.bugIds,['SIM-101']);
  assert.equal(result.run.defectInfo.stats,undefined);
  await defect({...sample,revision:result.run.revision},409);
  control.lostRead=false;
  const synced=await defect({action:'sync',revision:result.run.revision});
  assert.equal(synced.run.defectInfo.stats.total,2);
  assert.equal(writes.length,1);
});

test('V1.2 空版本同步保留关联并提示未匹配，不误报零缺陷',async t=>{
  const {defect,rows}=await fixture(t);
  const {run}=await defect({action:'link',caseId:'TC001',id:'SIM-100'});
  rows.length=0;
  const synced=await defect({action:'sync',revision:run.revision});
  assert.equal(synced.run.defectInfo.stats,null);
  assert.deepEqual(synced.run.defectInfo.unmatched,['SIM-100']);
  assert.deepEqual(synced.run.defectInfo.retest,[]);
  assert.equal(synced.run.results.TC001.status,'failed');
});

test('V1.3 后台按版本合并读取，跨周期重开与关闭只写确认过的状态列',async t=>{
  const {app,project,api,path,task,rows,control,defect}=await fixture(t);
  await defect({action:'link',caseId:'TC001',id:'SIM-100'});
  await api('/projects/'+project.id,{revision:0,defaults:{autoSync:true,reopenStatus:'处理中',closeStatus:'已关闭'}},200,'PATCH');
  const second=await api('/runs',{taskId:task.id,qualityRevision:1,environment:'回归',build:'R',owner:'模拟'},201);
  rows[1].fields.状态='待回归';
  const count=control.searches;
  await app.tick(0);await app.tick(60000);
  assert.equal(control.searches-count,1);
  let run=await api(path);
  assert.deepEqual(run.defectInfo.retest,['TC001']);
  assert.equal((await api('/runs/'+second.id)).defectInfo.stats.total,1);
  const write=(to,expected=200,extra={})=>defect({action:'update',id:'SIM-100',caseId:'TC001',version,url,from:'待回归',to,confirm:true,projectRevision:1,revision:run.revision,...extra},expected);
  const result=async status=>run=await api(path+'/results',{revision:run.revision,rows:[{caseId:'TC001',status,actual:'复测',tester:actor}]});
  await write('处理中',400);
  await result('failed');
  await write('处理中',400,{confirm:false});await write('已关闭',400);
  rows[1].fields.状态='已关闭';
  await write('处理中',409);assert.equal(control.updates.length,0);
  rows[1].fields.状态='待回归';run=(await write('处理中')).run;
  assert.deepEqual(control.updates,[{fields:{状态:'处理中'}}]);
  assert.deepEqual(run.defectInfo.retest,[]);
  rows[1].fields.状态='待回归';
  await app.tick(300000);run=await api(path);await write('处理中',400);
  await result('passed');
  assert.deepEqual(run.defectInfo.pendingReview,['TC001']);
  assert.match(summarize([],await api('/runs')).todo.find(t=>t.to==='run/'+run.id).label,/待核对写回/);
  control.lostPut=true;
  assert.equal((await write('已关闭',502)).code,'STATUS_UNCERTAIN');
  assert.ok((await api(path)).statusPending);
  await app.tick(600000);
  run=await api(path);
  assert.equal(run.statusPending,undefined);assert.equal(run.statusWrites.at(-1).observed,'已关闭');
  assert.deepEqual(run.defectInfo.pendingReview,[]);
  assert.equal(control.updates.length,2);assert.equal(run.defectInfo.open,0);
});

test('V1.3 关闭后台同步的旧项目保持不变，读取失败保留快照并记录异常',async t=>{
  const {app,project,path,api,control,defect}=await fixture(t);
  await app.tick(0);assert.equal(control.searches,0);
  await defect({action:'sync'});
  await api('/projects/'+project.id,{revision:0,defaults:{autoSync:true}},200,'PATCH');
  control.lostRead=true;await app.tick(1000);
  const r=await api(path);assert.ok(r.syncError);assert.equal(r.defectInfo.stats.total,1);
  control.lostRead=false;await app.tick(301000);assert.equal((await api(path)).syncError,undefined);
});

test('V1.3 截图只允许本计划本用例引用，拒绝伪造图片',async t=>{
  const {app,api,path}=await fixture(t);
  const sharp=(await import('sharp')).default;
  const png=await sharp({create:{width:32,height:32,channels:3,background:'#085'}}).png().toBuffer();
  const endpoint='http://127.0.0.1:'+app.server.address().port+'/api'+path+'/evidence/';
  const upload=body=>fetch(endpoint+'TC001',{method:'POST',body,headers:{'Content-Type':'image/png'}});
  assert.equal((await upload('bad')).status,400);
  const file=await (await upload(png)).json();
  const response=await fetch(endpoint+file.id);assert.equal(response.headers.get('content-type'),'image/png');
  const attach=(caseId,code)=>api(path+'/results',{revision:1,rows:[{caseId,status:'failed',tester:actor,actual:'模拟',attachments:[file.id]}]},code);
  await attach('TC002',400);
  const r=await attach('TC001',200);assert.deepEqual(r.results.TC001.attachments,[file.id]);
  assert.equal(r.history.at(-1).operator.id,'local');
  const clear=await api(path+'/results',{revision:r.revision,rows:[{...r.results.TC001,attachments:[]}]});
  assert.deepEqual(clear.results.TC001.attachments??[],[]);
  assert.deepEqual(clear.history.at(-1).before.attachments,[file.id]);
});
