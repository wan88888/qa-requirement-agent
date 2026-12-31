import {agentPanel} from './agent.js';
import {center,resume} from './center.js';
const sameScope = (a, b) => a.projectId === b.projectId && a.versionId === b.versionId;
const percent = (a,b) => b ? (100*a/b).toFixed(1).replace(/\.0$/, '') + '%' : '—';
const stages = [
  ['home','需求评审','file'], ['cases','测试用例','layers'], ['runs','测试执行','check'], ['bugs','版本报告','shield'],
];
export function summarize(tasks, runs) {
  // Publication copies are snapshots of existing work. Keep them in the history only.
  const work = tasks.filter(t => !t.derivedFrom);
  const done = work.filter(t => t.status === 'completed');
  const reviews = done.filter(t => t.kind === 'review'), suites = done.filter(t => t.kind === 'cases');
  const reports = done.filter(t => t.kind === 'bugs');
  const sum = (items, fn) => items.reduce((n,t) => n + fn(t), 0);
  const passed = sum(runs, r => r.summary.passed), executed = sum(runs, r => r.summary.executed);
  const planned = sum(runs, r => r.summary.planned);
  const adopted = sum(suites, t => t.qualitySummary.adoptedItems);
  const pending = sum(reviews, t => t.qualitySummary.pendingItems);
  const p0 = sum(reviews, t => t.qualitySummary.pendingP0);
  const todo = [];
  for (const t of work) {
    const path = 'review/' + t.id;
    const add = (label, action, to = path) => todo.push({title:t.title, label, action, to});
    if (t.status === 'failed') add('任务未完成','查看原因');
    else if (t.status !== 'completed') add(t.stage,'查看进度');
    else if (['failed','uncertain','verify_failed'].includes(t.publish.status)) add('发布待处理','检查发布');
    else if (t.publish.outOfDate && t.revisionCopy?.revision !== t.qualitySummary.revision) add('飞书内容有新修订','查看修订');
    if (t.status !== 'completed') continue;
    const a=t.designSummary;
    if(a&&(a.open||a.blocked||a.gaps||a.waiting||a.pending||a.missing)){
      const parts=[a.open&&a.open+' 待澄清',a.blocked&&a.blocked+' 条冲突',a.gaps&&a.gaps+' 个缺口',a.missing&&a.missing+' 未复评',a.waiting?'等待继续':a.pending?'范围待确认':''];
      add(parts.filter(Boolean).join(' · '),'处理检查项');continue;
    }
    const q = t.qualitySummary;
    if (t.kind === 'review') {
      if (q.pendingItems) add(q.pendingItems + ' 条意见待审核','审核意见');
      else if (t.sourceUrl && !work.some(c => c.options?.reviewId === t.id && c.status !== 'failed')) add('可复用评审快照','生成用例','cases/from/'+t.id);
    }
    if (t.kind === 'cases') {
      if (q.pendingItems) add(q.pendingItems + ' 条用例待审核','审核用例');
      if (q.adoptedItems && !runs.some(r => r.taskId === t.id)) add(q.adoptedItems + ' 条已采纳','创建计划','runs/from/'+t.id);
    }
  }
  for (const r of runs) {
    const s = r.summary;
    const linked = reports.find(t => sameScope(t,r) && (t.runId === r.id||t.plans?.some(p=>p.id===r.id)));
    const remaining = [r.defectInfo?.retest.length && r.defectInfo.retest.length+' 待复测',s.failed && s.failed+' 失败',s.blocked && s.blocked+' 阻塞',s.not_run && s.not_run+' 未执行'].filter(Boolean);
    const info=r.defectInfo;
    if(info?.uncertain)remaining.unshift('飞书写入待核实');
    else if(info?.syncError)remaining.unshift('缺陷同步异常');
    else if(info?.pendingReview?.length)remaining.unshift(info.pendingReview.length+' 待核对写回');
    if (remaining.length) todo.unshift({title:r.title+' · '+r.build, label:remaining.join(' / '), action:'继续执行',to:'run/'+r.id});
    if (linked && (linked.plans?.find(p=>p.id===r.id)?.revision??linked.runRevision) !== r.revision&&!todo.some(t=>t.to==='review/'+linked.id)) todo.push({title:linked.title,label:'执行结果已更新',action:'更新快照',to:'review/'+linked.id});
    else if (!linked && !s.not_run) todo.push({title:r.title+' · '+r.build,label:'执行结果已记录',action:'生成报告',to:'bugs/from/'+r.id});
  }
  return {pending,p0,adopted,planned,passed,executed,rate:percent(passed,executed),reviews,suites,reports,todo,
    cases:sum(suites,t=>t.caseCount), blocked:sum(runs,r=>r.summary.blocked), failed:executed-passed};
}

