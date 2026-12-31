import {AppError,safeRequirement} from './review.js';
import {compareDocument} from './desk.js';
import {compareVisuals} from './visual.js';
import {checkSuite,digest,caseStamp,gate} from './case-checks.js';
import {designEdit} from './design.js';
import {usageSummary} from './usage.js';

const now=()=>new Date().toISOString();
export function ensure(ok,message,status=409){
  if(!ok)throw new AppError(message,status);
}
export function limits(body){
  const maxCalls=body.maxCalls??5,maxUsd=body.maxUsd??0;
  ensure(Number.isInteger(maxCalls)&&maxCalls>=1&&maxCalls<=50&&Number.isFinite(maxUsd)&&maxUsd>=0&&maxUsd<=100,'调用上限 1–50 次，估算预算 0–100 美元。',400);
  return {maxCalls,maxUsd};
}
export function policy(body,second){
  const level=body.level??'assist',goal=body.goal??'design';
  ensure(['manual','assist','auto'].includes(level)&&['design','plan','review'].includes(goal),'请选择目标和自主程度。',400);
  ensure(body.second===undefined||typeof body.second==='boolean','请选择是否启用独立复核。',400);
  ensure(!body.second||second,'尚未配置不同的复核模型。');
  return {...limits(body),goal,level,second:!!body.second,state:'active',rounds:0,
    steps:goal==='review'?['读取','评审','人工确认']:['读取','提取测试点','澄清','生成','检查','审核',...(goal==='plan'?['建计划']:[])]};
}
export function guard(t,entry){
  const a=t.options?.agent;
  if(!a)return;
  const permit=(v,msg)=>{if(!v)throw new AppError(msg,409,'AGENT_LIMIT');};
  permit(a.state==='active','任务已暂停或取消。');
  if(!entry)return;
  const u=usageSummary(t);
  permit(u.calls<a.maxCalls,'调用额度已用完，请调整上限后继续。');
  if(a.maxUsd){
    permit(entry.pricing&&!u.unknown,'价格或用量未知，已暂停估算预算下的调用。');
    permit(u.estimatedUsd+entry.reserveUsd<=a.maxUsd,'本轮可能超过估算预算，已暂停。');
  }
}
export function agentSummary(t){
  const a=t.options?.agent;
  if(!a)return null;
  const u=usageSummary(t);
  return {...a,used:u.calls,cost:u.unknown?null:u.estimatedUsd,reason:a.state==='cancelled'?'已取消':a.state==='paused'?'已暂停':
    t.error||t.design?.error||(t.status==='completed'?gate(t)||t.automationError||
      (t.kind==='review'&&t.report?.issues.some(x=>x.status==='pending')?'请审核评审意见':
        a.goal==='plan'&&!a.planId?'请确认计划范围和构建信息。':'已完成'):t.stage)};
}
export function repair(t){
  const a=t.options.agent;
  if(a.level!=='auto'||a.rounds||!t.design.generated||t.design.failed||t.publish.url)return;
  const s=checkSuite(t);
  const targets=s.findings.filter(f=>!f.decision&&f.patch&&f.origin==='rule'&&
    (!t.quality.feedback[f.caseId]||t.quality.feedback[f.caseId].status==='pending')&&
    s.findings.filter(x=>x.caseId===f.caseId&&!x.decision).length===1);
  if(!targets.length)return;
  a.rounds++;
  for(const f of targets){
    if(!checkSuite(t).findings.some(x=>x.id===f.id))continue;
    designEdit(t,{action:'apply-suggestion',revision:t.quality.revision,findingId:f.id},{id:'agent',name:'Agent · 规则纠错'});
  }
  const after=checkSuite(t);
  a.fixed=targets.map(f=>f.caseId).filter(id=>!after.blocked.includes(id));
  t.events.push({time:now(),text:'已修订并复查 '+a.fixed.length+' 条草稿，仍需人工采纳'});
}

