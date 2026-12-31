import {agentSummary,ensure,guard,limits,monitor,policy,repair,seedDelta} from './agent.js';
import {activeRules,evaluation} from './evaluation.js';
import {createTeam} from './team.js';
import {openDesign,performStage,selectTargets,designActions,designEdit,enhanceOptions,afterEdit} from './design.js';
import {checkSuite,gate,digest} from './case-checks.js';
import {rememberDecision,reviseDesk,compareDocument} from './desk.js';
import {regressionRisks,learningView, changeLearning, importBugs, prepareLearning, combineCases, learningSettings} from './learning.js';
import { evidenceRoute } from './evidence.js';
import { attachRelease, selectRuns, releaseMarkdown, consolidate } from './release.js';
import { createSyncService, manageDefects, runDetail, defectInfo } from './defects.js';
import { projectRoutes, projectContext } from './projects.js';
import { ModelSettings } from './model-settings.js';
import { WorkspaceLogin, LOGIN_COOKIE, LOGIN_SECONDS } from './workspace-login.js';
import { withMetering, usageSummary } from './usage.js';
import { reviewContext, inheritBaseline, text, qualityOf, qualitySummary, mutateQuality, createRun, normalizeResults, applyResults, executionSummary, attachExecution, parseImport, qualityMarkdown, executionMarkdown, revision } from './quality.js';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { Store } from './store.js';
import { safeRequirement } from './review.js';
import { AppError, DEMO_DOCUMENT, DIMENSIONS, demoReview, parseSource, validateReview, renderMarkdown, MAX_DOCUMENT_CHARS } from './review.js';
import { configuration, isModelReady, publicModelConfig, MODEL_PROVIDERS, isFeishuReady, parseFeishuUrl, modelReview, FeishuClient, verifyPublished } from './integrations.js';
import { FeishuAuth, oauthConfiguration, CALLBACK_PATH, AUTH_COOKIE } from './feishu-auth.js';
import { enrichVisuals, compareVisuals } from './visual.js';
import { QaFeishu, parseResourceUrl, generateCases, normalizeCases, generateBugReport, normalizeBugReport, workflowMarkdown, writeCaseMindnote } from './qa-workflows.js';
const renderTask = task => (task.kind && task.kind !== 'review' ? workflowMarkdown(task) : renderMarkdown(task)) + qualityMarkdown(task) + releaseMarkdown(task);

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ACTIVE = ['queued', 'reading', 'reviewing', 'validating', 'publishing'];

function publicTask(task, full = false) {
  if(task.options?.agent)task={...task,agent:agentSummary(task)};
  const checks=checkSuite(task);
  if (full) return { ...task, ...(checks?{checks,designGate:gate(task,{publish:true})}:{}), quality: qualityOf(task), qualitySummary: qualitySummary(task), usageSummary: usageSummary(task), executionSummary: task.execution ? executionSummary(task.execution) : null };
  const { source, report, events, execution, executions, quality, design, learning, generatedReport, usage, publish, ...rest } = task;
  if(checks)rest.designSummary={open:checks.open,blocked:checks.blocked.length,gaps:checks.gaps.length,waiting:!!design.waiting,
    eligible:task.kind==='cases'&&design.confirmed&&!checks.open?report.cases.filter(c=>['accepted','modified'].includes(quality.feedback[c.id]?.status)&&!checks.blocked.includes(c.id)).length:0,
    pending:task.kind==='cases'&&!design.confirmed,missing:task.options.aiReview?checks.missing.length:0};
  rest.hasVisuals=!!source?.visuals?.length;
  rest.sourceUrl = source?.url || task.sourceUrl || task.options?.url;
  rest.publish = { status: publish.status, url: publish.url, outOfDate: publish.outOfDate };
  rest.unclosed = report?.stats?.unclosed;
  rest.bugStats = report?.stats;
  rest.bugFetchedAt = task.kind === 'bugs' ? source?.fetchedAt : undefined;
  rest.plans = task.options?.plans;
  rest.runId = execution?.id;
  rest.runRevision = execution?.revision;
  return { ...rest, usageSummary: usageSummary(task), qualitySummary: qualitySummary(task), issueCount: report?.issues?.length ?? 0, caseCount: report?.cases?.length ?? 0, bugCount: report?.stats?.total ?? 0, counts: report?.counts ?? null, conclusion: report?.conclusion ?? null };
}

function validateInput(body, config) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AppError('请求格式错误。');
  if (body.kind && !['review', 'cases', 'bugs'].includes(body.kind)) throw new AppError('任务类型无效。');
  if (['cases', 'bugs'].includes(body.kind)) return validateWorkflow(body, config);
  if (!['demo', 'live'].includes(body.mode)) throw new AppError('请选择演示模式或真实评审。');
  if (!['sample', 'text', 'feishu'].includes(body.sourceType)) throw new AppError('请选择需求来源。');
  if (body.includeVisuals !== undefined && typeof body.includeVisuals !== 'boolean') throw new AppError('图片评审选项必须为布尔值。');
  if (body.mode === 'demo' && body.sourceType === 'feishu') throw new AppError('演示模式不读取飞书文档，请使用样例或粘贴文本。');
  if (body.mode === 'live' && !isModelReady(config)) throw new AppError('请先在连接设置中配置 AI 模型。', 409, 'MODEL_NOT_CONFIGURED');
  if (body.sourceType === 'feishu' && !isFeishuReady(config)) throw new AppError('飞书尚未配置，请先配置 .env。', 409, 'FEISHU_NOT_CONFIGURED');
  if (body.autoPublish && (body.mode !== 'live' || !isFeishuReady(config))) throw new AppError('自动生成飞书报告需要真实评审模式和有效的飞书连接。');
  if (body.title != null && (typeof body.title !== 'string' || body.title.length > 150)) throw new AppError('标题不能超过 150 个字符。');
  const result = { mode: body.mode, sourceType: body.sourceType, title: body.title?.trim() || '未命名需求', autoPublish: body.autoPublish === true, includeVisuals: body.includeVisuals !== false };
  if (body.sourceType === 'sample') result.title = DEMO_DOCUMENT.title;
  if (body.sourceType === 'text') { parseSource(body.content, result.title); result.content = body.content; }
  if (body.sourceType === 'feishu') result.url = parseFeishuUrl(body.url, config.feishu.allowedHosts).url;
  return result;
}

function caseDestination(body, config) {
  for (const key of ['parentUrl', 'targetMindnoteUrl']) if (body[key] != null && typeof body[key] !== 'string') throw new AppError('思维笔记存放位置必须是飞书链接。');
  const parentUrl = body.parentUrl?.trim(), targetMindnoteUrl = body.targetMindnoteUrl?.trim();
  if (Boolean(parentUrl) === Boolean(targetMindnoteUrl)) throw new AppError('请选择一个存放方式：提供已有思维笔记链接，或提供新建思维笔记的知识库父节点链接。');
  return targetMindnoteUrl
    ? { targetMindnoteUrl: parseResourceUrl(targetMindnoteUrl, ['mindnotes', 'mindnote', 'wiki'], config.feishu.allowedHosts).url }
    : { parentUrl: parseResourceUrl(parentUrl, ['wiki'], config.feishu.allowedHosts).url };
}

function validateWorkflow(body, config) {
  if (body.mode !== 'live' || (!(body.kind==='bugs' && body.statsOnly===true) && !isModelReady(config)) || !isFeishuReady(config)) throw new AppError('新功能需要已配置模型和飞书用户授权。', 409);
  if (body.includeVisuals !== undefined && typeof body.includeVisuals !== 'boolean') throw new AppError('图片选项必须为布尔值。');
  const input = { kind: body.kind, mode: 'live', sourceType: body.kind === 'bugs' ? 'base' : 'feishu', autoPublish: body.autoPublish === true, includeVisuals: body.includeVisuals !== false };
  if (body.kind === 'cases') {
    input.url = parseFeishuUrl(body.url, config.feishu.allowedHosts).url;
    if (body.parentUrl || body.targetMindnoteUrl || input.autoPublish || body.deferDestination !== true) {
      Object.assign(input, caseDestination(body, config));
    }
    input.title = '测试用例';
  } else {
    input.url = parseResourceUrl(body.url, ['base', 'wiki'], config.feishu.allowedHosts).url;
    if (typeof body.tableId !== 'string' || !/^tbl[A-Za-z0-9]+$/.test(body.tableId)) throw new AppError('请先读取并选择数据表。');
    if (typeof body.version !== 'string' || !body.version.trim() || body.version.length > 150) throw new AppError('请填写版本精确值（最多150字符）。');
    input.version = body.version.trim(); input.tableId = body.tableId; input.mapping = {};
    for (const key of ['version', 'title', 'status', 'severity', 'module', 'description']) {
      const value = body.mapping?.[key];
      if (value != null && (typeof value !== 'string' || value.length > 1000)) throw new AppError('字段映射无效。');
      if (['version', 'title', 'status', 'severity'].includes(key) && !value) throw new AppError('请完整映射版本、标题、状态和严重程度字段。');
      input.mapping[key] = value || '';
    }
    if (!Array.isArray(body.closedStatuses) || !body.closedStatuses.length || body.closedStatuses.length > 30 || body.closedStatuses.some(v => typeof v !== 'string' || !v.trim() || v.length > 200)) throw new AppError('请填写至少一个代表已关闭的状态精确值。');
    input.closedStatuses = [...new Set(body.closedStatuses.map(s => s.trim()))]; input.title = `版本测试报告 · ${input.version}`;
  }
  return input;
}

