import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server.js';
import { configuration } from '../src/integrations.js';
import { parseSource } from '../src/review.js';
import { summarize } from '../public/overview.js';

// Fictional inputs only. The real document, model, payment and publishing services are never connected.
const actor = '模拟审核员';
const tester = '模拟执行员';
const version = 'SIM-1.6.2';
const fields = { title: '问题描述', status: '当前状态', severity: '严重程度', module: '模块' };
const rules = [
  '结算页展示套餐价格和周期，取消付款后不发放权益。',
  '支付成功后开通订阅，重复通知不得重复发放权益。',
  '付款失败允许重试，超时应提示用户查询订单。',
  '重新登录后可恢复已购买权益，离线时显示网络提示。',
];
const drafts = [
  [0, '展示月付套餐', '选择模拟月付套餐', '显示配置的价格和月付周期'],
  [0, '取消付款', '从收银台取消付款', '返回页面'],
  [1, '首次支付成功', '投递成功事件', '开通一次订阅'],
  [1, '重复支付通知', '重放同一成功事件', '权益只发放一次'],
  [2, '失败后重试', '模拟拒付后点重试', '可以重新发起付款'],
  [2, '超时后查询', '模拟网关超时', '显示查询订单提示'],
  [3, '恢复订阅', '已订阅用户重新登录', '恢复权益'],
  [3, '离线提示', '断网后打开订阅页', '显示网络提示'],
  [0, '结算周期展示重复项', '选择月付', '显示价格及月付周期'],
  [3, '跨设备恢复', '换设备登录', '恢复权益'],
];
const sourceUrl = 'https://sandbox.feishu.cn/docx/simulated';
const records = [
  ['SIM-101', '重复开通权益', '处理中', 'P0', version],
  ['SIM-102', '拒付后无法重试', '验收通过', 'P1', version],
  ['SIM-103', '超时网关不可用', '待定位', 'P1', version + '0'],
];

async function sandbox(t) {
  const directory = mkdtempSync(join(tmpdir(), 'qa-lifecycle-'));
  const calls = [];
  // Mock only the transport. Exercise the actual Base field mapping and version filter.
  const client = {
    close: async () => {},
    async fetchDocument(url) {
      assert.equal(url, sourceUrl);
      return parseSource(rules.join('\n'), '【模拟】订阅与支付', url);
    },
    config: { token: 'fixture', async fetchImpl(url) {
      const path = new URL(url).pathname.split('/tblSim/').pop();
      const items = path.endsWith('/tables') ? [{ table_id:'tblSim', name:'【模拟】订阅缺陷' }]
        : path === 'fields' ? ['版本号', ...Object.values(fields)].map(field_name => ({field_name, type:1}))
        : path === 'records/search' ? records.map(([record_id, 问题描述, 当前状态, 严重程度, 版本号]) =>
          ({record_id, fields:{问题描述, 当前状态, 严重程度, 版本号, 模块:'订阅'}})) : null;
      assert.ok(items);
      calls.push(path);
      return Response.json({code:0, data:{items, has_more:false}});
    } },
  };
  const app = createApp({
    directory, requireLogin:false, clientFactory:()=>client,
    config:configuration({LLM_API_KEY:'fixture', LLM_MODEL:'simulated', FEISHU_USER_ACCESS_TOKEN:'fixture'}),
    reviewer:async () => ({ summary:'模拟订阅风险审核', issues:rules.map((quote,i) => ({
      title:['取消后核对权益','检查重复通知','核对超时提示','检查离线提示'][i], priority:'P1', category:'risk',
      dimension:'测试与验收', description:'检查异常路径', impact:'可能影响订阅体验',
      suggestion:'加入回归', quote, evidenceType:'inference', confidence:0.8,
    })) }),
    caseGenerator:async (_,__,context) => {
      assert.equal(context.issues.length,3);
      assert.equal(context.requirements.length,4);
      return { summary:'模拟订阅回归', limitations:['全部为合成场景'], cases:drafts.map(([i,title,action,expected],index)=>({
        title, category:'功能', module:'订阅', priority:'P1', quote:rules[i], preconditions:'使用隔离模拟账号',
        steps:[{action,expected}], assumptions:index===9 ? ['跨设备规则待确认'] : [],
      })) };
    },
    bugGenerator:async () => ({ summary:'模拟回归，重复通知问题待修复', limitations:['本报告仅用于工作台验收'],
      risks:[{title:'重复发放',analysis:'同一通知重复处理',recordIds:['SIM-101'],recommendation:'验证通知去重'}] }),
  });
  t.after(async () => {
    await app.idle();
    await new Promise(resolve => app.server.close(resolve));
    app.store.close();
    rmSync(directory,{recursive:true,force:true});
  });
  app.server.listen(0,'127.0.0.1');
  await once(app.server,'listening');
  async function api(path, body, expected=200, method=body?'POST':'GET') {
    const res = await fetch('http://127.0.0.1:'+app.server.address().port+'/api'+path, {
      method, headers:{'Content-Type':'application/json'}, body:JSON.stringify(body), redirect:'error',
    });
    const data = res.headers.get('content-type').startsWith('text/') ? await res.text() : await res.json();
    assert.equal(res.status,expected,path+' '+(data.error || ''));
    return data;
  }
  const project = await api('/projects',{name:'【模拟】订阅验收', defaults:{
    bugUrl:'https://sandbox.feishu.cn/base/sim?table=tblSim', fields, versionField:'版本号', closedStatuses:['验收通过'],
  }},201);
  const release = await api('/projects/'+project.id+'/versions',{name:version},201);
  const scope = {projectId:project.id,versionId:release.id};
  async function generate(input) {
    const {id}=await api('/tasks',{...scope,mode:'live',includeVisuals:false,autoPublish:false,...input},202);
    await app.idle();
    const task=await api('/tasks/'+id);
    assert.equal(task.status,'completed',task.error);
    assert.equal(task.publish.status,'idle');
    assert.equal(task.usageSummary.calls,0);
    return task;
  }
  return {api,generate,scope,calls};
}

