import {explicitRule,applies} from './rules.js';
import {hash} from './review.js';

export const digest=value=>hash(JSON.stringify(value));
const approved=f=>['accepted','modified'].includes(f?.status);
export const caseStamp=c=>digest([c.title,c.module,c.priority,c.category,c.preconditions,c.steps,c.quote,c.assumptions,c.blockId]);
export const signature=c=>digest([c.module,c.preconditions,c.steps.map(s=>[s.action.trim(),s.expected.trim()]),c.quote.trim(),c.blockId||'']);
export const complete=c=>Boolean(c.title.trim()&&c.module.trim()&&c.category.trim()&&c.steps.length&&c.steps.every(s=>s.action.trim()&&s.expected.trim()));

// Deliberately narrow grammar: a closed, integral interval and explicit rejection.
// The model never supplies the bounds or decides whether this rule applies.
export function interval(quote){
  const m=quote.match(/^([\u4e00-\u9fffA-Za-z]{1,16}?)(?:长度|数量)?(?:为|须为|必须为|限制为|是)\s*(\d{1,6})\s*(?:到|至|[-~～–])\s*(\d{1,6})\s*(个字符|字符|个|位|件)[，, ]*(?:含两端|含首尾|含边界|包含两端)[，, ]*(?:超限|超出范围|越界)(?:时)?(?:拒绝|禁止|不允许)(?:保存|提交|输入|通过)?[。.]?$/u);
  if(!m||+m[2]>=+m[3]||/^(?:取消|旧版|废弃|示例|假设|若|如果|仅当|除非|不再)/.test(m[1]))return null;
  return {field:m[1],min:+m[2],max:+m[3],unit:m[4].replace('个字符','字符')};
}
export function measure(action,rule){
  if(!rule)return null;
  const m=action.trim().match(/^(?:输入|填写|设置|选择|将)\s*([^\d，,。]*?)\s*(\d{1,7})\s*(个字符|字符|个|位|件)\s*([^\d，,。]*)$/u);
  if(!m||m[3].replace('个字符','字符')!==rule.unit)return null;
  const item=m[1].replace(/(?:为|为：|：|长度为)$/u,'').trim();
  if(item&&item!==rule.field)return null;
  const rest=m[4].replace(/(?:并|后|点击|保存|提交|确认|的|按钮|\s)/gu,'');
  if(rest&&rest!==rule.field)return null;
  return +m[2];
}
function direction(expected){
  const s=expected.replace(/[\s。！.]/g,'');
  if(/^(?:允许(?:保存|提交|输入|通过)|保存成功|提交成功|校验通过|操作成功)$/.test(s))return true;
  if(/^(?:(?:拒绝|禁止|不允许|无法)(?:保存|提交|输入|通过)|保存失败|提交失败|校验不通过)$/.test(s))return false;
  return null;
}
export function checkSuite(t){
  const d=t.design,q=t.quality;
  if(!d||!q)return null;
  const cases=t.report?.cases||[], open=d.questions.filter(x=>!['answered','excluded'].includes(x.status));
  const findings=[],seen=new Map(),byCase={},assessed=[],unknown=[],conflicts=[],gaps=[],manual=[],covered=[];
  const points=d.points.filter(p=>p.status!=='excluded');
  const partial=d.partial||open.length>0||!q.baselineComplete||!d.confirmed||points.some(p=>p.status!=='confirmed');
  const links={},queue=[];
  for(const c of cases){
    const stamp=caseStamp(c),id=c.id;
    const entries=byCase[id]=[];
    const flag=(code,reason,block=false,patch=null,origin='rule',evidence=c.quote)=>{
      const key=digest([id,stamp,code,reason,evidence,patch,origin]).slice(0,20);
      const decision=d.resolutions[key];
      const f={id:key,caseId:id,code,reason,block,patch,origin,evidence,decision};
      findings.push(f);
      if(!decision)entries.push(f);
    };
    const current=points.filter(p=>d.links[id]?.includes(p.id));
    if(!complete(c))flag('EMPTY','步骤、预期或核心字段为空',true);
    if(c.evidence!=='text'||c.assumptions.length||!c.blockId)
      flag('SOURCE','依据待核实，请核对来源、视觉观察和假设。',true);
    if(!current.length)flag('UNLINKED','尚未关联范围内的测试点，请核对范围。',true);
    const sig=signature(c);
    if(q.feedback[c.id]?.status!=='dismissed'){
      if(seen.has(sig))flag('DUPLICATE','操作与预期重复，请对照 '+seen.get(sig),true);
      else seen.set(sig,id);
    }
    let known=false;
    links[id]=[];
    const b=t.source.blocks.find(b=>b.id===c.blockId);
    if(b&&t.source.blocks.some(x=>x.id!==b.id&&x.text.includes(c.quote)))
      flag('REPEATED','原句出现在多处，请核对当前角色与来源位置 '+b.id,true);
    const candidate=interval(c.quote.trim());
    const rule=b?.kind!=='visual'&&b?.text.trim()===c.quote.trim()?candidate:null;
    if(candidate&&!rule)flag('CONTEXT','需核对完整条件，当前引文不足以判定范围。',true);
    if(rule){
      const measured=c.steps.map((s,i)=>({i,value:measure(s.action,rule),expected:s.expected}));
      const unique=measured.filter(s=>s.value!==null);
      if(unique.length===1){
        const {i,value,expected}=unique[0],allowed=value>=rule.min&&value<=rule.max;
        const result=direction(expected);
        if(result!==null){
          known=true;
          if(result!==allowed)flag('RANGE_OUTCOME_CONFLICT',
            rule.field+'输入 '+value+' '+rule.unit+'，与 '+rule.min+'–'+rule.max+' 的允许范围及当前预期冲突。',true,
            {stepIndex:i,expected:(allowed?'允许':'拒绝')+(c.quote.match(/保存|提交|输入|通过/)?.[0]||'通过')});
        }else flag('AMBIGUOUS','无法唯一判定边界预期方向，请人工核对。');
      }else flag('AMBIGUOUS','边界操作缺少唯一可核对的输入值和单位。');
    }
    if(b?.kind!=='visual'&&b?.text===c.quote&&c.steps.length===1){
      const step=c.steps[0],explicit=explicitRule(c.quote,step.action,step.expected);
      if(explicit){
        known=true;
        if(!explicit.match)flag('EXPLICIT_CONFLICT',explicit.kind+'与原文冲突，应为'+explicit.expected,true,{stepIndex:0,expected:explicit.expected});
      }
      for(const r of d.rules||[])if(applies(r,c)&&step.expected!==r.expected)
        flag('MEMORY','已核准的项目经验提示预期可能有误，请人工核对。',true,null,'memory',r.expected);
    }
    for(const p of current){
      if(p.value!=null&&(!rule||!c.steps.some(s=>measure(s.action,rule)===p.value))){
        flag('WRONG_POINT','实际输入未命中测试点 '+p.id+' 的边界值 '+p.value,true);
      }else links[id].push(p.id);
    }
    const judgement=d.judgements[id];
    if(judgement?.stamp===stamp){
      if(judgement.verdict==='match')known=true;
      else flag('SEMANTIC',judgement.reason,judgement.verdict==='conflict',judgement.patch,'ai',judgement.quote);
    }
    const second=d.second?.[id];
    if(second?.stamp===stamp){
      if(second.verdict==='conflict'||judgement?.stamp===stamp&&judgement.verdict!=='unknown'&&second.verdict!==judgement.verdict)
        flag('DISPUTED','独立复核有分歧：'+second.reason,true,null,'second',second.quote);
    }
    if(entries.some(x=>['RANGE_OUTCOME_CONFLICT','EXPLICIT_CONFLICT','DISPUTED'].includes(x.code)||x.code==='SEMANTIC'&&x.block))conflicts.push(id);
    if(q.feedback[id]?.status!=='dismissed')queue.push({id,priority:c.priority,
      level:conflicts.includes(id)?'冲突':entries.length||c.priority==='P0'&&!known?'需核实':known?'依据充分':'未评估'});
    if(approved(q.feedback[id])||known||conflicts.includes(id))assessed.push(id);
    if(judgement?.stamp!==stamp||judgement.verdict==='unknown')unknown.push(id);
  }
  const rejected=c=>q.feedback[c.id]?.status==='dismissed';
  const active=cases.filter(c=>!rejected(c));
  const blocked=active.filter(c=>byCase[c.id].some(f=>f.block)).map(c=>c.id);
  const mapped=new Set();
  for(const p of points){
    const associated=cases.filter(c=>links[c.id].includes(p.id));
    if(associated.some(c=>!rejected(c)&&!blocked.includes(c.id))){
      mapped.add(p.id);
      if(associated.some(c=>approved(q.feedback[c.id])&&!blocked.includes(c.id)))covered.push(p.id);
    }else if(associated.length||cases.some(c=>d.links[c.id]?.includes(p.id))||d.removed.includes(p.id)||p.visual||p.status!=='confirmed'||open.length||!d.confirmed||!q.baselineComplete)manual.push(p.id);
    else gaps.push(p.id);
  }
  const stat=(num,total,wait=false)=>({num,total,ratio:total&&!wait?num/total:null,partial:Boolean(wait)});
  const score=kind=>{
    const group=points.filter(p=>!kind||p.kind===kind);
    return stat(group.filter(p=>covered.includes(p.id)).length,group.length,partial);
  };
  const checked=active.filter(c=>assessed.includes(c.id)&&!byCase[c.id].some(f=>['SOURCE','AMBIGUOUS','EMPTY','WRONG_POINT','CONTEXT','UNLINKED'].includes(f.code)||f.code==='SEMANTIC'&&!f.block));
  const unreviewed=active.filter(c=>unknown.includes(c.id)).map(c=>c.id);
  const missing=active.filter(c=>unknown.includes(c.id)&&!d.waivers[c.id+':'+caseStamp(c)]).map(c=>c.id);
  const order=['冲突','需核实','未评估','依据充分'];
  queue.sort((a,b)=>order.indexOf(a.level)-order.indexOf(b.level)||a.priority.localeCompare(b.priority));
  return {queue,open:open.length,blocked,findings,conflicts:conflicts.filter(id=>active.some(c=>c.id===id)),gaps,manual,covered,mapped:[...mapped],unknown,unreviewed,missing,partial,
    metrics:{functional:score(),consistent:stat(checked.filter(c=>!conflicts.includes(c.id)).length,checked.length),
      complete:stat(active.filter(complete).length,active.length),boundary:score('boundary'),exception:score('exception')}};
}
export function gate(t,{publish=false,subset=false}={}){
  if(t.options?.agent&&t.options.agent.state!=='active')return '任务已暂停或取消。';
  if(!t.design)return '';
  const d=t.design,s=checkSuite(t);
  if(d.waiting)return '请完成澄清并继续生成。';
  if(d.failed&&['design_points','test_cases'].includes(d.failed))return '请先恢复未完成的生成阶段。';
  if(s.open)return '请先回答或排除未决问题。';
  if(t.kind==='review')return publish&&t.report?.issues?.some(i=>i.status==='pending')?'请先审核评审意见。':'';
  if(!d.confirmed||!t.quality.baselineComplete)return '请先确认测试范围。';
  if(!subset&&s.blocked.length)return '请先修订或处理冲突用例。';
  if(!subset&&t.options.aiReview&&s.missing.length)return '部分用例未完成 AI 复核，请补评或注明人工核查依据。';
  if(!subset&&t.report.cases.some(c=>!t.quality.feedback[c.id]||t.quality.feedback[c.id].status==='pending'))return '请先完成用例审核。';
  if(publish&&!t.report.cases.some(c=>approved(t.quality.feedback[c.id])))return '请至少采纳一条用例。';
  if(publish&&t.report.cases.some(c=>!complete(c)))return '存在空步骤或空预期。';
  return '';
}
