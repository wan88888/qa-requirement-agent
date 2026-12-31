
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {createApp} from '../../src/server.js';
import {configuration} from '../../src/integrations.js';
import {parseSource} from '../../src/review.js';
export const url='https://sandbox.feishu.cn/docx/sim';
export const rule='昵称长度为 2 到 8 个字符，含两端，超限拒绝保存。';
export const other='离线时保留草稿，恢复连接后允许手动重试。';
const rules=[{blockId:'line-1',quote:rule,title:'昵称长度'},{blockId:'line-2',quote:other,title:'离线重试'}];
const question={title:'联网后是否自动重试？',sources:[{blockId:'line-2',quote:other}],blocking:true,choices:['仅手动重试','自动重试一次']};
export function draft(p,wrong=false){
  return {blockId:p.blockId,quote:p.quote,pointIds:[p.id],title:p.title,category:'功能',priority:'P1',module:'模拟设置',
    preconditions:'模拟账号',steps:[p.value==null?{action:'断网编辑，恢复网络',expected:'草稿保留，可手动重试'}:
    {action:'输入 '+p.value+' 个字符并保存',expected:wrong?'保存成功':p.expected+'保存'}],assumptions:[]};
}
function output(name,input){
  if(name==='requirement_review')return {rules,questions:[question,question],issues:[],summary:'模拟评审'};
  if(name==='design_points')return {points:rules.map((r,i)=>({...r,kind:i?'exception':'boundary',expected:i?'手动重试':'范围内可保存'})),questions:input.answers.length?[]:[question]};
  if(name==='case_review')return {results:input.cases.map(c=>({caseId:c.id,verdict:'match',quote:c.quote,stepIndex:0,suggestion:'',reason:'模拟模型误判'}))};
  return {summary:'模拟用例',limitations:[],cases:name==='case_gap'?input.points.map(p=>draft(p)):[draft(input.points[3]||input.points[0],true)]};
}
export async function fixture({env={},versionName='SIM-1.6',document,override,fetchImpl,bugUrl='https://sandbox.feishu.cn/base/sim?table=tblSim',defaults={},qaFactory}={}){
  const directory=mkdtempSync(join(tmpdir(),'qa16-sim-'));
  const calls=[];
  const modelFetch=async(_,opts)=>{
    const req=JSON.parse(opts.body),name=req.response_format.json_schema.name,input=JSON.parse(req.messages[1].content);
    calls.push({name,input});
    const raw=output(name,input);
    const result=await override?.(name,input,raw)??raw;
    return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(result)}}],usage:{prompt_tokens:100,completion_tokens:50}});
  };
  const config=configuration({LLM_PROVIDER:'custom',LLM_API_MODE:'chat',LLM_OUTPUT_FORMAT:'json_schema',LLM_BASE_URL:'http://127.0.0.1:1/v1',LLM_MODEL:'mock',LLM_API_KEY:'mock',FEISHU_USER_ACCESS_TOKEN:'sim'});
  const app=createApp({env,directory,requireLogin:false,config,modelFetch,qaFactory,
    clientFactory:()=>({fetchDocument:document|| (async u=>parseSource(rule+'\n'+other,'【模拟】个人设置',u)),config:{token:'sim',fetchImpl:fetchImpl||(()=>{throw Error('禁止访问飞书');})},close:async()=>{}})});
  app.server.listen(0,'127.0.0.1');await once(app.server,'listening');
  const host='http://127.0.0.1:'+app.server.address().port;
  async function api(path,body,status=200,method=body?'POST':'GET',key){
    const res=await fetch(host+'/api'+path,{method,headers:{'Content-Type':'application/json',...(key?{'Idempotency-Key':key}:{})},body:JSON.stringify(body)});
    const data=res.headers.get('content-type').startsWith('text/')?await res.text():await res.json();
    assert.equal(res.status,status,path+' '+(data.error||''));
    return data;
  }
  const project=await api('/projects',{name:'模拟增强验收',defaults:{enhanced:true,aiReview:true,autoGap:true,autoCases:true,autoPlan:true,environment:'模拟',build:'SIM',bugUrl,fields:{title:'标题',status:'状态',severity:'等级',module:'模块',description:'备注'},versionField:'版本号',closedStatuses:['验收通过'],closeStatus:'验收通过',retestStatuses:['待复测'],...defaults}},201);
  const version=await api('/projects/'+project.id+'/versions',{name:versionName},201);
  const scope={projectId:project.id,versionId:version.id};
  const load=async id=>{await app.idle();const t=await api('/tasks/'+id);assert.equal(t.status,'completed',t.error);return t;};
  const create=async (input={})=>load((await api('/tasks',{...scope,mode:'live',sourceType:'feishu',includeVisuals:false,url,deferDestination:true,...input},202)).id);
  const edit=(t,body,status)=>api('/tasks/'+t.id+'/quality',{actor:'模拟',revision:t.quality.revision,note:'已核对模拟原文',...body},status,'PATCH');
  const close=async()=>{await app.idle();await new Promise(r=>app.server.close(r));app.store.close();rmSync(directory,{recursive:true,force:true});};
  return {project,version,scope,app,host,api,load,create,edit,close,calls,config};
}
export const answer={action:'answer-question',questionId:'Q1',status:'answered',note:'仅手动重试'};
export const confirm=t=>({action:'confirm-points',pointIds:t.design.points.map(p=>p.id)});
export const batch=t=>({action:'batch-feedback',targetIds:t.report.cases.map(c=>c.id),status:'accepted'});
export async function scenario(f){
  const {create,edit,api,calls,load}=f;
  const review=await create();
  assert.equal(review.design.questions.length,1);
  const wait=await edit(review,{...answer,status:'deferred'});
  assert.equal(wait.next,undefined);
  const answered=await edit(wait,{...answer,lesson:{title:'联网重试',content:answer.note,versionId:f.version.id}});
  assert.ok(answered.next?.id,answered.automationError);
  let t=await load(answered.next.id);
  assert.equal(t.design.error,undefined);
  assert.equal(t.design.stages.at(-1).state,'completed');
  assert.equal(t.design.judgements.TC001.verdict,'match');
  assert.deepEqual(t.design.points.map(p=>p.value),[1,2,8,9,null],t.design.error);
  assert.equal(t.checks.metrics.functional.ratio,null);
  assert.deepEqual(t.checks.blocked,['TC001'],t.design.error);
  await edit(t,batch(t),409);
  await api('/tasks/'+t.id+'/publish',{},409);
  const patch=t.checks.findings.find(x=>x.code==='RANGE_OUTCOME_CONFLICT');
  t=await edit(t,{action:'apply-suggestion',findingId:patch.id});
  assert.equal(t.report.cases[0].steps[0].expected,'拒绝保存');
  t=await load((await edit(t,confirm(t))).id);
  assert.equal(t.report.cases.length,5,t.design.error);
  assert.deepEqual(t.checks.gaps,[]);
  assert.equal(t.checks.metrics.functional.ratio,0);
  assert.equal(t.report.cases[0].steps[0].expected,'拒绝保存');
  assert.equal(t.usage.calls.length,4);
  t=await edit(t,batch(t));
  assert.equal(t.next,undefined);
  assert.equal(t.checks.metrics.functional.ratio,1);
  t=await edit(t,{action:'waive-review',caseIds:t.checks.missing});
  assert.equal(t.next?.kind,'run',t.automationError);
  const run=await api('/runs/'+t.next.id);
  assert.equal(run.designSnapshot.metrics.functional.num,5);
  assert.equal(run.summary.not_run,5);
  assert.deepEqual(calls.map(c=>c.name),['requirement_review','design_points','test_cases','case_review','case_gap']);
  return {review:answered,t,run};
}
