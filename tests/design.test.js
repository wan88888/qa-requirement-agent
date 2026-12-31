
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,scenario,draft,answer,confirm,batch,rule,other} from './fixtures/design.mjs';
import {checkSuite,gate,interval,measure} from '../src/case-checks.js';
import {selectTargets,stageInput} from '../src/design.js';
import {compareVisuals} from '../src/visual.js';
import {parseSource,hash} from '../src/review.js';
import {compareDocument} from '../src/desk.js';
import {writeCaseMindnote,nodeText} from '../src/qa-workflows.js';
import {summarize} from '../public/overview.js';

async function setup(t,options){
  const f=await fixture(options);
  t.after(f.close);return f;
}
const noQuestions=(name,input,raw)=>{
  if(name==='design_points')raw.questions=[];
  return raw;
};
const direct={kind:'cases',autoGap:false,aiReview:false};
const fix=(f,t)=>f.edit(t,{action:'apply-suggestion',findingId:t.checks.findings.find(x=>x.code==='RANGE_OUTCOME_CONFLICT').id});
const key='test-stage-001';

test('增强全链路 · 回答入库、冲突保护、追加草稿、审核后自动建计划与历史冻结',async t=>{
  const f=await setup(t);
  const {t:suite,run,review}=await scenario(f);
  const {api,edit}=f;
  const list=await api('/tasks');
  assert.equal(list[0].design,undefined);
  assert.equal(summarize(list,await api('/runs')).todo.some(x=>x.label.includes('待澄清')),false);
  const learning=await api('/learning/'+f.project.id+'/'+f.version.id);
  assert.ok(learning.entries.some(e=>e.content===answer.note));
  assert.equal(learning.metrics[0].designs[0].added,4);
  assert.equal(suite.usageSummary.unknown,4);
  assert.equal(suite.design.questions[0].answer,answer.note);
  assert.equal(f.calls[1].input.answers[0].answer,answer.note);
  assert.deepEqual(f.calls[4].input.points.map(x=>x.id),['TP001','TP002','TP003','TP005']);
  assert.equal(f.calls[4].input.blocks,undefined);
  assert.equal((await api('/tasks/'+suite.id+'/design')).checks.metrics.exception.num,1);
  assert.match(await api('/tasks/'+suite.id+'/export?format=markdown'),/TP005/);
  const retracted=await edit(review,{...answer,status:'pending'});
  assert.equal(retracted.checks.open,1);
  assert.equal((await api('/learning/'+f.project.id+'/'+f.version.id)).entries[0].obsolete,true);
  await edit(suite,{...answer,status:'pending'});
  assert.deepEqual(await api('/runs/'+run.id),run);
  assert.equal(f.calls.length,5);
});

test('直连入口 · 等待澄清不收费，续跑复用测试点，同键幂等，过期修订被拒绝',async t=>{
  const f=await setup(t);
  let s=await f.create(direct);
  const path='/tasks/'+s.id+'/design/resume';
  assert.equal(s.design.waiting,true);
  await f.api(path,{revision:0},409,'POST',key);
  assert.equal(f.calls.length,1);
  s=await f.edit(s,answer);
  await f.edit(s,{...answer,revision:0},409);
  const request={revision:s.quality.revision};
  const res=await f.api(path,request,202,'POST',key);
  assert.ok(res.stageId);
  await f.api(path,request,200,'POST',key);
  await f.api(path,{...request,extra:1},409,'POST',key);
  s=await f.load(s.id);
  await f.api(path,request,409,'POST',key+'2');
  assert.equal(s.design.generated,true);
  assert.deepEqual(f.calls.map(c=>c.name),['design_points','test_cases']);
  assert.equal(f.calls[1].input.answers[0].answer,answer.note);
  assert.equal((await f.api('/tasks/'+s.id+'/design')).stages.length,2);
  assert.equal((await f.api('/learning/'+f.project.id+'/'+f.version.id)).entries.length,0);
});