test('隔离模拟验收：审核、执行、缺陷精确匹配、复测与快照刷新', async t => {
  const {api,generate,scope,calls}=await sandbox(t);
  let task=await generate({sourceType:'feishu',url:sourceUrl});
  async function decide(input,expected=200) {
    const response=await api('/tasks/'+task.id+'/quality',{actor,revision:task.quality.revision,...input},expected,'PATCH');
    if (expected===200) task=response;
  }
  const feedback=(targetId,status,note,patch)=>({action:'feedback',targetId,status,note,patch});
  await decide(feedback('REQ-001','accepted',''),400);
  await decide(feedback('REQ-001','accepted','覆盖取消路径'));
  await decide(feedback('REQ-002','modified','限定同一事件',{title:'验证同一通知处理两次'}));
  await decide(feedback('REQ-003','accepted','核对提示文案'));
  await decide(feedback('REQ-004','dismissed','已列为基本验收条件，无需重复提风险'));
  for(const r of task.quality.requirements) {
    await decide({action:'requirement',requirementId:r.id,quote:r.quote,title:r.title,status:'confirmed',note:'模拟规则已确认'});
  }
  await decide({action:'baseline',complete:true,note:'仅限四条模拟订阅规则'});
  const review=task;
  task=await generate({kind:'cases',reviewId:review.id,reviewRevision:review.quality.revision,deferDestination:true});
  const plan={taskId:task.id,environment:'隔离模拟',build:'SIM-B01',owner:tester};
  await api('/runs',plan,400);
  for(const c of task.report.cases.slice(0,8)) {
    if(c.id==='TC002') await decide(feedback(c.id,'modified','补充权益断言',{
      steps:[{action:c.steps[0].action,expected:'取消后未开通权益'}],
    }));
    else await decide(feedback(c.id,'accepted','与模拟规则一致，覆盖'+c.title));
  }
  await decide(feedback('TC009','dismissed','与 TC001 重复'));
  assert.equal(task.generatedReport.cases[1].steps[0].expected,'返回页面');
  assert.equal(task.qualitySummary.pendingItems,1);
  assert.equal(task.qualitySummary.coverage,1);
  const run=await api('/runs',{...plan,qualityRevision:task.quality.revision},201);
  assert.deepEqual(run.cases.map(c=>c.id),task.report.cases.slice(0,8).map(c=>c.id));
  assert.equal(run.cases[1].steps[0].expected,'取消后未开通权益');
  const path='/runs/'+run.id;
  const result=(caseId,status,actual,bugIds='')=>({caseId,status,actual,bugIds,tester,evidence:'模拟记录 '+caseId});
  const first=result('TC001','passed','价格及周期一致');
  await api(path+'/results',{revision:0,rows:[first,result('TC009','passed','被排除的用例')]},400);
  assert.deepEqual((await api(path)).results,{});
  await api(path+'/results',{revision:0,rows:[first]});
  const content=[
    'caseId,status,actual,tester,bugIds',
    'TC002,passed,未开通权益,模拟执行员,',
    'TC003,passed,开通一次,模拟执行员,',
    'TC004,failed,开通两次,模拟执行员,"SIM-101,SIM-101"',
    'TC005,failed,重试无响应,模拟执行员,SIM-102',
    'TC006,blocked,网关不可用,模拟执行员,SIM-103',
    'TC007,skipped,本轮不回归恢复流程,模拟执行员,',
  ].join('\n');
  const preview=await api(path+'/import',{revision:1,format:'csv',content});
  assert.equal(preview.count,6);
  assert.equal((await api(path)).summary.not_run,7);
  const initial=await api(path+'/results',{revision:preview.revision,rows:preview.rows});
  assert.deepEqual(initial.results.TC004.bugIds,['SIM-101']);
  assert.deepEqual(initial.summary,{planned:8,executed:5,passed:3,failed:2,blocked:1,skipped:1,not_run:1,
    passRate:0.6,requirements:4,linkedRequirements:4,passedRequirements:1,coverage:1});
  const input={kind:'bugs',runId:run.id,runRevision:2,actor,confirmScope:true};
  await api('/tasks',{...scope,...input,mode:'live',confirmScope:false},400);
  const report=await generate(input);
  assert.equal(calls.length,3);
  assert.equal(report.source.scanned,3);
  assert.deepEqual(report.source.records.map(b=>b.id),['SIM-101','SIM-102']);
  assert.equal(report.report.stats.closed,1);
  assert.equal(report.report.stats.unclosed,1);
  const reportPath='/tasks/'+report.id;
  const exportMd=()=>api(reportPath+'/export?format=markdown');
  const before=await exportMd();
  assert.match(before,/60\.0%/);
  const retry=result('TC005','passed','复测可重新发起付款','SIM-102');
  const payload={revision:2,format:'json',content:JSON.stringify([retry])};
  const checked=await api(path+'/import',payload);
  const final=await api(path+'/results',{revision:checked.revision,rows:checked.rows});
  await api(path+'/results',{revision:2,rows:[first]},409);
  assert.equal(final.history.at(-1).before.status,'failed');
  assert.equal(final.history.at(-1).after.status,'passed');
  assert.equal(await exportMd(),before);
  const overview=async()=>summarize(await api('/tasks'),await api('/runs'));
  assert.ok((await overview()).todo.some(item=>item.action==='更新快照'));
  const attachment={runId:run.id,actor,revision:report.quality.revision,confirmScope:true};
  await api(reportPath+'/execution',{...attachment,runRevision:2},409);
  const updated=await api(reportPath+'/execution',{...attachment,runRevision:3});
  assert.deepEqual(updated.executionSummary,{...initial.summary,failed:1,passed:4,passRate:0.8});
  const summary=await overview();
  assert.equal(summary.rate,'80%');
  assert.equal(summary.reports[0].unclosed,1);
  assert.equal(summary.todo.some(item=>item.action==='更新快照'),false);
  const markdown=await exportMd();
  assert.match(markdown,/80\.0%/);
  assert.match(markdown,/TC004 .*SIM-101（已匹配本报告）/);
  assert.match(markdown,/TC005 .*SIM-102（已匹配本报告）/);
  assert.match(markdown,/TC006 .*SIM-103（未匹配本报告）/);
  assert.doesNotMatch(markdown,/没有测试执行数据/);
  const saved=await api(path+'/export');
  assert.deepEqual(saved.summary,updated.executionSummary);
  assert.equal(saved.history.length,8);
  assert.deepEqual(saved.history,updated.execution.history);
  t.diagnostic(JSON.stringify({summary:saved.summary,actions:summary.todo.map(item=>item.label)}));
  if (process.env.QA_SIM_EXPORT==='1') {
    const dest=mkdtempSync(join(tmpdir(),'qa-sim-evidence-'));
    writeFileSync(join(dest,'simulation.json'),JSON.stringify({review,suite:task,initial,final:saved,report:updated},null,2));
    writeFileSync(join(dest,'simulation.md'),markdown);
    t.diagnostic(dest);
  }
});
