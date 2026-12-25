import { AppError } from './review.js';
import { executionSummary, revision, text, qualityOf, executionMarkdown } from './quality.js';

const ratio = (n,d) => d ? n/d : null;
const percentage = n => n == null ? '—' : (n*100).toFixed(1)+'%';
const completed = s => ['passed','failed'].includes(s);

// Case numbers repeat between suites. A later run supersedes the same suite's
// case for the deduplicated view only. Keep all environments in the totals.
export function consolidate(runs, stats, settings={}) {
  const latest=new Map(), requirements=new Set(), covered=new Set();
  let retested=0, retestPassed=0, attempts=0;
  const total={planned:0,executed:0,passed:0,failed:0,blocked:0,not_run:0,skipped:0};
  for(const run of [...runs].sort((a,b)=>a.createdAt.localeCompare(b.createdAt))) {
    const s=executionSummary(run);
    for (const key in total) total[key]+=s[key];
    const reqKey=id=>JSON.stringify([run.sourceUrl,run.sourceFingerprint,id]);
    for(const req of run.requirements) requirements.add(reqKey(req.id));
    for(const c of run.cases) {
      latest.set(run.taskId+'/'+c.id,run.results[c.id]?.status || 'not_run');
      for(const id of run.links[c.id]||[])covered.add(reqKey(id));
    }
    for(const change of run.history) {
      if(['link','create'].includes(change.action)||!completed(change.after?.status)) continue;
      attempts++;
      if(['failed','blocked'].includes(change.before?.status)) {
        retested++;
        if(change.after.status==='passed') retestPassed++;
      }
    }
  }
  const unique=[...latest.values()], done=unique.filter(completed);
  const alerts=[];
  const passRate=ratio(total.passed,total.executed);
  const min=settings.minPassRate??100;
  if(!total.planned) alerts.push('未纳入执行计划');
  if(total.not_run) alerts.push(total.not_run+' 条未执行');
  if(total.blocked) alerts.push(total.blocked+' 条阻塞');
  if(total.skipped) alerts.push(total.skipped+' 条跳过');
  if(total.failed) alerts.push(total.failed+' 条失败');
  if(passRate!=null && passRate*100<min) alerts.push('通过率低于 '+min+'%');
  if(!stats) alerts.push('缺陷数据待核实');
  else {
    if(stats.unclosed>(settings.maxOpen??0)) alerts.push('未关闭缺陷 '+stats.unclosed+' 条（上限 '+(settings.maxOpen??0)+'）');
    if(stats.openCritical) alerts.push(stats.openCritical+' 条高风险缺陷未关闭');
  }
  return {...total,passRate,attempts,unique:unique.length,uniqueExecuted:done.length,
    uniqueRate:ratio(done.filter(s=>s==='passed').length,done.length),retested,retestPassed,retestRate:ratio(retestPassed,retested),
    closureRate:ratio(stats?.closed,stats?.total),requirements:requirements.size,
    coverage:runs.every(r=>r.baselineComplete)?ratio([...requirements].filter(k=>covered.has(k)).length,requirements.size):null,alerts};
}

export function selectRuns(store,scope,refs) {
  if(!Array.isArray(refs)||!refs.length||refs.length>100||new Set(refs.map(x=>x?.id)).size!==refs.length) throw new AppError('请勾选 1–100 个不同的执行计划。');
  return refs.map(ref=>{
    if(typeof ref?.id!=='string') throw new AppError('计划无效。');
    const r=store.entity(ref.id);
    if(r.kind!=='execution'||!scope.projectId||r.projectId!==scope.projectId||r.versionId!==scope.versionId||r.version!==scope.version) throw new AppError('计划不属于当前项目版本。');
    revision(r.revision,ref.revision);
    return r;
  });
}

export function attachRelease(task,runs,input) {
  const actor=text(input.actor,'确认人',100);
  task.executions=runs;
  task.release=consolidate(runs,task.report.stats,input.gates);
  const q=qualityOf(task);
  q.audit.push({time:new Date().toISOString(),action:'attach-release',actor,operator:input.operator,plans:input.plans});
  q.revision++;
  task.quality=q;
}

export function releaseMarkdown(task) {
  const s=task.release;
  if(!s)return '';
  return '\n\n'+[
    '## 版本执行汇总',
    '共 '+task.executions.length+' 个计划，计划用例 '+s.planned+' 条，已执行 '+s.executed+' 条，累计执行 '+s.attempts+' 次（含复测）。',
    '通过 '+s.passed+'，失败 '+s.failed+'，阻塞 '+s.blocked+'，跳过 '+s.skipped+'，未执行 '+s.not_run+'。',
    '通过率 '+percentage(s.passRate)+'，按同一用例集最新计划去重 '+s.unique+' 条，去重通过率 '+percentage(s.uniqueRate)+'。',
    '缺陷关闭率 '+percentage(s.closureRate)+'，复测通过率 '+percentage(s.retestRate)+'，需求覆盖率 '+percentage(s.coverage)+'。',
    '风险提示 · '+(s.alerts.join('，')||'当前规则未触发，不代表可上线'),
    ...task.executions.map(run=>executionMarkdown(run,task.source.records))
  ].join('\n\n');
}
