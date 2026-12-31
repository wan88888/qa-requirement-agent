import assert from 'node:assert/strict';
import {fixture,answer,confirm,batch,url,draft,rule,other} from './design.mjs';
import {parseSource} from '../../src/review.js';

export async function sandbox(opts={}){
  let content=rule+'\n'+other;
  const appended='仅限管理员创建个人资料，普通用户不得新建。';
  const f=await fixture({versionName:'SIM-1.7',document:async u=>parseSource(content,'模拟个人资料',u),
    override(name,input,raw){
      if(name==='design_points'&&input.blocks.some(x=>x.text===appended))return {questions:[],points:[{
        quote:appended,blockId:'line-3',kind:'permission',title:'管理员创建资料',expected:'允许创建'}]};
      if(name==='test_cases'&&input.points.length===1)return {...raw,cases:[draft(input.points[0])]};
    },...opts});
  const path='/agent/'+f.scope.projectId+'/'+f.scope.versionId;
  const action=(body,status=200,key=crypto.randomUUID())=>f.api(path,body,status,body?'POST':'GET',key);
  const start=async extra=>f.load((await action({action:'start',level:'auto',url,goal:'plan',...extra})).id);
  return {...f,action,start,modify:()=>{content+='\n'+appended;},reset:()=>{content=rule+'\n'+other;}};
}

export async function journey(f){
  const {api,edit,action,load,start,calls}=f;
  let t=await start();
  assert.equal(t.design.waiting,true);
  t=await load((await edit(t,answer)).id);
  assert.equal(t.design.error,undefined);
  assert.equal(t.agent.rounds,1);
  assert.equal(t.report.cases[0].steps[0].expected,'拒绝保存');
  assert.equal(t.quality.feedback.TC001,undefined);
  assert.equal(t.checks.conflicts.length,0);
  t=await load((await edit(t,confirm(t))).id);
  assert.equal(t.design.error,undefined);
  assert.equal(t.report.cases.length,5);
  assert.equal(t.usage.calls.length,5);
  assert.equal(t.publish.status,'idle');
  t=await edit(t,batch(t));
  const run=await api('/runs/'+t.next.id);
  assert.equal(run.summary.not_run,5);
  const taskId=t.id;
  const first=await action({action:'scan',taskId,minutes:15});
  assert.equal(first.changed,false);
  const watch=f.app.store.listEntities('watch')[0];
  watch.time=new Date(0).toISOString();f.app.store.saveEntity(watch);
  await f.app.agentTick();
  assert.notEqual(f.app.store.listEntities('watch')[0].time,watch.time);
  assert.equal(calls.length,5);
  const revision=(await action()).evaluation.revision;
  await action({action:'freeze',taskId,revision,split:'fixed'});
  const ev=(await action()).evaluation;
  assert.equal(ev.fixed.count,5);
  assert.equal(ev.fixed.tp,1);
  await action({action:'freeze',taskId,revision:ev.revision,split:'holdout'},409);
  f.modify();
  const scan=await action({action:'scan',taskId,minutes:0});
  assert.equal(scan.addedCount,1);
  const delta=await action({action:'delta',time:scan.time,taskId});
  const copy=await load(delta.id);
  assert.equal(copy.design.error,undefined);
  assert.equal(copy.report.cases.length,6);
  assert.equal(copy.design.delta.retained.length,5);
  assert.equal(copy.design.questions[0].inherited,true);
  assert.equal(copy.design.questions[0].answer,answer.note);
  assert.equal((await action({action:'delta',time:scan.time,taskId})).id,copy.id);
  assert.equal(calls.length,8);
  assert.equal(copy.quality.feedback.TC001.status,'accepted');
  assert.equal(copy.quality.feedback.TC006,undefined);
  assert.equal(calls[5].input.blocks.length,1);
  assert.equal(calls[6].input.points.length,1);
  assert.equal(calls[7].input.cases.length,1);
  assert.equal((await api('/runs')).length,1);
  assert.equal((await load(taskId)).report.cases.length,5);
  return {t,run,ev,copy};
}
