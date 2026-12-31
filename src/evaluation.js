import {digest,checkSuite} from './case-checks.js';
import {ensure} from './agent.js';
import {applies} from './rules.js';
import {usageSummary} from './usage.js';
import {regressionRisks} from './learning.js';

const equal=(a,b)=>a.projectId===b.projectId&&a.versionId===b.versionId;
const ratio=(n,d)=>d?n/d:null;
export function activeRules(store,scope){
  return store.listEntities('correction').filter(r=>equal(r,scope)&&!r.revoked&&Date.parse(r.expires)>Date.now());
}
function samples(t){
  const original=t.report.cases.map(c=>t.generatedReport?.cases?.find(x=>x.id===c.id)||c);
  const s=checkSuite({...t,report:{cases:original},design:{...t.design,resolutions:{},rules:[]}});
  return t.report.cases.flatMap(c=>{
    const f=t.quality.feedback[c.id],raw=original.find(x=>x.id===c.id);
    if(!raw||!['accepted','modified'].includes(f?.status)||raw.evidence!=='text'||c.retained||c.manual||c.reusedFrom||raw.steps.length!==1||
       raw.quote!==c.quote||raw.preconditions!==c.preconditions||c.steps.length!==1||raw.steps[0].action!==c.steps[0].action||
       !t.source.blocks.some(b=>b.id===c.blockId&&b.text===c.quote))return [];
    const expected=c.steps[0].expected;
    const rule={module:c.module,quote:c.quote,preconditions:c.preconditions,action:c.steps[0].action,expected};
    const error=expected!==raw.steps[0].expected;
    return [{key:digest([t.id,c.id,rule]),id:c.id,taskId:t.id,rule,error,raw,flagged:s.conflicts.includes(c.id),unknown:s.unknown.includes(c.id)}];
  });
}
function replay(rows,rules){
  let tp=0,fp=0,fn=0,tn=0,unknown=0;
  for(const r of rows){
    const flagged=r.flagged||rules.some(x=>applies(x,r.raw)&&x.expected!==r.raw.steps[0].expected);
    if(r.unknown&&!flagged)unknown++;
    if(r.error){if(flagged)tp++;else fn++;}
    else if(flagged)fp++;else tn++;
  }
  return {count:rows.length,tp,fp,fn,tn,unknown,recall:ratio(tp,tp+fn),falseRate:ratio(fp,fp+tn)};
}
function performance(t){
  const s=checkSuite(t),q=t.quality,u=usageSummary(t);
  const marks=t.report.cases.filter(c=>!c.retained&&!c.manual&&!c.reusedFrom).map(c=>q.feedback[c.id]?.status),accepted=marks.filter(x=>['modified','accepted'].includes(x)).length;
  const times=q.audit.filter(x=>['feedback','batch-feedback','edit-case','apply-suggestion'].includes(x.action)&&x.operator?.id!=='agent').map(x=>Date.parse(x.time));
  const stage=t.design.stages.find(x=>x.name==='test_cases'&&x.state==='completed');
  return {taskId:t.id,title:t.title,model:stage?.model,prompt:stage?.promptVersion,memory:t.learning?.revision,
    count:marks.length,adopted:accepted,adoption:ratio(accepted,marks.length),modified:marks.filter(x=>x==='modified').length,
    unknown:s.unreviewed.length,coverage:s.metrics.functional.ratio,cost:u.unknown?null:ratio(u.estimatedUsd,accepted),
    reviewMinutes:times.length>1?(Math.max(...times)-Math.min(...times))/60000:null};
}
export function evaluation(store,scope,body,operator){
  const tasks=store.list().filter(t=>equal(t,scope)&&t.kind==='cases'&&t.design?.generated&&t.status==='completed'&&!t.derivedFrom);
  const frozen=store.listEntities('sample').filter(x=>equal(x,scope));
  const records=store.listEntities('correction').filter(x=>equal(x,scope));
  const active=activeRules(store,scope);
  const rows=tasks.flatMap(samples);
  const fixed=frozen.filter(x=>x.split==='fixed').flatMap(x=>x.rows);
  const holdout=frozen.filter(x=>x.split==='holdout').flatMap(x=>x.rows);
  const revision=digest([tasks.map(x=>[x.id,x.quality.revision]),frozen.map(x=>x.id),records.map(x=>[x.id,x.revoked]),active.map(x=>x.id)]);
  if(body)ensure(revision===body.revision,'评测集或规则已变化，请刷新。');
  if(body?.action==='freeze'){
    const t=tasks.find(x=>x.id===body.taskId),split=body.split;
    ensure(t&&['fixed','holdout'].includes(split),'请选择用例和评测组。');
    const selected=rows.filter(x=>x.taskId===t.id);
    ensure(selected.length,'请先审核有完整原句、单步可对照的用例。');
    ensure(!frozen.some(x=>x.taskId===t.id||x.split!==split&&(x.fingerprint===t.source.fingerprint||
      selected.some(r=>x.rows.some(y=>y.rule.quote===r.rule.quote)))),'任务已冻结或跨组原文重叠，不能混用留出集。');
    store.saveEntity({...scope,id:crypto.randomUUID(),kind:'sample',split,taskId:t.id,fingerprint:t.source.fingerprint,rows:selected,
      snapshot:performance(t),operator,time:new Date().toISOString()});
    return {ok:true};
  }
  if(body?.action==='revoke'){
    const item=active.find(x=>x.id===body.id);
    ensure(item,'规则已失效。');
    store.saveEntity({...item,revoked:new Date().toISOString(),revokedBy:operator});
    return {ok:true};
  }
  const historical=new Map();
  for(const x of frozen){
    const key=JSON.stringify([x.split,x.snapshot.model,x.snapshot.prompt,x.snapshot.memory]);
    if(!historical.has(key))historical.set(key,{split:x.split,model:x.snapshot.model,prompt:x.snapshot.prompt,memory:x.snapshot.memory,rows:[]});
    historical.get(key).rows.push(...x.rows);
  }
  const comparisons=[...historical.values()].map(({rows,...tag})=>({...tag,before:replay(rows,[]),after:replay(rows,active)}));
  const candidates=rows.filter(r=>r.error&&!holdout.some(h=>h.taskId===r.taskId||h.rule.quote===r.rule.quote))
    .sort((a,b)=>Number(fixed.some(x=>x.taskId===a.taskId))-Number(fixed.some(x=>x.taskId===b.taskId)))
    .filter((r,i,all)=>all.findIndex(x=>digest(x.rule)===digest(r.rule))===i)
    .map(r=>{
      const conflicting=[...active,...fixed.map(x=>x.rule),...rows.filter(x=>!holdout.some(h=>h.taskId===x.taskId)).map(x=>x.rule)].some(x=>applies(x,r.raw)&&x.expected!==r.rule.expected);
      const duplicate=active.some(x=>applies(x,r.raw)&&x.expected===r.rule.expected);
      const comparison=fixed.filter(x=>x.taskId!==r.taskId);
      const before=replay(comparison,active),after=replay(comparison,[...active,r.rule]);
      const validation=replay(holdout,[...active,r.rule]);
      const reason=duplicate?'已启用':conflicting?'预期冲突':!comparison.some(x=>applies(r.rule,x.raw))?'缺少独立同场景样本':
        after.fp>before.fp||validation.fp>replay(holdout,active).fp?'误报增加':after.tp<=before.tp?'未提升召回':'';
      return {key:r.key,taskId:r.taskId,rule:r.rule,before,after,validation,reason};
    });
  if(body?.action==='activate'){
    const item=candidates.find(x=>x.key===body.key);
    ensure(item&&!item.reason&&body.confirm===true,'请先通过独立回放并人工确认。');
    store.saveEntity({...scope,...item.rule,key:item.key,taskId:item.taskId,kind:'correction',id:crypto.randomUUID(),
      operator,time:new Date().toISOString(),expires:new Date(Date.now()+90*86400000).toISOString(),before:item.before,after:item.after});
    return {ok:true};
  }
  ensure(!body,'未知评测操作。',400);
  const risks=regressionRisks(store,scope);
  const unlinked=risks.reduce((n,r)=>n+r.unlinked,0),bugs=risks.reduce((n,r)=>n+r.count,0);
  return {revision,comparisons,candidates,records,active:active.map(x=>x.id),fixed:replay(fixed,active),holdout:replay(holdout,active),
    snapshots:frozen.map(x=>({...x.snapshot,split:x.split})),current:tasks.map(performance),bugs,unlinked,linkedRate:ratio(bugs-unlinked,bugs),
    regression:risks.filter(x=>x.unlinked).map(x=>({module:x.module,count:x.unlinked,examples:x.examples.filter(y=>!y.linked).map(y=>y.title)}))};
}
