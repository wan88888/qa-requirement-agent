import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server.js';
import { configuration } from '../src/integrations.js';
import { parseSource } from '../src/review.js';

const defaults = {
  bugUrl: 'https://team.feishu.cn/base/base123?table=tbl123',
  versionField: '发布版本', closedStatuses: ['验收通过'],
  parentUrl: 'https://team.feishu.cn/wiki/parent123', reportFolderToken: 'fldcnFeature',
};
const sourceUrl = 'https://team.feishu.cn/docx/feature';
const mapping = { title: '标题', status: '状态', severity: '严重程度' };
const quote = '登录后可以查看自己提交的申请';
const cases = { summary: '登录验证', limitations: [], cases: [
  { title: '查看自己的申请', module: '申请列表', priority: 'P1', category: '功能',
    preconditions: '账号已登录且有申请记录', steps: [{ action: '打开列表', expected: '显示本人的申请' }], quote, assumptions: [] },
] };

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'workspace-flow-'));
  const published = new Map(), reads = [], documents = [], contexts = [];
  const client = {
    connect: async () => {}, schema: () => ({}), close: async () => {},
    async fetchDocument(url) {
      documents.push(url);
      if (url === sourceUrl) return parseSource(quote + '，点击列表中的条目可以打开申请详情。', '申请列表', url);
      const { markdown, title } = published.get(url);
      return parseSource(markdown, title, url);
    },
    async createReport(title, markdown, folder) {
      const url = 'https://team.feishu.cn/docx/report' + published.size;
      published.set(url, { title, markdown, folder });
      return url;
    },
  };
  const app = createApp({ directory, requireLogin: false,
    config: configuration({ LLM_API_KEY:'test', LLM_MODEL:'fixture', FEISHU_USER_ACCESS_TOKEN:'fixture' }),
    clientFactory: () => client,
    reviewer: async () => ({ summary:'访问范围', issues:['仅本人可见','按钮提示'].map(title=>({
      title, category:'risk', dimension:'技术风险', priority:'P0', description:'需核对越权访问', impact:'可能泄露申请信息',
      suggestion:'检查接口权限', quote, evidenceType:'inference', confidence:0.7,
    })) }),
    caseGenerator: async (source, config, context) => { contexts.push(context); return structuredClone(cases); },
    qaFactory: () => ({ async bugs(input) {
      reads.push(input);
      return { title:'申请缺陷', url:input.url, tableId:input.tableId, version:input.version, mapping:input.mapping,
        fetchedAt: new Date().toISOString(), scanned:1, fingerprint:'scope', records:[
          {id:'rec1', title:'重复申请', status:'验收通过', severity:'P1', module:'申请列表'},
        ] };
    } }), bugGenerator: async () => ({ summary:'缺陷已验收', risks:[], limitations:[] }),
  });
  app.server.listen(0, '127.0.0.1'); await once(app.server, 'listening');
  t.after(async () => {
    await app.idle(); await new Promise(resolve => app.server.close(resolve));
    app.store.close(); rmSync(directory, {recursive:true, force:true});
  });
  async function request(path, method = 'GET', body, expected = 200) {
    const res = await fetch('http://127.0.0.1:' + app.server.address().port + '/api' + path,
      {method, headers:{'Content-Type':'application/json'}, body:body && JSON.stringify(body)});
    const data = await res.json(); assert.equal(res.status, expected, path + ': ' + (data.error || ''));
    return data;
  }
  async function release(name) {
    const project = await request('/projects', 'POST', {name, defaults}, 201);
    const version = await request('/projects/' + project.id + '/versions', 'POST', {name:'1.0'}, 201);
    return {projectId:project.id, versionId:version.id};
  }
  async function complete(body) {
    const {id} = await request('/tasks', 'POST', body, 202);
    await app.idle();
    const task = await request('/tasks/' + id);
    assert.equal(task.status, 'completed', task.error); return task;
  }
  return {request,release,complete,reads,published,documents,contexts,idle:app.idle};
}

