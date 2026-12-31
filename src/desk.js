import {AppError} from './review.js';
import {normalizeCases} from './qa-workflows.js';
import {targets,qualityOf,revision,object,text} from './quality.js';
import {citationContext} from './learning.js';

// Only the most recent decision can be undone. Keep a monotonically increasing
// revision and an audit event. Existing plans and published snapshots stay intact.
export function rememberDecision(task,input) {
  const q=qualityOf(task);
  const ids=input.action==='batch-feedback'?input.targetIds:[input.targetId];
  if(!Array.isArray(ids))return;
  const selected=new Set(ids);
  const previous=targets(task).filter(t=>selected.has(t.id)).map(({id,value,fields})=>({
    id,feedback:q.feedback[id],fields:Object.fromEntries(fields.map(k=>[k,structuredClone(value[k])]))
  }));
  return {revision:q.revision+1,previous};
}

export function reviseDesk(task,input,operator) {
  const q=structuredClone(qualityOf(task));
  revision(q.revision,input.revision);
  if(task.status!=='completed'||task.derivedFrom||!task.report||!['published','idle','failed'].includes(task.publish.status))
    throw new AppError('请等待任务和发布核验完成，修订副本不能在此修改。',409);
  const actor=text(input.actor,'操作人',100);
  const event={actor,operator,time:new Date().toISOString(),action:input.action,beforeRevision:q.revision};
  if(input.action==='undo'){
    const undo=q.undo;
    if(undo?.revision!==q.revision)throw new AppError('当前修订没有可撤销的审核。',409);
    const items=targets(task);
    for(const prev of undo.previous){
      const item=items.find(x=>x.id===prev.id);
      if(!item)throw new AppError('审核目标已发生变化。',409);
      if(prev.feedback)q.feedback[prev.id]=prev.feedback;
      else delete q.feedback[prev.id];
      Object.assign(item.value,prev.fields);
      if(task.report.issues?.includes(item.value))item.value.status=prev.feedback?.status==='modified'?'accepted':prev.feedback?.status||'pending';
    }
    event.targets=undo.previous.map(p=>p.id);
  }else{
    if(task.kind!=='cases')throw new AppError('仅用例任务支持本操作。');
    const cases=task.report.cases;
    if(input.action==='add-case'&&input.targetId!=null)throw new AppError('新增用例不能指定已有编号。');
    const item=cases.find(c=>c.id===input.targetId);
    if(input.action!=='add-case'&&!item)throw new AppError('用例不存在。',404);
    if(item&&q.feedback[item.id]&&q.feedback[item.id].status!=='pending')throw new AppError('仅可更改待审核草稿。请先退回待审核。',409);
    task.generatedReport??=structuredClone(task.report);
    if(input.action==='delete-case'){
      if(cases.length===1)throw new AppError('请至少保留一条用例。');
      event.removed=item;
      cases.splice(cases.indexOf(item),1);
      event.target=item.id;
    }else{
      const c=object(input.draft);
      // Evidence warnings are recomputed from the current quote on every save.
      if(Array.isArray(c.assumptions))c.assumptions=c.assumptions.filter(a=>
        a!=='来源引用未定位，请确认本用例的需求依据。'&&a!=='图像识别结果需人工复核。');
      let draft;
      try{draft=normalizeCases({summary:'',limitations:[],cases:[c]},task.source).cases[0];}
      catch{throw new AppError('草稿格式有误，请检查标题、模块、优先级、步骤和预期。');}
      for(const k of ['title','module','category','priority'])text(draft[k],k,180);
      for(const s of draft.steps){text(s.action,'步骤');text(s.expected,'预期');}
      if(item){
        event.previous=item;
        draft.id=item.id;
        if(item.reusedFrom)draft.reusedFrom=item.reusedFrom;
        if(item.regression)draft.regression=true;
        cases[cases.indexOf(item)]=draft;
      }else{
        if(cases.length>=80)throw new AppError('每个任务最多 80 条用例。');
        const next=Math.max(q.lastCaseNumber||0,...cases.map(c=>Number(c.id.slice(2))))+1;
        q.lastCaseNumber=next;
        draft.id='TC'+String(next).padStart(3,'0');
        cases.push(draft);
      }
      draft.manual=true;
      event.target=draft.id;
      event.draft=draft;
    }
    if(item){
      event.previousLinks=q.links[item.id];delete q.links[item.id];delete q.feedback[item.id];
    }
    q.lastCaseNumber=Math.max(q.lastCaseNumber||0,Number(event.target.slice(2)));
  }
  delete q.undo;
  q.audit.push(event);q.revision++;task.quality=q;
  if(task.publish.url)task.publish.outOfDate=true;
  return task;
}

function missing(a,b){
  const counts=new Map();
  for(const line of b)counts.set(line,(counts.get(line)||0)+1);
  return a.filter(line=>{
    if(!counts.get(line))return true;
    counts.set(line,counts.get(line)-1);return false;
  });
}
export function compareDocument(task,fresh,tasks,visual=null) {
  const lines=src=>src.blocks.filter(b=>b.kind!=='visual').map(b=>b.text);
  const old=lines(task.source),now=lines(fresh);
  const removed=missing(old,now),added=missing(now,old);
  const affected=[];
  for(const suite of tasks){
    if(suite.projectId!==task.projectId||suite.versionId!==task.versionId||suite.derivedFrom||suite.kind!=='cases'||
      suite.status!=='completed'||suite.source?.url!==task.source.url)continue;
    for(const c of suite.report.cases){
      const before=c.quote&&citationContext(c.quote,suite.source);
      const visualImpact=c.evidence==='visual'&&visual&&(visual.changed.length||visual.unknown.length||suite.source.visualFingerprint!==task.source.visualFingerprint);
      if(visualImpact||suite.source.fingerprint!==fresh.fingerprint&&(c.evidence!=='text'||!before||before!==citationContext(c.quote,fresh)))
        affected.push({taskId:suite.id,id:c.id,title:c.title});
    }
  }
  return {visual,changed:task.source.fingerprint!==fresh.fingerprint,added:added.slice(0,50),removed:removed.slice(0,50),
    addedCount:added.length,removedCount:removed.length,affected};
}