// Resolve defaults once: edits to a project's settings only affect future tasks.
function versionTaskInput(store, body, config) {
  if (!body || typeof body !== 'object') return validateInput(body, config);
  const context = projectContext(store, body);

  const { projectId, versionId, version, defaults } = context;
  const source = { ...body };
  if (context.project && body.projectRevision !== undefined) revision(context.project.revision, body.projectRevision);
  if (context.project && body.kind === 'bugs') {
    if (body.version && body.version !== version.name) throw new AppError('报告版本必须与所选工作区版本一致。');
    source.url ??= defaults.bugUrl;
    source.version = version.name;
    source.closedStatuses ??= defaults.closedStatuses;
    const table = defaults.bugUrl && new URL(defaults.bugUrl).searchParams.get('table');
    const sameTable = source.url === defaults.bugUrl && (!source.tableId || source.tableId === table);
    if (sameTable && table) source.tableId ??= table;
    source.mapping = { ...(sameTable ? defaults.fields : {}), version: defaults.versionField, ...body.mapping };
  }
  if (defaults && body.kind === 'cases' && !source.parentUrl && !source.targetMindnoteUrl && !(body.deferDestination===true && 'parentUrl' in body && 'targetMindnoteUrl' in body)) {
    source.parentUrl = defaults.parentUrl;
    source.targetMindnoteUrl = defaults.targetMindnoteUrl;
  }
  if (body.reviewId) {
    if (body.kind !== 'cases' || typeof body.reviewId !== 'string') throw new AppError('来源评审无效。');
    const review = store.get(body.reviewId);
    if (review.kind !== 'review' || review.status !== 'completed' || review.sourceType !== 'feishu' || !review.source?.url || !review.report ||
        review.projectId !== projectId || review.versionId !== versionId) throw new AppError('请选择同一项目和版本下已完成的飞书需求评审。');
    revision(qualityOf(review).revision, body.reviewRevision);
    if(gate(review))throw new AppError(gate(review),409);
    if(review.design&&body.designMode==='quick')throw new AppError('请保留来源评审的澄清决定，使用增强模式。');
    if (body.url && body.url !== review.source.url) throw new AppError('文档与来源评审不一致。');
    source.url = review.source.url;
    source.includeVisuals = review.source.visualCoverage?.enabled ?? false;
  }
  const input = validateInput(source, config);
  if(input.mode==='live'&&input.kind!=='bugs')
    Object.assign(input,enhanceOptions(body,defaults,body.reviewId&&store.get(body.reviewId)));
  if (body.reviewId) Object.assign(input, {reviewId: body.reviewId, reviewRevision: body.reviewRevision});
  if (input.kind==='bugs' && body.statsOnly===true) input.statsOnly=true;
  if(body.incremental!==undefined) {
    if(typeof body.incremental!=='boolean'||input.kind!=='cases'||!context.project)throw new AppError('增量生成需要项目版本。');
    input.incremental=body.incremental;
  }
  if (body.plans) {
    if (body.runId || input.kind!=='bugs' || !context.project || body.confirmScope!==true) throw new AppError('请确认同一版本内的汇总范围。');
    const plans=selectRuns(store,{projectId,versionId,version:version.name},body.plans).map(({id,revision})=>({id,revision}));
    Object.assign(input,{plans,actor:text(body.actor,'确认人',100),gates:{minPassRate:defaults.minPassRate,maxOpen:defaults.maxOpen}});
  }
  if (body.runId) {
    if (input.kind !== 'bugs' || typeof body.runId !== 'string') throw new AppError('执行计划无效。');
    const run = store.entity(body.runId);
    revision(run.revision, body.runRevision);
    if (run.projectId !== projectId || run.versionId !== versionId || run.version !== input.version) throw new AppError('执行计划与报告必须属于同一项目和版本。');
    if (body.confirmScope !== true) throw new AppError('请核对执行计划与 BugList 的测试范围。');
    Object.assign(input, {runId: run.id, runRevision: run.revision, actor: text(body.actor, '确认人', 100)});
  }
  if (!context.project) return input;
  return { ...input, projectId, versionId, version: version.name, ...(defaults.reportFolderToken && body.kind !== 'cases' ? {reportFolderToken: defaults.reportFolderToken} : {}) };
}

async function readJson(req) {
  if (!req.headers['content-type']?.includes('application/json')) throw new AppError('请求必须使用 application/json。', 415);
  const buffers = []; let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 256000) throw new AppError('请求过大，请拆分文档。', 413);
    buffers.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(buffers).toString('utf8')); }
  catch { throw new AppError('请求 JSON 格式错误。'); }
}