test('确认范围后按需补缺 · 并发锁，同键复用，只读查询不重复调用',async t=>{
  let resolve;
  const wait=new Promise(r=>resolve=r);
  const f=await setup(t,{override:async(n,i,r)=>{
    if(n==='case_gap')await wait;
    return noQuestions(n,i,r);
  }});
  let s=await fix(f,await f.create(direct));
  s=await f.edit(s,confirm(s));
  const path='/tasks/'+s.id+'/design/run';
  const data={stage:'case_gap',pointIds:['TP001','TP002'],revision:s.quality.revision};
  try{
    await f.api(path,data,202,'POST',key);
    await f.api(path,data,200,'POST',key);
    await f.api(path,data,409,'POST',key+'-2');
    await f.edit(s,batch(s),409);
    await f.api('/tasks/'+s.id+'/publish',{},409);
  }finally{resolve();}
  s=await f.load(s.id);
  assert.equal(s.report.cases.length,3);
  assert.equal(s.checks.gaps.length,2);
  assert.equal(f.calls.length,3);
  await f.api(path,{...data,revision:s.quality.revision},422,'POST',key+'-3');
  const removed=await f.edit(s,{action:'delete-case',targetId:'TC002'});
  assert.ok(removed.checks.manual.includes('TP001'));
  const rejected=await f.edit(removed,{action:'feedback',targetId:'TC003',status:'dismissed'});
  assert.ok(rejected.checks.manual.includes('TP002'));
  const remaining={...data,pointIds:['TP005'],revision:rejected.quality.revision};
  await f.api(path,remaining,202,'POST',key+'-4');
  s=await f.load(s.id);
  assert.deepEqual(s.report.cases.map(c=>c.id),['TC001','TC003','TC004']);
  assert.equal(f.calls.length,4);
});

test('错误证据、空步骤、无效评审和超时均原子拒绝，保留已完成产物',async t=>{
  for(const failure of ['badQuote','blank','wrongId','wrongStep','timeout','partial','unknown']){
    const f=await setup(t,{override:(n,i,r)=>{
      noQuestions(n,i,r);
      if(n==='test_cases'){
        if(failure==='badQuote')r.cases[0].quote=other;
        if(failure==='blank')r.cases[0].steps[0].expected=' ';
      }
      if(n==='case_review'){
        if(failure==='wrongId')r.results[0].caseId='TC999';
        if(failure==='wrongStep')r.results[0].stepIndex=4;
        if(failure==='timeout')throw Error('timeout');
        if(failure==='partial')r.results=[];
        if(failure==='unknown')r.results[0].verdict='unknown';
      }
      return r;
    }});
    const s=await f.create({kind:'cases'});
    if(['badQuote','blank'].includes(failure)){
      assert.equal(s.report.cases.length,0);assert.equal(s.design.waiting,true);
      assert.equal(s.design.failed,'test_cases');
    }else{
      assert.equal(s.report.cases.length,1);
      assert.deepEqual(s.checks.missing,['TC001']);
      assert.deepEqual(s.checks.blocked,['TC001']);
      assert.equal(s.design.stages.at(-1).state,['partial','unknown'].includes(failure)?'partial':'failed');
      if(failure==='timeout')assert.equal(s.usageSummary.failed,1);
    }
    await f.load(s.id);assert.equal(f.calls.length,s.design.stages.length);
  }
});

test('不合格用例不能单条通过，只有待审用例可以应用修订，语义补丁限于预期',async t=>{
  const f=await setup(t,{override:(n,i,r)=>{
    noQuestions(n,i,r);
    if(n==='case_review')Object.assign(r.results[0],{verdict:'conflict',suggestion:'拒绝保存',reason:'越界'});
    return r;
  }});
  let s=await f.create({kind:'cases',autoGap:false});
  await f.edit(s,{action:'feedback',targetId:'TC001',status:'accepted'},409);
  await f.edit(s,{action:'dismiss-finding',findingId:s.checks.findings[0].id},422);
  const ai=s.checks.findings.find(x=>x.origin==='ai');
  s=await f.edit(s,{action:'apply-suggestion',findingId:ai.id});
  assert.deepEqual(s.checks.blocked,[]);
  assert.equal(s.quality.feedback.TC001,undefined);
  assert.equal(s.report.cases[0].steps[0].action,'输入 9 个字符并保存');
  assert.equal(s.checks.missing.length,1);
  await f.edit(s,{action:'waive-review',caseIds:s.checks.missing,note:''},400);
  await f.edit(s,{action:'apply-suggestion',findingId:ai.id},422);
  s=await f.edit(s,batch(s));
  await f.api('/runs',{taskId:s.id,qualityRevision:s.quality.revision,owner:'A',environment:'sim',build:'0'},409);
});