test('项目版本默认配置贯穿生成、审核、执行快照与飞书发布，历史任务仍可独立访问', async t => {
  const {request, release, complete, reads, published, idle} = await fixture(t);
  const legacy = await complete({mode:'demo',sourceType:'sample'});
  const a = await release('申请系统'), b = await release('工单系统');
  const review = await complete({...a, mode:'demo',sourceType:'sample'});
  const suite = await complete({...a, kind:'cases',mode:'live',url:sourceUrl,includeVisuals:false});
  assert.equal(suite.options.parentUrl, defaults.parentUrl);
  const bugInput = {kind:'bugs',mode:'live',tableId:'tbl123',mapping};
  const report = await complete({...a, ...bugInput});
  const other = await complete({...b, ...bugInput});
  assert.equal(reads[0].url, defaults.bugUrl);
  assert.equal(reads[0].mapping.version, defaults.versionField);
  assert.equal(reads[0].version, '1.0');
  assert.deepEqual(report.report.stats.closedStatuses, defaults.closedStatuses);
  assert.equal(report.report.stats.closed, 1);

  const caseId = suite.report.cases[0].id;
  await request('/tasks/' + suite.id + '/quality', 'PATCH', {action:'feedback', status:'accepted', targetId:caseId, revision:0, actor:'QA', note:'原文与预期一致'});
  const run = await request('/runs', 'POST', {taskId:suite.id, environment:'测试', build:'42', owner:'QA'}, 201);
  assert.equal(run.version, '1.0');
  await request('/runs/' + run.id + '/results', 'POST', {revision:0,rows:[{caseId,status:'passed',actual:'已显示本人记录',tester:'QA'}]});
  const attach = {runId:run.id, revision:0, actor:'QA', confirmScope:true};
  await request('/tasks/' + other.id + '/execution', 'POST', attach, 400);
  const attached = await request('/tasks/' + report.id + '/execution', 'POST', attach);
  assert.equal(attached.executionSummary.passed, 1);

  const page = await request('/projects/' + a.projectId + '/versions/' + a.versionId);
  assert.deepEqual(new Set(page.tasks.map(task => task.id)), new Set([review.id,suite.id,report.id]));
  assert.deepEqual(page.runs.map(r => [r.id,r.summary.passed]), [[run.id,1]]);
  const otherPage = await request('/projects/' + b.projectId + '/versions/' + b.versionId);
  assert.deepEqual(otherPage.tasks.map(task => task.id), [other.id]); assert.deepEqual(otherPage.runs, []);
  assert.equal((await request('/tasks/' + legacy.id)).projectId, undefined);

  await request('/projects/' + a.projectId, 'PATCH', {revision:page.project.revision,defaults:{reportFolderToken:'fldcnOther'}});
  await request('/tasks/' + report.id + '/publish', 'POST', {}, 202); await idle();
  const result = await request('/tasks/' + report.id);
  assert.equal(result.publish.status, 'published', result.publish.error);
  assert.equal(published.get(result.publish.url).folder, defaults.reportFolderToken);
});

test('评审快照传递已采纳意见与基线，不重复请求飞书，不继承用例采纳决定', async t => {
  const {request, release, complete, documents, contexts} = await fixture(t);
  const a=await release('业务 A'), b=await release('业务 B');
  const review=await complete({...a,mode:'live',sourceType:'feishu',url:sourceUrl,includeVisuals:false});
  const decide = (revision,body) => request('/tasks/'+review.id+'/quality','PATCH',{actor:'QA',note:'已核对授权',revision,...body});
  await decide(0,{action:'feedback',targetId:'REQ-001',status:'modified',patch:{title:'核对本人权限'}});
  await decide(1,{action:'feedback',targetId:'REQ-002',status:'dismissed'});
  const r=review.quality.requirements[0];
  await decide(2,{action:'requirement',requirementId:r.id,status:'confirmed',quote,title:'仅本人可见'});
  await decide(3,{action:'baseline',complete:true});
  const input={kind:'cases',mode:'live',reviewId:review.id,reviewRevision:4};
  await request('/tasks','POST',{...input,...b},400);
  await request('/tasks','POST',{...input,...a,reviewRevision:3},409);
  await request('/tasks','POST',{...input,...a,url:'https://team.feishu.cn/docx/other'},400);
  const suite=await complete({...a,...input});
  assert.deepEqual(documents,[sourceUrl]);
  assert.deepEqual(suite.source,review.source);
  assert.equal(suite.visualOriginId,review.id);
  assert.deepEqual(contexts[0].issues.map(i=>i.title),['核对本人权限']);
  assert.equal(contexts[0].issues[0].note,'已核对授权');
  assert.equal(contexts[0].requirements[0].quote,quote);
  assert.deepEqual(suite.quality.links.TC001,[r.id]);
  assert.equal(suite.quality.baselineComplete,true);
  assert.equal(suite.qualitySummary.adoptedItems,0);
  assert.equal(suite.qualitySummary.coverage,0);
  await request('/runs','POST',{taskId:suite.id,environment:'test',build:'1',owner:'QA'},400);
  await decide(4,{action:'feedback',targetId:'REQ-001',status:'dismissed'});
  assert.equal((await request('/tasks/'+suite.id)).options.reviewRevision,4);
});