export function createApp({ requireLogin = true, directory = resolve(process.env.DATA_DIR || join(root, 'data')), config = configuration(), reviewer = modelReview, clientFactory, visualAnalyzer, caseGenerator = generateCases, bugGenerator = generateBugReport, qaFactory = client => new QaFeishu(client), modelFetch = fetch, authFetch = fetch, authNow = Date.now, env=process.env } = {}) {
  const store = new Store(directory); store.recover();
  const auth = new FeishuAuth({ config: config.feishu.oauth || oauthConfiguration({}), directory, fetchImpl: authFetch, now: authNow });
  const login = new WorkspaceLogin({ directory, config: auth.config, fetchImpl: authFetch, now: authNow, hasRecords: () => store.hasRecords() });
  const manual = Boolean(config.feishu.token || config.feishu.bearer);
  const modelSettings = new ModelSettings(directory, config.llm, modelFetch);
  config = { ...config, llm: modelSettings.active, feishu: { ...config.feishu, authReady: () => auth.enabled() ? auth.ready() : manual } };
  clientFactory ||= () => new FeishuClient({ ...config.feishu, ...(auth.enabled() ? { token: '', bearer: '', getToken: () => auth.accessToken() } : {}) });
  const second=configuration(Object.fromEntries(Object.entries(env).filter(([k])=>k.startsWith('REVIEWER_LLM_')).map(([k,v])=>[k.slice(9),v])));
  const hasSecond=()=>isModelReady(second)&&second.llm.model!==config.llm.model;
  const {scan,agentTick,stop}=monitor({store,clientFactory,available:()=>isFeishuReady(config)&&!auth.isAuthorizing()});
  const team=createTeam({store,login,env,authNow,authFetch,unlocked:id=>unlocked(id),saveReview});
  const imports = new Set();
  const defectLocks = new Map();
  const unlocked = id => { if (defectLocks.has(id)) throw new AppError('正在同步或写入缺陷，请稍后重试。',409); };
  const assertIdle = () => { if (imports.size || defectLocks.size || store.list().some(t => ACTIVE.includes(t.status))) throw new AppError('请等待当前评审或发布完成，再更改飞书登录状态。', 409); };
  const assertNotAuthorizing = () => { if (auth.isAuthorizing()) throw new AppError('正在进行飞书授权，请完成授权，或在连接设置中取消后再开始评审。', 409); };
  const tick=createSyncService({store,locks:defectLocks,clientFactory,qaFactory,available:()=>isFeishuReady(config)&&!auth.isAuthorizing()});
  const pending = new Set(), publishing = new Set();
  const launch = fn => { const promise = fn(); pending.add(promise); promise.then(() => pending.delete(promise), () => pending.delete(promise)); };

  function advance(task,operator) {
    const q=qualitySummary(task);
    if(gate(task)||!task.projectId||task.derivedFrom||task.status!=='completed'||q.pendingItems||task.kind==='bugs'||task.mode!=='live')return;
    const {projectId,versionId,defaults:d,version}=projectContext(store,task);
    const base={projectId,versionId,operator,automatic:true};
    const a=task.options?.agent;
    if(a&&(a.goal!=='plan'||task.design?.failed))return;
    if(task.kind==='review' && d.autoCases && task.sourceType==='feishu'){
      const prior=store.list().find(t=>!t.derivedFrom && t.options?.reviewId===task.id);
      if(prior)return {kind:'cases',id:prior.id,existing:true};
      assertNotAuthorizing();
      if(store.list().filter(t=>ACTIVE.includes(t.status)).length>=2)throw new AppError('有其他任务正在执行，请稍后手动生成用例。');
      const input=versionTaskInput(store,{...base,mode:'live',kind:'cases',reviewId:task.id,reviewRevision:q.revision,deferDestination:true},config);
      Object.assign(input,base);
      const {task:next,existing}=store.create(input,'auto-cases-'+task.id);
      if(!existing)launch(()=>run(next.id,input,config));
      return {kind:'cases',id:next.id};
    }
    if(task.kind==='cases'&&(a||d.autoPlan)&&q.adoptedItems) {
      const prior=store.listEntities('execution').find(r=>r.taskId===task.id);
      if(prior){
        if(a&&!a.planId)store.change(task.id,x=>{x.options.agent.planId=prior.id;});
        return {kind:'run',id:prior.id,existing:true};
      }
      const plan=createRun(task,{qualityRevision:q.revision,version:version.name,owner:d.owner||operator.name,environment:d.environment,build:d.build});
      store.saveEntity({...plan,...base});
      if(a)store.change(task.id,x=>{x.options.agent.planId=plan.id;delete x.automationError;});
      return {kind:'run',id:plan.id};
    }
  }
  function saveReview(task,input,other,operator) {
    guard(task);
    const before=qualitySummary(task);
    const decision=['feedback','batch-feedback'].includes(input.action);
    const undo=decision?rememberDecision(task,input):null;
    const desk=['undo','edit-case','add-case','delete-case'].includes(input.action);
    if(task.design&&(task.derivedFrom||task.status!=='completed'))throw new AppError('当前快照不可编辑。',409);
    const special=designActions.includes(input.action);
    if(task.design&&task.kind==='cases'&&input.action!=='answer-question'&&task.design.waiting&&input.action!=='confirm-points')
      throw new AppError('请先完成用例生成。',409);
    const updated=special?designEdit(task,input,operator):desk?reviseDesk(task,input,operator):mutateQuality(task,input,other);
    if(!special)afterEdit(updated,input);
    const autoFill=input.action==='confirm-points'&&updated.options.autoGap&&updated.design.generated&&!updated.design.autoTried&&updated.report.cases.length<80&&checkSuite(updated).gaps.length;
    if(autoFill){
      assertNotAuthorizing();
      if(store.list().filter(t=>ACTIVE.includes(t.status)).length>=2)throw new AppError('请等待其他任务完成后再确认范围。',429);
    }
    if(undo&&!task.derivedFrom)updated.quality.undo=undo;
    else delete updated.quality.undo;
    for(const entry of updated.quality.audit) if(entry.beforeRevision===before.revision) entry.operator=operator;
    if(input.lesson){
      if(!task.projectId||task.derivedFrom||!['feedback','answer-question'].includes(input.action)||input.status==='pending')throw new AppError('请选择项目内有效审核意见。');
      store.db.exec('BEGIN IMMEDIATE');
      try{
        store.save(updated);
        const data=learningView(store,task);
        const candidate=data.candidates.find(c=>c.source.taskId===task.id&&c.source.target===(input.action==='answer-question'?input.questionId:input.targetId));
        if(!candidate)throw new AppError('该经验已处理或没有有效依据。',409);
        const {title,content,versionId}=input.lesson;
        changeLearning(store,task,{...candidate,title,content,versionId,revision:data.revision,action:'approve'},operator);
        store.db.exec('COMMIT');
      }catch(error){store.db.exec('ROLLBACK');throw error;}
    }else store.save(updated);
    if(updated.options?.agent?.level==='auto'&&input.action==='answer-question'&&updated.design.waiting&&updated.design.points.length&&!checkSuite(updated).open){
      launch(()=>pipeline(task.id,'test_cases',operator,undefined,true));
      return publicTask(store.get(task.id),true);
    }
    if(autoFill){
      launch(()=>pipeline(task.id,'case_gap',operator,null,true));
      return publicTask(store.get(task.id),true);
    }
    const result=publicTask(updated,true);
    if((special||decision)&&(special||before.pendingItems>0 || (task.kind==='review'&&!before.pendingItems&&!task.report.issues.length&&input.targetId==='summary'&&input.status==='accepted'))){
      try {
        result.next=advance(updated,operator);
        if(updated.options?.agent)result.agent=agentSummary(store.get(updated.id));
      }
      catch(error){
        result.automationError=error instanceof AppError?error.message:'自动衔接失败，请手动继续。';
        if(updated.options?.agent)store.change(updated.id,x=>{x.automationError=result.automationError;});
      }
    }
    if(updated.design&&updated.options.autoPublish&&updated.publish.status==='idle'&&!gate(updated,{publish:true})){
      launch(()=>publish(updated.id));
      return {...publicTask(store.get(updated.id),true),next:result.next};
    }
    return result;
  }
  function stale(task) {
    if(!task.executions)return false;
    return task.executions.some(r=>{
      const current=store.entity(r.id);
      return current.revision!==r.revision || (current.defects?.fetchedAt>task.source.fetchedAt && current.defects.fingerprint!==task.source.fingerprint);
    });
  }
  async function publish(id) {
    if (publishing.has(id)) throw new AppError('报告正在写入或校验，请勿重复提交。', 409);
    const task = store.get(id);
    if(!task.publish.url&&gate(task,{publish:true}))throw new AppError(gate(task,{publish:true}),409);
    if (!task.report || task.mode !== 'live') throw new AppError('只有真实评审生成的报告可以写入飞书。', 409);
    if (!isFeishuReady(config)) throw new AppError('请先配置飞书连接。', 409);
    if (task.publish.status === 'published') return task;
    if (task.kind === 'cases' && !task.publish.url) caseDestination(task.options, config);
    if (['uncertain', 'creating'].includes(task.publish.status)) throw new AppError('上次创建结果未知，请先在飞书确认，系统不会重复创建。', 409, 'PUBLISH_UNCERTAIN');
    publishing.add(id);
    const client = clientFactory();
    try {
      store.stage(id, 'publishing', task.publish.url ? '回读校验已有报告' : '创建独立飞书报告');
      if (task.kind === 'cases') {
        const api = qaFactory(client);
        if (!task.publish.url) {
          if (task.options.targetMindnoteUrl) {
            const existing = await api.resolveMindnote(task.options.targetMindnoteUrl);
            await api.nodes(existing.token);
            store.change(id, t => { t.publish = { status: 'verifying', ...existing }; });
          } else {
            const parent = parseResourceUrl(task.options.parentUrl, ['wiki'], config.feishu.allowedHosts);
            await api.wiki(parent.token);
            store.change(id, t => { t.publish.status = 'creating'; });
            const created = await api.createMindnote(task.options.parentUrl, `测试用例：${task.source.title}`);
            store.change(id, t => { t.publish = { status: 'verifying', ...created }; });
          }
        }
        await writeCaseMindnote(api, store.get(id), state => store.change(id, t => { t.publish = { ...state, status: 'verifying' }; }));
        store.change(id, t => { t.publish.status = 'published'; t.publish.error = null; t.publish.publishedAt = new Date().toISOString(); });
        return store.get(id);
      }
      const markdown = task.publish.markdown || renderTask(task);
      if (markdown.length > MAX_DOCUMENT_CHARS) throw new AppError('报告超过当前飞书回读校验上限，请先导出本地报告并拆分数据后重试。未创建云端文档。', 413);
      if (!task.publish.url) {
        // Connectivity/schema preflight happens before the potentially ambiguous create operation.
        await client.connect();
        client.schema('create-doc'); client.schema('fetch-doc');
        store.change(id, current => { current.publish = { status: 'creating', url: null, markdown }; });
        const url = await client.createReport(`${task.kind === 'bugs' ? '版本测试报告' : task.source.visualCoverage?.enabled && task.source.visualCoverage.total ? '图文需求评审' : '需求评审'}：${task.source.title}`, markdown, task.reportFolderToken);
        store.change(id, current => { current.publish = { status: 'verifying', url, markdown }; });
      } else store.change(id, current => { current.publish.status = 'verifying'; });
      const current = store.get(id);
      const source = await client.fetchDocument(current.publish.url);
      verifyPublished(source, current, markdown);
      store.change(id, current => { current.publish.status = 'published'; current.publish.error = null; current.publish.publishedAt = new Date().toISOString(); });
    } catch (error) {
      store.change(id, current => {
        const rejected = error instanceof AppError && error.confirmedNotCreated === true;
        current.publish.status = current.publish.url ? 'verify_failed' : current.publish.status === 'creating' && !rejected ? 'uncertain' : 'failed';
        current.publish.error = error instanceof AppError ? error.message : '飞书写入失败，请检查连接后重试。';
      });
    } finally {
      await client.close(); publishing.delete(id);
      store.stage(id, 'completed', store.get(id).publish.status === 'published' ? '评审完成，飞书报告已核验' : '评审已完成，飞书报告待处理');
    }
    return store.get(id);
  }

  const meter=id=>entry=>store.change(id,t=>{
    const calls=t.usage.calls,index=calls.findIndex(c=>c.id===entry.id);
    if(index<0)guard(t,entry);
    if(index<0)calls.push(entry);else calls[index]=entry;
  });
  async function pipeline(id,stage,operator,ids,automatic=false,independent=false){
    const t=store.get(id),opts=t.options;
    const current=()=>digest([config.llm,t.projectId&&projectContext(store,t).project.revision,
      t.projectId&&store.db.prepare('SELECT body FROM qa_entities WHERE id=?').get('memory:'+t.projectId)?.body,
      opts.reviewId&&qualityOf(store.get(opts.reviewId)).revision]);
    try{
      const learning=prepareLearning(store,opts,t.source);
      const step=(name,selection,auto=automatic,extra=false)=>{
        const item=store.get(id);
        guard(item);
        if(extra)ensure(hasSecond(),'独立模型不可用。');
        return withMetering(meter(id),()=>performStage({
          store,id,stage:name,operator,automatic:auto,learning,modelFetch,current,
          config:{...config,...(extra?second:{}),independent:extra,projectMemory:learning?.memory},
          selection:extra?selection:selectTargets(item,name,selection)
        }));
      };
      const unreviewed=()=>{
        const item=store.get(id),retained=item.design.delta?.retained||[];
        return checkSuite(item).missing.filter(id=>!retained.includes(id))
          .sort((a,b)=>item.report.cases.find(c=>c.id===a).priority.localeCompare(item.report.cases.find(c=>c.id===b).priority)).slice(0,20);
      };
      const disputed=()=>checkSuite(store.get(id)).queue.filter(x=>['冲突','需核实'].includes(x.level)).map(x=>x.id).slice(0,10);
      if(stage==='design_points'){
        if(await step(stage)&&!store.get(id).design.waiting){
          if(opts.agent?.level==='manual'||store.get(id).options?.agent?.state==='paused')store.change(id,x=>{x.design.waiting=true;});
          else stage='test_cases';
        }
      }
      if(stage!=='design_points'){
        let ok=await step(stage,independent?disputed():ids,automatic,independent);
        if(ok&&opts.agent&&['test_cases','case_gap'].includes(stage)){
          store.change(id,x=>{guard(x);x.status='completed';repair(x);x.status='reviewing';});
        }
        if(ok&&(stage==='test_cases'||opts.agent&&stage==='case_gap')&&opts.aiReview&&unreviewed().length)
          ok=await step('case_review',unreviewed());
        if(ok&&opts.agent?.second&&!independent&&disputed().length&&!store.get(id).design.stages.some(s=>s.independent))
          await step('case_review',disputed(),true,true);
        const item=store.get(id);
        if(ok&&stage==='test_cases'&&opts.autoGap&&item.design.generated&&!item.design.autoTried&&item.report.cases.length<80&&checkSuite(item).gaps.length)
          await step('case_gap',undefined,true);
      }
      const item=store.get(id);
      store.stage(id,'completed',item.design.error?'阶段未完成，可单独重试':item.design.waiting?'处理澄清后继续':'增强检查完成');
      const saved=store.get(id);
      if(!gate(saved)&&(!opts.agent||!saved.design.failed)){
        if(opts.autoPublish&&saved.publish.status==='idle'&&!gate(saved,{publish:true}))await publish(id);
        if(stage==='case_review'||stage==='requirement_review'||opts.agent){
          try{advance(saved,operator);}
          catch(error){store.change(id,t=>{t.automationError=error instanceof AppError?error.message:'自动衔接失败，请手动继续。';});}
        }
      }
    }catch(e){
      const item=store.get(id);
      if(item.status==='completed')return;
      if(item.options?.agent?.state==='paused'&&item.design?.points.length&&!item.design.generated)
        store.change(id,x=>{x.design.waiting=true;});
      if(!item.report){
        if(!item.options?.agent)throw e;
        store.change(id,x=>{x.error=e instanceof AppError?e.message:'阶段未完成';});
        store.stage(id,'failed','阶段暂停');return;
      }
      store.change(id,t=>{t.design.error=e instanceof AppError?e.message:'未完成，请核对配置后重试。';});
      store.stage(id,'completed','阶段暂停');
    }
  }
  async function run(id, input, taskConfig) {
    store.change(id, task => { task.usage ??= { calls: [] }; });
    return withMetering(meter(id), async () => {
    try {
      // Capture both links synchronously before external I/O, including the exact confirmed revision.
      const review = input.reviewId && store.get(input.reviewId);
      const plans=input.plans && selectRuns(store,input,input.plans);
      const execution = input.runId && store.entity(input.runId);
      store.stage(id, 'reading', review ? '复用评审文档和图像快照' : input.kind === 'bugs' ? '读取版本缺陷' : input.sourceType === 'feishu' ? '读取飞书需求文档' : '解析需求正文');
      let source;
      if (review) {
        source = safeRequirement(review.source);
        store.change(id, task => { task.visualOriginId = review.visualOriginId || review.id; });
      } else if (input.kind === 'bugs') {
        const client = clientFactory();
        try { source = await qaFactory(client).bugs(input); } finally { await client.close(); }
      } else if (input.sourceType === 'feishu') {
        const client = clientFactory();
        try {
          try{source=safeRequirement(await client.fetchDocument(input.url));}
          catch(error){
            if(!input.agent||![429,502,503,504].includes(error.status)||error.code==='FEISHU_TOOL_ERROR')throw error;
            guard(store.get(id));
            store.stage(id,'reading','临时读取失败，重试一次');
            source=safeRequirement(await client.fetchDocument(input.url));
          }
          guard(store.get(id));
          if(input.deltaFrom){
            ensure(source.fingerprint===input.expectedFingerprint,'原文又有变更，请重新检查。');
            const previous=store.get(input.deltaFrom);
            revision(previous.quality.revision,input.deltaRevision);
            const visual=await compareVisuals(source,previous.source,client);
            ensure(!visual.unknown.length&&visual.fingerprint===input.expectedVisual,'图像或画板又有变化，请重新检查。');
          }
          store.change(id, task => { task.source = source; task.title = source.title; });
          source = await enrichVisuals(source, { client, config: input.agent?{...taskConfig,deltaVisualCache:true}:taskConfig, directory, taskId: id, enabled: input.includeVisuals, analyzer: visualAnalyzer, onProgress: message => store.stage(id, 'reading', message) });
        } finally { await client.close(); }
      } else source = parseSource(input.sourceType === 'sample' ? DEMO_DOCUMENT.content : input.content, input.title);
      store.change(id, task => { task.source = source; task.title = source.title; });
      store.stage(id, 'reviewing', input.kind === 'cases' ? '生成模块化测试用例' : input.kind === 'bugs' ? '计算版本统计并分析缺陷风险' : input.mode === 'demo' ? '运行本地演示规则' : '执行八个维度的 AI 评审');
      if(input.designMode==='enhanced'){
        if(taskConfig.llm!==config.llm)throw new AppError('读取文档期间模型配置已变化，请重新确认。',409);
        if(review)revision(qualityOf(store.get(review.id)).revision,input.reviewRevision);
        store.change(id,t=>{
          t.options??=input;
          guard(t);
          openDesign(t,review);
          if(input.agent){
            t.design.regression=regressionRisks(store,t).filter(r=>r.unlinked&&
              (source.content.includes(r.module)||r.examples.some(x=>source.content.includes(x.title))))
              .slice(0,5).map(r=>({module:r.module,examples:r.examples.filter(x=>!x.linked).slice(0,3).map(x=>x.title)}));
            t.design.rules=activeRules(store,t).map(({action,quote,module,preconditions,expected})=>({action,quote,module,preconditions,expected}));
            if(input.deltaFrom){
              const old=store.get(input.deltaFrom);
              revision(old.quality.revision,input.deltaRevision);
              seedDelta(t,old);
            }
          }
        });
        if(store.get(id).design.generated){store.stage(id,'completed','增量草稿待确认');return;}
        await pipeline(id,input.kind==='cases'?'design_points':'requirement_review',input.operator);
        return;
      }
      const learning=prepareLearning(store,input,source);
      if(learning)taskConfig={...taskConfig,projectMemory:learning.memory};
      const raw = input.kind === 'cases' ? await caseGenerator(source, taskConfig, review && reviewContext(review)) : input.statsOnly ? {summary:'根据本次缺陷快照计算，未调用 AI。',risks:[],limitations:[]} : input.kind === 'bugs' ? await bugGenerator(source, taskConfig, input.closedStatuses) : input.mode === 'demo' ? demoReview(source) : await reviewer(source, taskConfig);
      store.stage(id, 'validating', input.kind === 'bugs' ? '核验缺陷引用与程序统计' : '核验来源依据与输出结构');
      const report = input.kind === 'cases' ? (learning ? combineCases(raw,source,learning,normalizeCases) : normalizeCases(raw, source)) : input.kind === 'bugs' ? normalizeBugReport(raw, source, input.closedStatuses) : validateReview(raw, source);
      store.change(id, task => {
        task.report = report;
        if(learning) task.learning=learning.snapshot;
        if (review) inheritBaseline(task, review);
        if(plans) attachRelease(task,plans,input);
        if (execution) {
          task.status = 'completed';
          attachExecution(task, execution, {revision: 0, runRevision: input.runRevision, actor: input.actor, confirmScope: true});
        }
      });
      if (input.autoPublish && !stale(store.get(id))) await publish(id);
      else if(input.autoPublish) store.stage(id,'completed','执行数据已变化，自动发布已暂停');
      else store.stage(id, 'completed', input.kind === 'cases' ? '用例生成完成，可预览或发布原生思维笔记' : input.kind === 'bugs' ? '版本报告生成完成，可导出或发布' : input.mode === 'demo' ? '演示评审完成' : '评审完成，报告可导出');
    } catch (error) {
      store.change(id, task => { task.error = error instanceof AppError ? error.message : '评审发生异常，请重试。'; task.errorCode = error.code || 'REVIEW_FAILED'; });
      store.stage(id, 'failed', '评审未完成');
    }
    });
  }

  const server = createServer(async (req, res) => {
    const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(body)); };
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      const host = req.headers.host || '';
      if (!/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host)) throw new AppError('仅允许本机访问。', 403);
      const url = new URL(req.url, `http://${host}`), path = url.pathname;
      // The OAuth GET callback is protected by state + HttpOnly cookie + PKCE.
      const oauthCallback = path === CALLBACK_PATH && req.method === 'GET';
      // A top-level homepage navigation after OAuth retains cross-site fetch metadata.
      // Allow only the static shell, never APIs, frames or cross-origin fetch requests.
      const homepageNavigation = path === '/' && req.method === 'GET' && req.headers['sec-fetch-mode'] === 'navigate' && req.headers['sec-fetch-dest'] === 'document';
      if (!oauthCallback && !homepageNavigation && ((req.headers.origin && req.headers.origin !== url.origin) || req.headers['sec-fetch-site'] === 'cross-site')) throw new AppError('不允许跨站访问本地评审服务。', 403);
      const clearCookie = `${AUTH_COOKIE}=; HttpOnly; SameSite=Lax; Path=/api/auth/feishu; Max-Age=0`;
      const readCookie = name => (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(name + '='))?.slice(name.length + 1);
      const guest=team.session(readCookie(LOGIN_COOKIE));
      const user = login.user(auth.session, readCookie(LOGIN_COOKIE));
      const sessionCookie = (ticket, ttl) => `${LOGIN_COOKIE}=${ticket}; HttpOnly; SameSite=Lax; Path=/api; Max-Age=${ttl}`;
      const operator={id:user?auth.session.browser.profile.key:'local',name:user?.name||'本地用户'};
      if (path === '/api/auth/session' && req.method === 'GET') return json(200, { authenticated: !!user||!!guest, member:!!guest, team:team.enabled, user:guest?{name:guest.name}:user, configured: auth.configured(), error: auth.lastError || auth.configError(), redirectOrigin: auth.redirectUrl()?.origin });
      if (oauthCallback) {
        const cookie = readCookie(AUTH_COOKIE);
        let ticket;
        try { ticket = team.isMemberLogin(url.searchParams.get('state'))?
          await team.complete(url.searchParams,cookie,url.origin):await auth.complete(url.searchParams, cookie, url.origin, login); }
        catch { res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end('<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><title>飞书授权未完成</title><p>登录请求已过期或浏览器不匹配，请使用发起登录的电脑浏览器重新授权。</p><a href="/#login">返回工作台登录</a></html>'); }
        res.writeHead(303, { Location: ticket ? '/#welcome' : '/#login', 'Set-Cookie': ticket ? [clearCookie, sessionCookie(ticket, LOGIN_SECONDS)] : clearCookie }); return res.end();
      }
      if (path === '/api/auth/feishu/start' && req.method === 'POST') {
        const options = await readJson(req);
        if(options?.member===true){
          const attempt=team.start(url.origin);
          res.setHeader('Set-Cookie', AUTH_COOKIE+'='+attempt.cookie+'; HttpOnly; SameSite=Lax; Path=/api/auth/feishu; Max-Age=300');
          return json(200,{authorizationUrl:attempt.authorizationUrl});
        }
        assertIdle();
        if ((options?.createRecords||options?.updateRecords) && !user) throw new AppError('请先登录再补充授权。',403);
        const login = auth.start(url.origin, options?.createRecords === true,options?.updateRecords===true);
        res.setHeader('Set-Cookie', `${AUTH_COOKIE}=${login.cookie}; HttpOnly; SameSite=Lax; Path=/api/auth/feishu; Max-Age=${login.expiresIn}`);
        return json(200, { authorizationUrl: login.authorizationUrl, expiresIn: login.expiresIn });
      }
      if(guest&&path.startsWith('/api/')){
        if(path==='/api/team'&&req.method==='GET')return json(200,team.inbox(guest));
        if(path==='/api/team'&&req.method==='POST'){
          const b=await readJson(req);
          ensure(team.session(readCookie(LOGIN_COOKIE)),'请重新登录。',401);
          const {projectId,versionId}=projectContext(store,b);
          return json(200,await team.act({projectId,versionId},b,guest));
        }
        if(path==='/api/auth/feishu/logout'&&req.method==='POST'){
          await readJson(req);
          team.logout(readCookie(LOGIN_COOKIE));
          res.setHeader('Set-Cookie',sessionCookie('',0));return json(200,{ok:true});
        }
        throw new AppError('成员仅可访问所属项目的协作区。',403);
      }
      if (requireLogin && path.startsWith('/api/') && !user) throw new AppError('请使用飞书账号登录工作台。', 401, 'WORKSPACE_LOGIN_REQUIRED');
      if (['/api/auth/feishu/logout', '/api/auth/feishu/cancel'].includes(path) && req.method === 'POST') {
        await readJson(req); assertIdle();
        if (path.endsWith('/logout')) auth.logout(); else auth.cancel();
        res.setHeader('Set-Cookie', path.endsWith('/logout') ? [clearCookie, sessionCookie('', 0)] : clearCookie); return json(200, { ok: true });
      }
      if (req.method === 'POST' && ['/api/model/check', '/api/model/save'].includes(path)) {
        const body = await readJson(req);
        const values = modelSettings.candidate(body);
        if (path.endsWith('/check')) return json(200, await modelSettings.check(values));
        config = { ...config, llm: modelSettings.save(values, body) };
        return json(200, publicModelConfig(config));
      }
      const agentRoute=path.match(/^\/api\/agent\/([a-f0-9-]{36})\/([a-f0-9-]{36})$/);
      if(agentRoute){
        const scope={projectId:agentRoute[1],versionId:agentRoute[2]};
        projectContext(store,scope);
        const scoped=t=>t.projectId===scope.projectId&&t.versionId===scope.versionId;
        const watches=()=>store.listEntities('watch').filter(scoped);
        if(req.method==='GET')return json(200,{second:hasSecond(),watches:watches(),evaluation:evaluation(store,scope),
          team:team.view(scope,operator)});
        ensure(req.method==='POST','请求方式无效。',405);
        const b=await readJson(req);
        ensure(b&&typeof b==='object'&&!Array.isArray(b),'请求格式无效。',400);
        if(['freeze','revoke','activate'].includes(b.action))return json(200,evaluation(store,scope,b,operator));
        if(b.action==='team')return json(200,await team.act(scope,b,operator,auth.session?.browser?.profile?.tenant));
        const t=b.taskId?store.get(b.taskId):null;
        if(t)ensure(scoped(t)&&!t.derivedFrom,'目标不属于当前范围。',403);
        assertNotAuthorizing();
        if(b.action==='scan'&&t){
          const current=watches().find(x=>x.taskId===t.id);
          return json(200,await scan(t,b.minutes||current?.minutes||0));
        }
        if(b.action==='stop'&&t){
          const w=watches().find(x=>x.taskId===t.id);
          ensure(w,'未设置监控。');
          return json(200,stop(w));
        }
        const capacity=()=>ensure(store.list().filter(x=>ACTIVE.includes(x.status)).length<2,'已有两个任务正在执行。',429);
        if(b.action==='start'||b.action==='delta'){
          capacity();
          const key=req.headers['idempotency-key'];
          ensure(typeof key==='string'&&/^[A-Za-z0-9_-]{8,128}$/.test(key),'缺少请求标识。',400);
          const delta=b.action==='delta',a=policy(b,hasSecond());
          const w=delta&&watches().find(x=>x.taskId===t?.id);
          if(delta){
            guard(t||{});
            ensure(t?.design?.generated&&t.design.confirmed&&w?.changed&&w.time===b.time&&!w.visual.unknown.length&&a.goal!=='review','请先检查变更并确认来源测试范围，资源未知时不能增量生成。');
            revision(t.quality.revision,w.revision);
          }
          const input=versionTaskInput(store,{...scope,kind:a.goal==='review'?'review':'cases',mode:'live',sourceType:'feishu',
            designMode:'enhanced',url:delta?t.source.url:b.url,deferDestination:true,includeVisuals:delta?true:b.includeVisuals,
            aiReview:a.goal!=='review'&&a.level!=='manual',autoGap:a.level==='auto'},config);
          Object.assign(input,{operator,agent:a,incremental:false});
          if(delta)Object.assign(input,{deltaFrom:t.id,deltaRevision:w.revision,expectedFingerprint:w.fingerprint,expectedVisual:w.visual.fingerprint});
          if(!delta){
            const active=store.list().find(x=>scoped(x)&&x.options?.agent&&x.options.url===input.url&&
              x.options.agent.goal===a.goal&&x.options.agent.state==='active'&&ACTIVE.includes(x.status));
            if(active)return json(200,{id:active.id});
          }
          const result=store.create(input,'agent-'+(delta?digest([t.id,w.revision,w.fingerprint,w.visual.fingerprint]):key));
          if(!result.existing)launch(()=>run(result.task.id,input,config));
          return json(200,{id:result.task.id});
        }
        const a=t?.options?.agent;
        ensure(a&&a.state!=='cancelled'&&t.status!=='publishing','当前任务不可操作。');
        if(b.action==='pause'||b.action==='cancel'){
          a.state=b.action==='pause'?'paused':'cancelled';
          t.events.push({time:new Date().toISOString(),text:a.state==='paused'?'暂停后续阶段':'取消后续阶段',operator});
          return json(200,agentSummary(store.save(t)));
        }
        ensure(b.action==='resume'&&!ACTIVE.includes(t.status),'请等待当前步骤完成。');
        capacity();
        Object.assign(a,limits({...a,...b}),{state:'active'});
        const d=t.design;
        const waiting=d?.questions.some(q=>q.blocking&&['pending','deferred'].includes(q.status));
        if(waiting&&a.goal!=='review'&&!d.generated){
          d.waiting=true;delete d.error;store.save(t);
          return json(200,{id:t.id});
        }
        t.events.push({time:new Date().toISOString(),text:'继续任务 · 调用上限 '+a.maxCalls,operator});
        t.error=null;
        store.save(t);
        if(!d)launch(()=>run(t.id,t.options,config));
        else{
          const stage=d.failed||(d.waiting||t.kind==='cases'&&!d.generated?(d.points.some(p=>!p.retained)?'test_cases':'design_points'):null);
          if(stage){
            const last=d.stages.at(-1);
            const retry=last?.name===stage&&['failed','interrupted','stale'].includes(last.state);
            const selection=retry&&last.selection?.length?last.selection:undefined;
            launch(()=>pipeline(t.id,stage,operator,selection,false,retry&&!!last.independent));
          }
          else if(t.kind==='cases'&&d.generated&&t.options.aiReview&&checkSuite(t).missing.length)
            launch(()=>pipeline(t.id,'case_review',operator));
          else if(t.kind==='cases'&&d.generated&&t.options.autoGap&&!d.autoTried&&checkSuite(t).gaps.length)
            launch(()=>pipeline(t.id,'case_gap',operator,undefined,true));
          else {delete d.error;store.save(t);advance(t,operator);}
        }
        return json(200,{id:t.id});
      }
      const learningRoute=path.match(/^\/api\/learning\/([a-f0-9-]{36})\/([a-f0-9-]{36})$/);
      if(learningRoute) {
        const scope={projectId:learningRoute[1],versionId:learningRoute[2]};
        projectContext(store,scope);
        if(req.method==='GET'&&url.searchParams.get('settings')==='1')return json(200,learningSettings(store,scope,url.searchParams.get('pending')==='1'));
        if(req.method==='POST'){
          const body=await readJson(req);
          if(body?.action==='import'){
            assertNotAuthorizing();
            if(imports.has(scope.projectId))throw new AppError('该项目正在读取飞书缺陷。',409);
            const client=clientFactory();
            imports.add(scope.projectId);
            try {await importBugs(store,scope,body,operator,qaFactory(client));}
            finally {imports.delete(scope.projectId);await client.close();}
          }else changeLearning(store,scope,body,operator);
        }else if(req.method!=='GET')throw new AppError('不支持的知识操作。',405);
        return json(200,learningView(store,scope));
      }
      if (path === '/api/projects' || path.startsWith('/api/projects/')) {
        const patch = req.method==='PATCH' ? await readJson(req) : null;
        if (req.method==='PATCH' && [...defectLocks.values()].includes(path.split('/')[3])) {
          throw new AppError('正在处理该项目的缺陷，请稍后再改配置。',409);
        }
        return await projectRoutes({ store, path, includeVersions: url.searchParams.get('versions') === '1', method: req.method, body: () => req.method==='PATCH' ? patch : readJson(req), json, allowedHosts: config.feishu.allowedHosts });
      }
      if (path === '/api/config' && req.method === 'GET') return json(200, { version: '1.7.0', features: {agent:true,defects:true,release:true}, model: publicModelConfig(config), providers: MODEL_PROVIDERS, feishu: { configured: isFeishuReady(config), mode: auth.enabled() ? 'oauth' : manual ? 'manual' : 'none', oauth: auth.status() }, dimensions: DIMENSIONS, maxDocumentChars: MAX_DOCUMENT_CHARS });
      if (path === '/api/sample' && req.method === 'GET') return json(200, DEMO_DOCUMENT);
      const imageMatch = path.match(/^\/api\/tasks\/([a-f0-9-]{36})\/visuals\/(V\d{3,})\.png$/);
      if (imageMatch && req.method === 'GET') {
        const [, id, assetId] = imageMatch;
        const visualTask = store.get(id);
        const asset = visualTask.source?.visuals?.find(a => a.id === assetId && a.preview);
        if (!asset) throw new AppError('资源预览不存在。', 404);
        const image = await readFile(join(directory, 'visuals', visualTask.visualOriginId || id, `${assetId}.png`));
        res.setHeader('Content-Type', 'image/png'); return res.end(image);
      }
      if(path==='/api/release/preview'&&req.method==='POST'){
        const body=await readJson(req),ctx=projectContext(store,body);
        if(!ctx.project)throw new AppError('请选择项目和版本。');
        const runs=selectRuns(store,{...body,version:ctx.version.name},body.plans);
        const recent=store.listEntities('execution').filter(r=>r.versionId===ctx.versionId&&r.defects?.projectRevision===ctx.project.revision&&r.defects?.fetchedAt).map(r=>r.defects);
        for(const t of store.list()) if(t.versionId===ctx.versionId && t.kind==='bugs'&&t.status==='completed'&&t.source?.url===ctx.defaults.bugUrl&&t.source?.mapping?.version===ctx.defaults.versionField&&JSON.stringify(t.report.stats.closedStatuses)===JSON.stringify(ctx.defaults.closedStatuses)) recent.push({stats:t.report.stats,fetchedAt:t.source.fetchedAt});
        const latest=recent.sort((a,b)=>b.fetchedAt.localeCompare(a.fetchedAt))[0];
        return json(200,{...consolidate(runs,latest?.stats,ctx.defaults),stats:latest?.stats,fetchedAt:latest?.fetchedAt});
      }
      if (path === '/api/tasks' && req.method === 'GET') return json(200, store.list().map(t => publicTask(t)));
      if (path === '/api/tasks' && req.method === 'POST') {
        assertNotAuthorizing();
        const input = versionTaskInput(store, await readJson(req), config);
        input.operator=operator;
        const key = req.headers['idempotency-key'] || randomUUID();
        if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(key)) throw new AppError('请求标识格式错误。');
        if (store.list().filter(t => ACTIVE.includes(t.status)).length >= 2) throw new AppError('已有两个任务正在执行，请稍后再试。', 429);
        const { task, existing } = store.create(input, key);
        if (!existing) launch(() => run(task.id, input, config));
        return json(existing ? 200 : 202, publicTask(store.get(task.id), true));
      }
      const designPath=path.match(/^\/api\/tasks\/([a-f0-9-]{36})\/design(?:\/(run|resume))?$/);
      if(designPath){
        const [,id,action]=designPath;
        const body=req.method==='POST'?await readJson(req):null;
        const task=store.get(id),d=task.design;
        if(!d)throw new AppError('该任务未启用增强检查。',404);
        if(!action&&req.method==='GET')return json(200,{...d,checks:checkSuite(task),revision:task.quality.revision});
        if(!action||task.kind!=='cases'||!body||req.method!=='POST'||task.derivedFrom)throw new AppError('无效的增强操作。');
        guard(task);
        const key=req.headers['idempotency-key'];
        if(typeof key!=='string'||!/^[A-Za-z0-9_-]{8,128}$/.test(key))throw new AppError('缺少有效的请求标识。');
        const hash=digest([action,body]),prior=d.requests.find(r=>r.key===key);
        if(prior){
          if(prior.hash!==hash)throw new AppError('相同请求标识不能用于不同内容。',409);
          return json(200,publicTask(task,true));
        }
        revision(task.quality.revision,body.revision);
        assertNotAuthorizing();
        if(task.status!=='completed'||!['idle','published','failed'].includes(task.publish.status))throw new AppError('当前任务不可修改。',409);
        if(store.list().filter(t=>ACTIVE.includes(t.status)).length>=2)throw new AppError('请等待其他任务完成。',429);
        const resume=action==='resume';
        if(resume?(!d.waiting||d.generated||d.questions.some(q=>q.blocking&&['pending','deferred'].includes(q.status))):
          (!d.generated||!['case_gap','case_review'].includes(body.stage)))throw new AppError('阶段已完成或有未处理的阻塞问题。',409);
        const stage=resume?(d.points.some(p=>!p.retained)?'test_cases':'design_points'):body.stage;
        if(!resume&&!Array.isArray(stage==='case_gap'?body.pointIds:body.caseIds))throw new AppError('请明确选择本轮复核或补缺目标。');
        const ids=selectTargets(task,stage,stage==='case_gap'?body.pointIds:body.caseIds);
        d.requests.push({key,hash,stage,revision:body.revision});
        store.save(task);
        launch(()=>pipeline(id,stage,operator,ids));
        const result=store.get(id);
        return json(202,{...publicTask(result,true),stageId:result.design.stages.at(-1)?.id});
      }
      const match = path.match(/^\/api\/tasks\/([a-f0-9-]{36})(?:\/(export|publish|issues|quality|execution|republish|compare))?$/);
      if (match) {
        const [, id, action] = match;
        const task = store.get(id);
        if (!action && req.method === 'GET') return json(200, {...publicTask(task,true),stale:stale(task)});
        if (action === 'republish' && req.method === 'POST') {
          assertNotAuthorizing();
          const input = await readJson(req), current = store.get(id);
          revision(qualityOf(current).revision, input.revision);
          if(gate(current,{publish:true}))throw new AppError(gate(current,{publish:true}),409);
          if (current.status !== 'completed' || current.mode !== 'live' || current.publish.status !== 'published' || !current.publish.outOfDate || !isFeishuReady(config)) throw new AppError('只有已发布且本地已修订的真实报告可创建独立修订版。', 409);
          if (current.revisionCopy?.revision === qualityOf(current).revision) return json(200, publicTask(store.get(current.revisionCopy.id), true));
          if (stale(current) && input.allowStale !== true) throw new AppError('报告快照已过期，请重新汇总或确认发布历史快照。',409);
          const { task: copy } = store.create({ mode: current.mode, sourceType: current.sourceType, title: current.title, kind: current.kind, projectId: current.projectId, versionId: current.versionId, reportFolderToken: current.reportFolderToken }, `revision-${id}-${qualityOf(current).revision}`);
          Object.assign(copy, { options: current.options, source: current.source, report: current.report, generatedReport: current.generatedReport, quality: current.quality, design:current.design, execution: current.execution, executions:current.executions,release:current.release, learning:current.learning, usage: { calls: [] }, derivedFrom: id, visualOriginId: current.visualOriginId || id, status: 'completed', stage: '修订快照已创建，准备发布' });
          store.save(copy); store.change(id, t => { t.revisionCopy = { id: copy.id, revision: qualityOf(current).revision }; });
          launch(async () => { try { await publish(copy.id); } catch { /* publish persists errors */ } });
          return json(202, publicTask(store.get(copy.id), true));
        }
        if (action==='compare'&&req.method==='POST'){
          assertNotAuthorizing();
          const request=await readJson(req);
          if(!['review','cases'].includes(task.kind)||task.sourceType!=='feishu'||task.status!=='completed'||!task.source?.url)throw new AppError('请选择已完成的飞书需求或用例。');
          const key='compare:'+id;
          if(imports.has(key))throw new AppError('正在对比此文档。',409);
          const client=clientFactory();imports.add(key);
          try{
            const fresh=safeRequirement(await client.fetchDocument(task.source.url));
            const visual=request?.includeVisuals===true?await compareVisuals(fresh,task.source,client):null;
            return json(200,compareDocument(task,fresh,store.list(),visual));
          }finally{imports.delete(key);await client.close();}
        }
        if (action === 'quality' && req.method === 'PATCH') {
          const input = await readJson(req);
          if(!input||typeof input!=='object'||Array.isArray(input))throw new AppError('请提交有效审核内容。');
          const current = store.get(id);
          const other = input.action === 'import-baseline' ? store.get(input.sourceTaskId) : null;
          if (other && other.projectId !== current.projectId) throw new AppError('只能复用同一项目的需求基线。');
          return json(200, saveReview(current,input,other,operator));
        }
        if (action === 'execution' && req.method === 'POST') {
          const input = await readJson(req), current = store.get(id), run = store.entity(input.runId);
          if(current.executions)throw new AppError('多计划报告请重新汇总。');
          return json(200, publicTask(store.save(attachExecution(current, run, input)), true));
        }
        if (action === 'export' && req.method === 'GET') {
          if (!task.report) throw new AppError('报告还未生成。', 409);
          const format = url.searchParams.get('format') || 'markdown';
          if (!['markdown', 'json'].includes(format)) throw new AppError('导出格式不支持。');
          res.setHeader('Content-Disposition', `attachment; filename="review-${id}.${format === 'json' ? 'json' : 'md'}"`);
          res.setHeader('Content-Type', format === 'json' ? 'application/json; charset=utf-8' : 'text/markdown; charset=utf-8');
          return res.end(format === 'json' ? JSON.stringify(task, null, 2) : renderTask(task));
        }
        if (action === 'publish' && req.method === 'POST') {
          assertNotAuthorizing();
          const publishInput = await readJson(req), task = store.get(id);
          if (!publishInput || typeof publishInput !== 'object' || Array.isArray(publishInput)) throw new AppError('发布请求格式错误。');
          if (!task.report || task.mode !== 'live' || !isFeishuReady(config)) throw new AppError('飞书发布需要已完成的真实评审和已配置的飞书连接。', 409);
          if(task.status!=='completed'||(!task.publish.url&&gate(task,{publish:true})))throw new AppError(gate(task,{publish:true})||'请等待任务完成。',409);
          if(stale(task)&&!task.publish.url&&publishInput.allowStale!==true)throw new AppError('报告快照已过期，请重新汇总或确认发布历史快照。',409);
          if (publishing.has(id) || ['uncertain', 'creating'].includes(task.publish.status)) throw new AppError('报告创建进行中或上次结果未知，请先到飞书核实。', 409);
          if (task.kind === 'cases' && ('parentUrl' in publishInput || 'targetMindnoteUrl' in publishInput)) {
            if (task.publish.url) throw new AppError('发布目标已经确定，不能更换目标；请直接重试已有思维笔记的写入或核验。', 409);
            const destination = caseDestination(publishInput, config);
            store.change(id, t => { delete t.options.parentUrl; delete t.options.targetMindnoteUrl; Object.assign(t.options, destination); });
          }
          if (task.publish.status === 'published') return json(200, publicTask(task,true));
          if (task.kind === 'cases' && !task.publish.url) caseDestination(store.get(id).options, config);
          launch(async () => { try { await publish(id); } catch { /* task already holds errors from publishing */ } });
          return json(202, publicTask(store.get(id),true));
        }
        if (action === 'issues' && req.method === 'PATCH') {
          if (!task.report?.issues || task.status !== 'completed') throw new AppError('请等待评审完成再确认问题。', 409);
          const body = await readJson(req);
          if (!['pending', 'accepted', 'dismissed'].includes(body.status)) throw new AppError('问题状态不正确。');
          const issue = task.report.issues.find(i => i.id === body.issueId);
          if (!issue) throw new AppError('问题不存在。', 404);
          return json(200,saveReview(store.get(id), { action: 'feedback', revision: qualityOf(store.get(id)).revision, targetId: body.issueId, status: body.status, actor: operator.name, note: body.status === 'pending' ? '' : '快捷确认' },null,operator));

        }
      }
      if (path === '/api/runs' && req.method === 'GET') return json(200, store.listEntities('execution').map(r => ({ id: r.id, title: r.title, taskId: r.taskId, projectId: r.projectId, versionId: r.versionId, version: r.version, environment: r.environment, build: r.build, owner:r.owner, qualityRevision:r.qualityRevision, revision: r.revision, summary: executionSummary(r), defectInfo:defectInfo(r) })));
      if (path === '/api/runs' && req.method === 'POST') {
        const input = await readJson(req);
        const task = store.get(input.taskId);
        const context = projectContext(store, task);
        if (context.version) {
          if (input.version && input.version !== context.version.name) throw new AppError('执行版本必须与来源用例的工作区版本一致。');
          input.version = context.version.name;
        }
        return json(201, store.saveEntity({...createRun(task,input),operator}));
      }
      const evidence=path.match(/^\/api\/runs\/([a-f0-9-]{36})\/evidence\/([a-zA-Z0-9-]+)$/);
      if(evidence)return await evidenceRoute({req,res,json,store,directory,run:store.entity(evidence[1]),id:evidence[2],operator,unlocked});
      const runMatch = path.match(/^\/api\/runs\/([a-f0-9-]{36})(?:\/(results|import|export|defects))?$/);
      if (runMatch) {
        const [, id, action] = runMatch;
        if (!action && req.method === 'GET') { const r = store.entity(id); return json(200, runDetail(r)); }
        if (action==='defects' && req.method==='POST') {
          const input=await readJson(req), run=store.entity(id);
          assertNotAuthorizing();
          unlocked(id);
          if (run.kind!=='execution') throw new AppError('请选择执行计划。');
          // Two different plans can refer to the same Feishu record.
          if (run.projectId && [...defectLocks.values()].includes(run.projectId)) {
            throw new AppError('同项目的缺陷正在同步或写入，请稍后重试。',409);
          }
          const client=clientFactory();
          defectLocks.set(id,run.projectId);
          try {
            const canWrite=auth.enabled() ? auth.status().canCreateRecords : !!config.feishu.token;
            const canUpdate=auth.enabled()?auth.status().canUpdateRecords:!!config.feishu.token;
            return json(200,await manageDefects({store,api:qaFactory(client),run,input,canWrite,canUpdate,operator}));
          } finally {
            defectLocks.delete(id);
            await client.close();
          }
        }
        if (['results', 'import'].includes(action) && req.method === 'POST') {
          const input = await readJson(req), r = store.entity(id);
          unlocked(id);
          revision(r.revision, input.revision);
          const rows = action === 'import' ? parseImport(input.content, input.format) : input.rows;
          if (action === 'import' && input.commit !== true) return json(200, { revision: r.revision, rows:normalizeResults(r,rows), count: rows.length });
          const updated = store.saveEntity(applyResults(r, { revision: input.revision, rows, operator }));
          return json(200, runDetail(updated));
        }
        if (action === 'export' && req.method === 'GET') {
          const r = store.entity(id), format = url.searchParams.get('format') || 'json';
          if (!['json', 'markdown', 'template'].includes(format)) throw new AppError('导出格式不支持。');
          res.setHeader('Content-Type', format === 'markdown' ? 'text/markdown; charset=utf-8' : 'application/json; charset=utf-8');
          res.setHeader('Content-Disposition', `attachment; filename="execution-${id}.${format === 'markdown' ? 'md' : 'json'}"`);
          return res.end(format === 'markdown' ? executionMarkdown(r) : JSON.stringify(format === 'template' ? { rows: r.cases.map(c => ({ caseId: c.id, status: 'not_run', actual: '', evidence: '', tester: '', bugIds: [] })) } : { ...r, summary: executionSummary(r) }, null, 2));
        }
      }
      if(path==='/api/qa/check-table'&&req.method==='POST'){
        assertNotAuthorizing();
        const body=await readJson(req);
        const url=parseResourceUrl(body?.url,['base','wiki'],config.feishu.allowedHosts);
        if(!url.tableId)throw new AppError('请指定数据表。');
        const client=clientFactory();
        try{
          const api=qaFactory(client);
          const base=await api.base(url.url,url.tableId);
          if(!base.fields.some(f=>f.field_name===body.field&&[1,3].includes(f.type)))throw new AppError('请检查状态字段。');
          const result=await api.request('bitable/v1/apps/'+encodeURIComponent(base.token)+'/tables/'+encodeURIComponent(base.tableId)+'/records/search?page_size=1',{field_names:[body.field]});
          if(!Array.isArray(result.items))throw new AppError('未能验证记录读取权限。',502);
          return json(200,{visible:result.items.length>0});
        }finally{await client.close();}
      }
      if (path === '/api/qa/base-schema' && req.method === 'POST') {
        assertNotAuthorizing();
        const body = await readJson(req), client = clientFactory();
        if (body.tableId && (typeof body.tableId !== 'string' || !/^tbl[A-Za-z0-9]+$/.test(body.tableId))) throw new AppError('数据表 ID 无效。');
        try { const data = await qaFactory(client).base(body.url, body.tableId); return json(200, data); }
        finally { await client.close(); }
      }
      if (path === '/api/connections/check' && req.method === 'POST') {
        assertNotAuthorizing();
        await readJson(req);
        const client = clientFactory();
        try { await client.connect(); client.schema('fetch-doc'); client.schema('create-doc'); return json(200, { ok: true, message: '飞书 MCP 已连接，读取与创建工具均可用。文档权限将在实际读取时验证。' }); }
        finally { await client.close(); }
      }
      if (req.method === 'GET') {
        const assets = { '/agent.js':['agent.js','text/javascript'], '/design.js':['design.js','text/javascript'], '/center.js':['center.js','text/javascript'], '/desk.js':['desk.js','text/javascript'], '/wizard.js':['wizard.js','text/javascript'], '/desk.css':['desk.css','text/css'], '/learning.js':['learning.js','text/javascript'], '/execution.js':['execution.js','text/javascript'], '/flow.js':['flow.js','text/javascript'], '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/workspace.js': ['workspace.js', 'text/javascript'], '/overview.js': ['overview.js','text/javascript'], '/projects.js': ['projects.js', 'text/javascript'], '/styles.css': ['styles.css', 'text/css'], '/favicon.svg': ['favicon.svg', 'image/svg+xml'] };
        if (assets[path]) { const [file, type] = assets[path]; res.setHeader('Content-Type', `${type}; charset=utf-8`); return res.end(await readFile(join(root, 'public', file))); }
      }
      throw new AppError('页面或接口不存在。', 404, 'NOT_FOUND');
    } catch (error) { if (!res.headersSent) json(error instanceof AppError ? error.status : 500, { error: error instanceof AppError ? error.message : '服务发生异常，请重试。', code: error.code || 'INTERNAL_ERROR' }); else res.end(); }
  });
  let timer;
  server.once('listening',()=>{timer=setInterval(()=>{tick().catch(()=>{});agentTick().catch(()=>{});},15000);timer.unref();});
  server.once('close',()=>clearInterval(timer));
  return { server, store, auth, tick, agentTick, async idle() { while (pending.size) await Promise.allSettled([...pending]); } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const app = createApp(); const port = Number(process.env.PORT) || 3210;
  app.server.listen(port, '127.0.0.1', () => console.log(`需求评审工作台已启动：http://127.0.0.1:${port}`));
  app.server.on('error', error => { console.error(error.code === 'EADDRINUSE' ? `端口 ${port} 已被占用，可修改 .env 的 PORT。` : `服务启动失败（${error.code || 'UNKNOWN'}）。请检查本机监听权限。`); process.exitCode = 1; });
}