// Only unambiguous, unchanged evidence may carry an approval to a new draft.
// Rebuild the point graph. Old execution results, waivers and publication never transfer.
function mapping(old,fresh){
  const key=b=>digest([b.section,b.text,b.kind]);
  const contextual=(src,b)=>{
    const i=src.blocks.indexOf(b);
    const previous=src.blocks[i-1];
    const header=/[：:]$|^如果|^仅当|^当.*时$|^适用/.test(previous?.text||'')?previous.text:'';
    if(!b.text.startsWith('|'))return header;
    let index=i;
    while(index>0&&src.blocks[index-1].text.startsWith('|'))index--;
    return src.blocks[index].text;
  };
  const index=blocks=>{
    const m=new Map();
    for(const b of blocks){
      const k=key(b);
      m.set(k,m.has(k)?null:b);
    }
    return m;
  };
  const before=index(old.blocks),after=index(fresh.blocks),map=new Map();
  for(const [k,b] of before){
    if(b&&b.kind!=='visual'&&after.get(k)&&contextual(old,b)===contextual(fresh,after.get(k)))map.set(b.id,after.get(k));
  }
  return map;
}
export function seedDelta(t,old){
  const d=t.design,q=t.quality,map=mapping(old.source,t.source);
  const moved=new Map(),kept=new Set();
  for(const question of old.design.questions){
    if(!question.sources.length||!question.sources.every(x=>map.has(x.blockId))||!['answered','excluded'].includes(question.status))continue;
    d.questions.push({...question,inherited:true,id:'Q'+(d.questions.length+1),
      sources:question.sources.map(x=>({...x,blockId:map.get(x.blockId).id}))});
  }
  const unchanged=new Set(map.values());
  const changed=t.source.blocks.filter(b=>!unchanged.has(b)).map(b=>b.id);
  for(const p of old.design.points){
    const b=map.get(p.blockId);
    if(!b||p.status!=='confirmed'||t.source.blocks.filter(x=>x.text.includes(p.quote)).length!==1)continue;
    const req=old.quality.requirements.find(x=>x.id===p.requirementId);
    if(!req)continue;
    if(!q.requirements.some(x=>x.id===req.id))q.requirements.push({...req,blockId:b.id});
    const id='TP'+String(d.points.length+1).padStart(3,'0');
    moved.set(p.id,id);
    d.points.push({...p,id,blockId:b.id,retained:true});
    kept.add(b.id);
  }
  for(const c of old.report.cases){
    const b=map.get(c.blockId),ids=old.design.links[c.id];
    if(!b||c.evidence!=='text'||!ids?.length||!ids.every(id=>moved.has(id)))continue;
    const copy={...c,blockId:b.id,location:b.section+' · 第 '+b.line+' 行',retained:true};
    t.report.cases.push(copy);
    d.links[c.id]=ids.map(id=>moved.get(id));
    q.links[c.id]=old.quality.links[c.id]||[];
    if(old.quality.feedback[c.id])q.feedback[c.id]=old.quality.feedback[c.id];
    const j=old.design.judgements[c.id];
    if(j?.stamp===caseStamp(c))d.judgements[c.id]={...j,stamp:caseStamp(copy)};
  }
  q.lastCaseNumber=Math.max(0,...old.report.cases.map(c=>Number(c.id.slice(2))));
  d.delta={from:old.id,changed,retained:t.report.cases.map(c=>c.id),removed:old.report.cases.filter(c=>!t.report.cases.some(x=>x.id===c.id)).map(c=>c.id)};
  // Ambiguous old evidence needs a fresh design even when text only moved.
  for(const p of old.design.points){
    if(p.status==='excluded')continue;
    const b=map.get(p.blockId);
    if(b&&!kept.has(b.id)&&!changed.includes(b.id))changed.push(b.id);
  }
  if(!changed.length){
    ensure(d.points.length,'所有规则已删除，请核对文档后重新开始。');
    d.generated=true;d.waiting=false;t.report.summary='仅删除或移动，已保留原用例，请确认范围。';
  }
}
export function monitor({store,clientFactory,available}){
  const busy=new Set();
  let ticking=false;
  async function scan(t,minutes){
    ensure(t.kind==='cases'&&t.status==='completed'&&t.source?.url&&!t.derivedFrom,'请选择已有的飞书用例。');
    ensure([0,15,60,360,1440].includes(minutes),'检查间隔无效。',400);
    ensure(available()&&!busy.has(t.id),'飞书不可用或正在检查。');
    const id='watch:'+t.id;
    busy.add(t.id);
    const client=clientFactory();
    const watch={kind:'watch',id,taskId:t.id,projectId:t.projectId,versionId:t.versionId,minutes,time:now()};
    try{
      const fresh=safeRequirement(await client.fetchDocument(t.source.url));
      const visual=await compareVisuals(fresh,t.source,client);
      const diff=compareDocument(t,fresh,store.list(),visual);
      const map=mapping(t.source,fresh);
      for(const c of t.report.cases){
        if(diff.changed&&!map.has(c.blockId)&&!diff.affected.some(x=>x.id===c.id&&x.taskId===t.id))
          diff.affected.push({taskId:t.id,id:c.id,title:c.title});
      }
      const plans=store.listEntities('execution').filter(r=>r.versionId===t.versionId&&r.projectId===t.projectId&&
        diff.affected.some(x=>x.taskId===r.taskId&&r.cases.some(c=>c.id===x.id))).map(r=>({id:r.id,title:r.title}));
      const changes=diff.added.map(line=>({after:line,
        type:/\d/.test(line)?'数值或边界':/权限|角色|仅限|管理员/.test(line)?'权限':/状态|切换|变更/.test(line)?'状态':'内容'}));
      const changed=diff.changed||visual.changed.length>0;
      return store.saveEntity({...watch,...diff,changes,plans,changed,canDelta:!!t.design?.generated&&!!t.design.confirmed,fingerprint:fresh.fingerprint,revision:t.quality?.revision});
    }catch(e){
      store.saveEntity({...watch,error:'读取失败，请检查飞书权限后重试。'});
      throw e;
    }finally{busy.delete(t.id);await client.close();}
  }
  async function agentTick(){
    if(!available()||ticking)return;
    ticking=true;
    try{for(const w of store.listEntities('watch')){
      if(!available()||!w.minutes||busy.has(w.taskId)||Date.now()-Date.parse(w.time)<w.minutes*60000)continue;
      try{await scan(store.get(w.taskId),w.minutes);}catch{/* recorded on watch */}
    }}finally{ticking=false;}
  }
  function stop(w){
    ensure(!busy.has(w.taskId),'检查进行中，请稍后停止。');
    return store.saveEntity({...w,minutes:0});
  }
  return {scan,agentTick,stop};
}