test('按已保存字段和已确认的执行修订生成并发布，拒绝跨项目与未确认的快照', async t => {
  const {request, release, complete, reads, published}=await fixture(t);
  const a=await release('业务 A'), b=await release('业务 B');
  const suite=await complete({...a,mode:'live',kind:'cases',url:sourceUrl,includeVisuals:false});
  const caseId=suite.report.cases[0].id;
  await request('/tasks/'+suite.id+'/quality','PATCH',{actor:'QA',note:'已核对',action:'feedback',targetId:caseId,status:'accepted',revision:0});
  const plan={taskId:suite.id,environment:'测试',build:'T1',owner:'QA'};
  await request('/runs','POST',{...plan,qualityRevision:0},409);
  const run=await request('/runs','POST',{...plan,qualityRevision:1},201);
  const record=(revision,status)=>request('/runs/'+run.id+'/results','POST',{revision,rows:[{caseId,status,actual:'填报结果',tester:'QA'}]});
  await record(0,'passed');
  const saved=await request('/projects/'+a.projectId,'PATCH',{revision:0,defaults:{fields:mapping}});
  const input={...a,kind:'bugs',mode:'live',actor:'QA',runId:run.id,runRevision:1,confirmScope:true,autoPublish:true};
  await request('/tasks','POST',{...input,...b,mapping},400);
  await request('/tasks','POST',{...input,projectRevision:0},409);
  await request('/tasks','POST',{...input,confirmScope:false},400);
  await request('/tasks','POST',{...input,runRevision:0},409);
  assert.equal(reads.length,0);
  const report=await complete({...input,projectRevision:saved.revision});
  assert.equal(reads[0].tableId,'tbl123');
  assert.equal(reads[0].mapping.title,mapping.title);
  assert.equal(report.executionSummary.passed,1);
  assert.equal(report.publish.status,'published',report.publish.error);
  assert.match(published.get(report.publish.url).markdown,/测试执行快照/);
  await record(1,'failed');
  assert.equal((await request('/tasks/'+report.id)).executionSummary.passed,1);
  const item=(await request('/tasks')).find(t=>t.id===report.id);
  assert.equal(item.runRevision,1);
  assert.equal(item.runId,run.id);
  assert.equal(item.unclosed,0);
  assert.equal(item.execution,undefined);
  const changed=await request('/projects/'+a.projectId,'PATCH',{revision:1,defaults:{bugUrl:'https://team.feishu.cn/base/other'}});
  assert.deepEqual(changed.defaults.fields,{});
});

test('允许先生成用例草稿，发布前必须提供原生思维笔记位置',async t=>{
  const {request,complete}=await fixture(t);
  const input={mode:'live',kind:'cases',url:sourceUrl,deferDestination:true,includeVisuals:false};
  await request('/tasks','POST',{...input,autoPublish:true},400);
  const suite=await complete(input);
  await request('/tasks/'+suite.id+'/publish','POST',{},400);
  assert.equal((await request('/tasks/'+suite.id)).publish.status,'idle');
});