export function qualityBoard(tasks,runs,scope) {
  const snapshots = [
    ...tasks.filter(t=>t.kind==='bugs' && !t.derivedFrom && t.status==='completed' && t.bugStats && t.bugFetchedAt)
      .map(t=>({at:t.bugFetchedAt,stats:t.bugStats,source:'版本报告',to:'review/'+t.id})),
    ...runs.filter(r=>r.defectInfo?.fetchedAt && r.defectInfo.projectRevision===scope.project.revision)
      .map(r=>({at:r.defectInfo.fetchedAt,stats:r.defectInfo.stats,source:'缺陷同步',to:'run/'+r.id})),
  ].sort((a,b)=>b.at.localeCompare(a.at));
  return snapshots[0];
}

function board(m,snapshot,runs,e,date) {
  const stat=snapshot?.stats;
  const retest=runs.reduce((n,r)=>n+(r.defectInfo?.retest.length||0),0);
  const open=runs.reduce((n,r)=>n+(r.defectInfo?.fetchedAt?r.defectInfo.unmatched.length:0),0);
  const risks=stat ? Object.entries(stat.bySeverity).filter(([label])=>/^(P0|S0|严重|致命|阻断|紧急)$/i.test(label)).reduce((sum,[,n])=>sum+n,0) : 0;
  const distribution=stat?Object.entries(stat.bySeverity).sort(([a],[b])=>a.localeCompare(b)):[];
  const series=[
    ['通过',m.passed,'pass'],['失败',m.failed,'fail'],['阻塞',m.blocked,'block'],
    ['跳过',runs.reduce((n,r)=>n+r.summary.skipped,0),'skip'],['未执行',runs.reduce((n,r)=>n+r.summary.not_run,0),'rest'],
  ];
  const bar=(items,total)=>`<div class="qa-track" aria-hidden="true">${items.map(([,v,key])=>v?`<i class="tone-${key}" style="width:${100*v/total}%"></i>`:'').join('')}</div>
    <div class="qa-key">${items.map(([label,v,key])=>`<span><i class="tone-${key}"></i>${e(label)} <b>${v}</b></span>`).join('')}</div>`;
  return `<section class="panel quality-board">
    <div><div class="board-title"><h2>执行进度</h2><strong>${m.executed} / ${m.planned}</strong></div>
    ${bar(series,m.planned)}<small>通过与失败计入已执行 · ${retest} 条待复测${open?' · '+open+' 个关联待核对':''}</small></div>
    <div><div class="board-title"><h2>版本缺陷分布</h2>${stat?`<strong>未关闭 ${stat.unclosed} · 共 ${stat.total}</strong>`:''}</div>
    ${stat?bar(distribution.map(([label,v],i)=>[label,v,({P0:'fail',P1:'block',P2:'skip',P3:'pass'})[label] || ['other','rest'][i%2]]),stat.total):`<p>${snapshot?'无匹配记录，请核对版本和权限':'同步缺陷或生成版本报告后查看分布'}</p>`}
    ${snapshot?`<small>${risks?`<b class="risk-note">高风险等级 ${risks} 条（含已关闭）</b> · `:''}${e(snapshot.source)} · ${e(date(snapshot.at))}</small>`:''}</div>
  </section>`;
}