test('旧配置返回不合并，重启不重发，阶段入账可追溯',async t=>{
  let unblock,signal;
  const wait=new Promise(r=>unblock=r),started=new Promise(r=>signal=r);
  const f=await setup(t,{override:async(n,i,r)=>{
    if(n==='test_cases'){signal();await wait;}
    return noQuestions(n,i,r);
  }});
  const ongoing=f.create(direct);
  await started;
  try{await f.api('/projects/'+f.project.id,{revision:0,defaults:{autoPlan:false}},200,'PATCH');}finally{unblock();}
  const s=await ongoing;
  assert.equal(s.design.stages.at(-1).state,'stale');
  assert.equal(s.report.cases.length,0);
  assert.equal(s.usage.calls.length,2);
  assert.equal(s.design.stages[1].callId,s.usage.calls[1].id);
  f.app.store.change(s.id,x=>{x.status='reviewing';x.design.stages.at(-1).state='running';x.usage.calls.at(-1).status='started';});
  f.app.store.recover();
  const saved=await f.load(s.id);
  assert.equal(saved.design.stages.at(-1).state,'interrupted');
  assert.equal(saved.usage.calls.at(-1).status,'interrupted');
  assert.equal(f.calls.length,2);
});

test('只读检查正文新增和同标识画板替换，访问失败标为未知',async()=>{
  const src=parseSource(rule+'\n<whiteboard token="abc123456789"/>');
  const previous={...src,visuals:[{id:'V001',kind:'whiteboard',token:'abc123456789',fingerprint:hash('old'),rendition:'board-preview'}]};
  const visual=await compareVisuals(src,previous,{visualRequest:async()=>({buffer:Buffer.from('new'),rendition:'board-preview'})});
  assert.deepEqual(visual.changed,['V001']);
  assert.deepEqual((await compareVisuals(src,previous,{})).unknown,['V001']);
  const task={source:previous,kind:'cases',id:'test',status:'completed',report:{cases:[{id:'TC001',evidence:'visual',quote:'重试按钮'}]}};
  assert.equal(compareDocument(task,src,[task],visual).affected.length,1);
  assert.equal(compareDocument(task,src,[task]).affected.length,0);
  assert.deepEqual(compareDocument(task,parseSource(src.content+'\n'+other),[task]).added,[other]);
});

test('校验依据、重复、视觉推断、补缺上限和部分范围的分母',async t=>{
  const f=await setup(t,{override:noQuestions});
  let s=await fix(f,await f.create(direct));
  s=await f.edit(s,confirm(s));
  const c=s.report.cases[0];
  s.report.cases.push({...c,id:'TC002'});
  assert.ok(checkSuite(s).findings.some(x=>x.code==='DUPLICATE'));
  s.report.cases.pop();
  s.source.blocks[0].text='取消以下限制：'+rule;
  assert.ok(checkSuite(s).findings.some(x=>x.code==='CONTEXT'));
  s.source.blocks[0].text=rule;
  c.evidence='visual';
  assert.ok(checkSuite(s).blocked.includes(c.id));
  c.evidence='text';
  s.design.partial=true;
  assert.equal(checkSuite(s).metrics.functional.ratio,null);
  assert.equal(stageInput(s,'case_gap',['TP005']).points.length,1);
  for(let i=2;i<=79;i++)s.report.cases.push({...c,id:'TC'+i});
  assert.equal(selectTargets(s,'case_gap').length,1);
  assert.throws(()=>selectTargets(s,'case_gap',['TP001','TP002']));
  s.report.cases.push({...c,id:'TC080'});
  assert.throws(()=>selectTargets(s,'case_gap'));
  assert.ok(gate(s));
  assert.equal(measure('输入生日 9 字符',interval(rule)),null);
  assert.equal(measure('输入 9 件',interval(rule)),null);
});

test('2/4 已采纳，1 个待审与 1 个缺口，手工计划只包含已采纳项',async t=>{
  const f=await setup(t,{override:(n,i,r)=>{
    noQuestions(n,i,r);
    if(n==='test_cases')r.cases=i.points.slice(0,3).map(p=>draft(p));
    return r;
  }});
  let s=await f.create(direct);
  s=await f.edit(s,{...confirm(s),pointIds:s.design.points.slice(0,4).map(p=>p.id)});
  s=await f.edit(s,{...batch(s),targetIds:['TC001','TC002']});
  assert.deepEqual(s.checks.metrics.functional,{num:2,total:4,ratio:.5,partial:false});
  assert.equal(s.checks.metrics.exception.ratio,null);
  assert.equal(s.checks.mapped.length,3);
  assert.deepEqual(s.checks.gaps,['TP004']);
  const plan=await f.api('/runs',{taskId:s.id,qualityRevision:s.quality.revision,owner:'A',environment:'sim',build:'0'},201);
  assert.equal(plan.cases.length,2);
  assert.deepEqual(plan.designSnapshot.excluded,['TC003']);
  assert.deepEqual(plan.results,{});
  s=await f.edit(s,{action:'feedback',targetId:'TC003',status:'dismissed'});
  const nodes=[];
  const api={nodes:async()=>nodes,addNodes:async(_,body)=>{for(const node of body)nodes.push({...node,node_id:String(nodes.length+1)});}};
  await writeCaseMindnote(api,s,()=>{});
  await writeCaseMindnote(api,s,()=>{});
  assert.equal(nodes.length,4);
  assert.ok(!nodes.some(n=>nodeText(n).includes('TC003')));
  assert.match(nodes[2].notes[0].text.content,/TP001/);
});