test('V1.3 自动衔接只在审核完成后触发，重新审核不会重复调用或建计划',async t=>{
  const {request,release,complete,idle,contexts,documents}=await fixture(t);
  const scope=await release('隔离自动化');
  const path='/projects/'+scope.projectId;
  await request(path,'PATCH',{revision:0,defaults:{autoPlan:true}},400);
  await request(path,'PATCH',{revision:0,defaults:{syncMinutes:0}},400);
  await request(path,'PATCH',{revision:0,defaults:{autoCases:true,autoPlan:true,build:'301',environment:'预发',owner:'小王'}});
  const review=await complete({...scope,mode:'live',sourceType:'feishu',url:sourceUrl,includeVisuals:false});
  const feedback=(id,targetId,revision,status='accepted')=>request('/tasks/'+id+'/quality','PATCH',
    {action:'feedback',targetId,revision,status,actor:'QA',note:'人工核对'});
  const [first,last]=review.report.issues;
  assert.equal((await feedback(review.id,first.id,0)).next,undefined);
  const {next}=await feedback(review.id,last.id,1);
  await idle();
  const suite=await request('/tasks/'+next.id);
  assert.equal(suite.options.reviewRevision,2);
  assert.equal(suite.qualitySummary.pendingItems,1);
  assert.equal(suite.publish.status,'idle');
  await feedback(review.id,last.id,2,'pending');
  assert.equal((await feedback(review.id,last.id,3)).next.id,suite.id);
  assert.equal(contexts.length,1);
  assert.equal(documents.length,1);
  const result=await feedback(suite.id,'TC001',0);
  const run=await request('/runs/'+result.next.id);
  assert.deepEqual([run.owner,run.build,run.environment,run.version],['小王','301','预发','1.0']);
  assert.equal(run.automatic,true);
  assert.deepEqual(run.results,{});
  assert.equal(result.quality.audit[0].operator.id,'local');
  await feedback(suite.id,'TC001',1,'pending');
  await feedback(suite.id,'TC001',2);
  assert.equal((await request('/runs')).length,1);
});

test('V1.3 多计划同版本聚合、免模型快照、过期保护与跨项目校验',async t=>{
  const {request,release,complete,published,idle}=await fixture(t);
  const scope=await release('回归');
  const suite=await complete({...scope,kind:'cases',mode:'live',url:sourceUrl,includeVisuals:false});
  await request('/tasks/'+suite.id+'/quality','PATCH',{action:'feedback',targetId:'TC001',revision:0,status:'accepted',actor:'QA',note:'已核对'});
  const plan=async build=>request('/runs','POST',{taskId:suite.id,owner:'A',environment:'测试',build},201);
  const result=(run,status)=>request('/runs/'+run.id+'/results','POST',{revision:run.revision,rows:[{caseId:'TC001',status,actual:'模拟',tester:'A'}]});
  const a=await result(await plan('01'),'failed'),b=await result(await plan('02'),'passed');
  const refs=[a,b].map(({id,revision})=>({id,revision}));
  const body={...scope,kind:'bugs',mode:'live',mapping,statsOnly:true,confirmScope:true,plans:refs,actor:'QA'};
  await request('/tasks','POST',{...body,confirmScope:false},400);
  await request('/tasks','POST',{...body,plans:[refs[0],refs[0]]},400);
  await request('/tasks','POST',{...body,...await release('其他项目')},400);
  const first=await complete(body);
  assert.equal(first.release.unique,1);assert.equal(first.release.uniqueRate,1);
  assert.equal(first.release.passRate,.5);assert.equal(first.release.coverage,null);
  assert.equal(first.executions.length,2);assert.equal(first.usageSummary.calls,0);
  const updated=await result(a,'passed');
  await request('/release/preview','POST',body,409);
  const preview=await request('/release/preview','POST',{...scope,plans:[{id:a.id,revision:updated.revision},refs[1]]});
  assert.equal(preview.attempts,3);assert.equal(preview.retestRate,1);
  const old=await request('/tasks/'+first.id);assert.equal(old.stale,true);assert.equal(old.release.passRate,.5);
  await request('/tasks/'+first.id+'/publish','POST',{},409);
  assert.equal(published.size,0);
  const last=await complete({...body,autoPublish:true,plans:[{id:a.id,revision:updated.revision},refs[1]]});
  await idle();assert.equal(last.publish.status,'published');
  const md=published.get(last.publish.url).markdown;
  assert.match(md,/共 2 个计划/);assert.match(md,/复测通过率 100.0%/);assert(!md.includes('没有测试执行数据'));
  await result(b,'failed');
  const edited=await request('/tasks/'+last.id+'/quality','PATCH',{action:'feedback',targetId:'summary',revision:last.quality.revision,status:'accepted',actor:'QA',note:'模拟审核'});
  await request('/tasks/'+last.id+'/republish','POST',{revision:edited.quality.revision},409);
  assert.equal(published.size,1);
});