export function overview(state, {escape:e,icon,link,date}) {
  const {scope,runs,tasks} = state;
  const m = summarize(tasks, runs);
  const snapshot=scope && qualityBoard(tasks,runs,scope);
  const urgent=new Set([...m.reviews,...m.suites].filter(t=>t.qualitySummary.pendingP0).map(t=>'review/'+t.id));
  const rank=x=>/待核实|同步异常/.test(x.label)?0:urgent.has(x.to)?1:/待复测/.test(x.label)?2:/阻塞|失败/.test(x.label)?3:4;
  if(scope&&state.learning?.pending)m.todo.push({title:'项目经验',label:state.learning.pending+' 条候选待确认',action:'去确认',to:'learning'});
  m.todo.sort((a,b)=>rank(a)-rank(b));
  const pendingCases=m.suites.reduce((n,t)=>n+t.qualitySummary.pendingItems,0);
  const reviews=[...m.reviews,...m.suites].find(t=>t.qualitySummary.pendingItems);
  const remaining=runs.reduce((n,r)=>n+r.summary.not_run,0);
  const retests=runs.reduce((n,r)=>n+(r.defectInfo?.retest.length||0),0);
  const runTo=fn=>{const r=runs.find(fn);return r?'run/'+r.id:'runs';};
  const cards = [
    ['待审核',m.pending+pendingCases,m.pending+' 条意见 · '+pendingCases+' 条用例',reviews?'review/'+reviews.id:'history'],
    ['待执行',remaining,'已执行 '+m.executed+' / '+m.planned,runTo(r=>r.summary.not_run),'not_run'],
    ['待复测',retests,'按关联缺陷状态更新',runTo(r=>r.defectInfo?.retest.length),'retest'],
    ...(scope?[['未关闭缺陷',snapshot?.stats?.unclosed??'—',snapshot?.stats?'高风险 '+snapshot.stats.openCritical+' · 阻塞 '+m.blocked+' 条':'尚无缺陷快照',snapshot?.to||'bugs']]:[['阻塞',m.blocked,m.failed+' 条失败 · 通过率 '+m.rate,runTo(r=>r.summary.blocked),'blocked']])
  ];
  const groups = [tasks.filter(t=>t.kind==='review'),tasks.filter(t=>t.kind==='cases'),runs,tasks.filter(t=>t.kind==='bugs')];
  const row = (item,isRun) => {
    const s = item.summary;
    const status = isRun ? item.environment+' · '+item.build+' · 已执行 '+s.executed+'/'+s.planned :
      item.status === 'completed' ? (item.publish.status==='published'?'已发布':'已完成') : item.status==='failed'?'未完成':'进行中';
    return `<a class="activity" href="#${isRun?'run':'review'}/${item.id}"><span>${e(item.title)}</span><small>${e(status)}${!isRun?' · '+date(item.createdAt):''}</small>${icon('chevron',15)}</a>`;
  };
  return `<div class="page-heading"><h1>${scope?'我的工作台':'全部项目'}</h1>
    <a class="button primary" href="#${link('home')}">${icon('plus',16)} 新建需求</a></div>
    ${!scope ? `<section class="scope-hint"><span>${icon('layers',18)} ${state.projects.length?'当前展示全部记录，选择版本可复用项目设置。':'创建项目和版本，统一管理需求、用例与报告。'}</span><a class="text-button" href="#projects">${state.projects.length?'管理项目':'创建项目'} →</a></section>` : ''}
    ${agentPanel(state,e)}
    <div class="quality-grid">${cards.map(([label,value,hint,to,focus])=>`<a ${focus&&to.startsWith('run/')?`data-focus-list="${focus}"`:''} href="#${link(to)}"><span>${label}</span><strong>${value}</strong><small>${hint}</small></a>`).join('')}</div>

    ${scope?resume(state,e):''}
    ${scope&&m.blocked?`<a class="text-button" data-focus-list="blocked" href="#${runTo(r=>r.summary.blocked)}">${m.blocked} 条执行阻塞 · 去处理 →</a>`:''}
    <section class="panel agenda"><div class="page-heading"><h2>优先处理 <span class="count-tag">${m.todo.length}</span></h2>
      ${m.planned && !scope?`<span>已执行 ${m.executed} / ${m.planned} · 通过率按通过和失败计算</span>`:''}</div>
      ${m.todo.length ? m.todo.map(({to,title,label,action},i) => `${i===4?'<details><summary>其余 '+(m.todo.length-4)+' 项</summary>':''}<a class="todo-row" ${to==='learning'?'data-candidates':''} ${label.includes('待复测')?'data-focus-list="retest"':''} href="#${link(to)}"><span>${urgent.has(to)?'<b class="risk-note">P0 </b>':''}${e(label)}</span><strong>${e(title)}</strong><b>${action} →</b></a>`).join('')+(m.todo.length>4?'</details>':'') : '<p>暂无待办</p>'}</section>
    ${scope?center(state,e,date):''}
    ${scope && (m.planned || snapshot)?'<details class="stage-details" data-persist="board"><summary>执行与缺陷分布</summary>'+board(m,snapshot,runs,e,date)+'</details>':''}
    <details class="stage-details" data-persist="recent-stages"><summary>各阶段记录</summary><div class="stage-grid">${stages.map(([to,title,glyph],i)=>`<section class="panel stage">
      <div class="page-heading"><h2>${icon(glyph,18)} ${title} <span class="count-tag">${groups[i].length}</span></h2><a href="#${link(to)}" class="text-button">${['发起评审','生成用例','执行计划','生成报告'][i]} →</a></div>
      ${groups[i].slice(0,3).map(t=>row(t,i===2)).join('')||'<p>暂无记录</p>'}
      ${groups[i].length>3?`<details><summary>查看其余 ${groups[i].length-3} 条</summary>${groups[i].slice(3).map(t=>row(t,i===2)).join('')}</details>`:''}</section>`).join('')}</div></details>`;
}