test('自动转用例保留操作人，复核失败保留人工修订且补缺不会自动重试',async t=>{
  const f=await setup(t,{override:(n,i,r)=>{
    if(n==='requirement_review')r.questions=[];
    if(n==='case_gap')throw Error('timeout');
    return noQuestions(n,i,r);
  }});
  const review=await f.create();
  const cases=(await f.api('/tasks')).filter(x=>x.options.reviewId===review.id);
  assert.equal(cases.length,1);
  let s=await f.load(cases[0].id);
  assert.equal(s.design.stages.at(-1).state,'completed');
  assert.equal(s.design.stages.at(-1).operator.id,'local');
  s=await fix(f,s);
  s=await f.load((await f.edit(s,confirm(s))).id);
  assert.equal(s.design.failed,'case_gap');
  assert.equal(s.design.autoTried,true);
  assert.equal(s.report.cases[0].steps[0].expected,'拒绝保存');
  await f.edit(s,confirm(s));
  assert.equal(f.calls.length,5);
});

test('相同原句的不同位置保留独立测试点，新增测试点需指定原文，不能假借图像或错位引用',async t=>{
  const f=await setup(t,{override:noQuestions});
  let s=await f.create(direct);
  const body={action:'add-point',title:'断网恢复后重试',blockId:'line-2',kind:'state',quote:other,expected:'允许手动重试'};
  await f.edit(s,{...body,blockId:'line-1'},422);
  s=await f.edit(s,body);
  const p=s.design.points.at(-1);
  assert.equal(p.id,'TP006');
  assert.equal(s.design.confirmed,false);
  assert.equal(f.calls.length,2);
  s.source.blocks.push({id:'line-3',text:rule});
  assert.ok(checkSuite(s).findings.some(x=>x.code==='REPEATED'));
});

test('高优先级复核最多 20 条，AI 失败不覆盖确定性冲突，部分返回只记录已评内容',async t=>{
  const f=await setup(t,{override:(name,input,raw)=>{
    noQuestions(name,input,raw);
    if(name==='test_cases')raw.cases=Array.from({length:22},(_,i)=>({...draft(input.points[3],true),title:'昵称 '+i,priority:i===21?'P0':'P2',preconditions:'账号 '+i}));
    if(name==='case_review')raw.results=raw.results.slice(0,3);
    return raw;
  }});
  const s=await f.create({kind:'cases'});
  const stage=s.design.stages.at(-1);
  assert.equal(stage.selection.length,20);assert.equal(stage.selection[0],'TC022');
  assert.equal(stage.state,'partial');
  assert.equal(stage.missing.length,17);
  assert.equal(s.checks.missing.length,19);
  assert.equal(s.checks.blocked.length,22);
  assert.equal(s.usage.calls.length,3);
});

test('指定自动发布仍等待审核，模拟思维笔记回读后修订不污染原笔记',async t=>{
  const nodes=[];
  const f=await setup(t,{override:noQuestions,qaFactory:()=>({
    resolveMindnote:async url=>({url,token:'sim'}),
    nodes:async()=>nodes,addNodes:async(_,body)=>{for(const node of body)nodes.push({...node,node_id:String(nodes.length+1)});}
  })});
  let s=await f.create({...direct,autoPublish:true,targetMindnoteUrl:'https://sandbox.feishu.cn/mindnotes/sim'});
  assert.equal(nodes.length,0);
  s=await fix(f,s);
  s=await f.edit(s,{...confirm(s),pointIds:['TP004']});
  assert.equal(nodes.length,0);
  s=await f.load((await f.edit(s,batch(s))).id);
  assert.equal(s.publish.status,'published',s.publish.error);
  const first=structuredClone(nodes);
  assert.equal(first.length,3);
  s=await f.edit(s,{action:'feedback',targetId:'TC001',status:'pending'});
  assert.equal(s.publish.outOfDate,true);
  await f.api('/tasks/'+s.id+'/republish',{revision:s.quality.revision},409);
  s=await f.edit(s,batch(s));
  const copy=await f.api('/tasks/'+s.id+'/republish',{revision:s.quality.revision},202);
  assert.equal((await f.load(copy.id)).publish.status,'published');
  assert.deepEqual(nodes.slice(0,3),first);
  assert.equal(nodes.length,6);
});
