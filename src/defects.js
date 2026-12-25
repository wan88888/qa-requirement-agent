import { randomUUID } from 'node:crypto';
import { AppError, hash, maskBotLinks } from './review.js';
import { projectContext } from './projects.js';
import { applyResults, executionSummary, object, revision, text } from './quality.js';
import { bugStats } from './qa-workflows.js';

const linkedIds = run => new Set(Object.values(run.results).flatMap(r => r.bugIds || []));
const validId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(id);
const brief = ({id, title, status, severity}) => ({id, title:title.slice(0,300), status, severity});
const required = ['version','title','status','severity'];
const labels = {version:'版本', title:'标题', status:'状态', severity:'严重程度', module:'模块', description:'描述'};

export function defectInfo(run) {
  const ids = linkedIds(run);
  const records = (run.defects?.records || []).filter(r => ids.has(r.id));
  const known = new Map(records.map(b => [b.id,b]));
  const pendingReview = Object.entries(run.results).filter(([,row])=>
    row.retestIds?.some(id=>known.get(id)?.ready && !known.get(id).closed)
  ).map(([caseId])=>caseId);
  const retest = [], unmatched = [...ids].filter(id => !known.has(id));
  for (const [caseId,result] of Object.entries(run.results)) {
    if (['failed','blocked'].includes(result.status) && result.bugIds?.some(id => known.get(id)?.ready)) retest.push(caseId);
  }
  return { linked:ids.size, retest, pendingReview, uncertain:!!(run.defectWrite||run.statusPending), unmatched, open:records.filter(b=>!b.closed).length,
    syncError:run.syncError, fingerprint:run.defects?.fingerprint, fetchedAt:run.defects?.fetchedAt, stats:run.defects?.stats, projectRevision:run.defects?.projectRevision };
}

export function runDetail(run) {
  return {...run, summary:executionSummary(run), defectInfo:defectInfo(run)};
}

function settings(store, run, input) {
  const {project,version,defaults:d} = projectContext(store,run);
  if (!project || version.name !== run.version) throw new AppError('仅支持已归属项目版本的计划。');
  revision(project.revision,input.projectRevision);
  const mapping = {...d.fields,version:d.versionField};
  const tableId = d.bugUrl && new URL(d.bugUrl).searchParams.get('table');
  if (!tableId || !d.closedStatuses.length || required.some(k=>!mapping[k])) {
    throw new AppError('请先在版本报告中保存 BugList、字段映射和关闭状态。');
  }
  return {url:d.bugUrl,tableId,mapping,version:run.version,closed:d.closedStatuses,
    ready:[...new Set([...d.retestStatuses,...d.closedStatuses])], projectRevision:project.revision};
}

function schema(base, mapping) {
  return Object.fromEntries(Object.entries(mapping).filter(([,name])=>name).map(([key,name])=>{
    const f = base.fields.find(item=>item.field_name===name);
    if (!f) throw new AppError('字段映射已失效，请在版本报告中更新并保存。');
    return [key,{name,type:f.type, options:(f.property?.options || []).map(o=>o.name)}];
  }));
}

function newRecord(input, cfg, fields) {
  if (input.confirm !== true || input.url !== cfg.url || input.version !== cfg.version) {
    throw new AppError('请核对目标 BugList、版本并确认写入。');
  }
  const values = {version:cfg.version};
  for (const key of ['title','status','severity','module','description']) {
    if (fields[key]) values[key]=text(input[key] ?? '',labels[key],key==='description'?10000:300,required.includes(key));
  }
  if (cfg.ready.includes(values.status)) throw new AppError('新缺陷不能直接进入待复测或关闭状态。');
  const entries = [];
  for (const [key,value] of Object.entries(values)) {
    if (!value) continue;
    if (maskBotLinks(value)!==value) throw new AppError('请先移除飞书机器人地址。');
    const {name,type,options} = fields[key];
    if (type!==1 && type!==3 && !(type===4 && key==='version')) throw new AppError('当前字段类型不支持写入，请调整映射。');
    if (type!==1 && !options.includes(value)) throw new AppError('请使用表内已有的'+labels[key]+'选项。');
    if (entries.some(([k])=>k===name)) throw new AppError('多个字段映射到同一列，请先调整。');
    entries.push([name,type===4?[value]:value]);
  }
  return Object.fromEntries(entries);
}

function classify(record,cfg) {
  return {...brief(record),closed:cfg.closed.includes(record.status),ready:cfg.ready.includes(record.status)};
}

function sync(run, cfg, source) {
  const ids = linkedIds(run);
  const records = source.records.filter(r=>ids.has(r.id)).map(b=>classify(b,cfg)).sort((a,b)=>a.id.localeCompare(b.id));
  delete run.syncError;
  const previous = run.defects?.records || [];
  if(run.statusPending) {
    const pending=run.statusPending;
    (run.statusWrites??=[]).push({...pending,observed:records.find(r=>r.id===pending.id)?.status||null});
    delete run.statusPending;
    run.revision++;
  }
  if (JSON.stringify(previous)!==JSON.stringify(records)||(previous.length && run.defects.url!==cfg.url)) {
    // A new repair cycle must be tested again before it can be written back.
    for(const result of Object.values(run.results)) {
      if(!result.retestIds)continue;
      result.retestIds=result.retestIds.filter(id=>{
        const old=previous.find(r=>r.id===id),fresh=records.find(r=>r.id===id);
        return fresh?.ready && old?.status===fresh.status && old.title===fresh.title && run.defects?.url===cfg.url;
      });
    }
    const prior = new Map(previous.map(b=>[b.id,b.status]));
    const after = new Map(records.map(b=>[b.id,b.status]));
    for (const id of ids) if (prior.get(id)!==after.get(id)) {
      (run.defectHistory ??= []).push({time:source.fetchedAt,id,from:prior.get(id),to:after.get(id)});
    }
    run.revision++;
    run.updatedAt=source.fetchedAt;
  }
  run.defects = {url:cfg.url,fingerprint:source.fingerprint,projectRevision:cfg.projectRevision,records,fetchedAt:source.fetchedAt,
    stats:source.records.length ? bugStats(source,cfg.closed) : null};
}

function link(run, input, id, action) {
  const current=run.results[input.caseId];
  if (current.bugIds.includes(id)) throw new AppError('此缺陷已关联。');
  applyResults(run,{revision:run.revision,rows:[{...current,bugIds:[...current.bugIds,id]}]});
  const h=run.history.at(-1);
  h.action=action;
  if(current.retestIds)run.results[input.caseId].retestIds=current.retestIds;
  else delete run.results[input.caseId].retestIds;
  h.operator=input.operator;
}

// Keep the write receipt across restarts. A timeout is not proof that Feishu rejected the write.
async function create(api, store, run, cfg, base, fields, input) {
  const payload = newRecord(input,cfg,fields);
  const fingerprint=hash(JSON.stringify([cfg.url,base.token,input.caseId,payload]));
  if (run.defectWrite) throw new AppError('上次写入结果未知，请先同步，在飞书核对后处理。',409);
  if (run.createdDefects?.some(item=>item.fingerprint===fingerprint)) throw new AppError('已创建过相同缺陷，请搜索并关联。',409);
  const token=randomUUID();
  run.defectWrite={caseId:input.caseId,token,fingerprint,title:input.title,url:cfg.url,time:new Date().toISOString()};
  store.saveEntity(run);
  let id;
  try {
    const result=await api.request('bitable/v1/apps/'+encodeURIComponent(base.token)+'/tables/'+encodeURIComponent(base.tableId)+'/records?client_token='+token,{fields:payload});
    id=result.record?.record_id;
    if (!validId(id)) throw new Error('Missing ID');
  } catch (error) {
    if (error.confirmedNotCreated) {
      delete run.defectWrite;
      store.saveEntity(run);
      throw error;
    }
    throw new AppError('无法确认写入结果，已暂停创建。请刷新后同步缺陷并核对飞书记录。',502,'DEFECT_UNCERTAIN');
  }
  (run.createdDefects ??= []).push({...run.defectWrite,id});
  delete run.defectWrite;
  link(run,input,id,'create');
  // A create response identifies the new row, but is not a full table snapshot.
  if (run.defects?.url!==cfg.url) run.defects={records:[],url:cfg.url};
  run.defects.records.push(classify({id,title:input.title.trim(),status:input.status.trim(),severity:input.severity.trim()},cfg));
  delete run.defects.stats;
  delete run.defects.fetchedAt;
  store.saveEntity(run);
  // A read failure after a successful write must never invite a second create.
  try {
    const source=await api.bugs(cfg,{base,allowEmpty:true});
    if (source.records.some(b=>b.id===id)) {
      sync(run,cfg,source);
      store.saveEntity(run);
      return {run:runDetail(run),id,verified:true};
    }
  } catch { /* The acknowledged ID is already saved. Manual sync remains available. */ }
  return {run:runDetail(store.entity(run.id)),id,verified:false};
}

export async function manageDefects({store,api,run,input,canWrite,canUpdate,operator}) {
  object(input);
  input={...input,operator};
  revision(run.revision,input.revision);
  const cfg=settings(store,run,input);
  const action=input.action;
  if (action==='resolve') {
    if (!run.defectWrite || run.defectWrite.token!==input.token || input.checkedAbsent!==true) throw new AppError('请先核对飞书中未创建记录。');
    (run.defectHistory ??= []).push({time:new Date().toISOString(),action:'confirmed-absent',caseId:run.defectWrite.caseId});
    delete run.defectWrite;
    run.revision++;
    return {run:runDetail(store.saveEntity(run))};
  }
  if(action==='update'&&!canUpdate)throw new AppError('请在连接设置中补充更新记录权限。',403);
  if (!['sync','link','create','schema','update'].includes(action)) throw new AppError('不支持的缺陷操作。');
  if (action==='create' || action==='link') {
    if (!run.cases.some(c=>c.id===input.caseId) || !run.results[input.caseId]) throw new AppError('请先保存此用例的执行结果。');
    const row=run.results[input.caseId];
    if (row.bugIds.length>=30) throw new AppError('每条用例最多关联 30 个缺陷。');
    if (action==='create') {
      if (!canWrite) throw new AppError('请在连接设置中开通新增记录权限。',403);
      if (row.status!=='failed') throw new AppError('仅允许从失败用例创建缺陷。');
    }
  }
  const base=await api.base(cfg.url,cfg.tableId);
  if (base.tableId!==cfg.tableId) throw new AppError('数据表已更改，请重新核对项目设置。',409);
  const fields=schema(base,cfg.mapping);
  if (action==='schema') return {title:base.title,fields,ready:cfg.ready,url:cfg.url,version:cfg.version};
  if (action==='create') return create(api,store,run,cfg,base,fields,input);
  const source=await api.bugs(cfg,{base,allowEmpty:true});
  if(action==='update')return updateStatus({api,store,run,input,cfg,base,fields,source,operator});
  if (action==='link') {
    if (!validId(input.id) || !source.records.some(b=>b.id===input.id)) throw new AppError('该缺陷不在当前版本可见记录中。');
    link(run,input,input.id,'link');
    if (run.defectWrite?.caseId===input.caseId && run.defectWrite.url===cfg.url && input.token===run.defectWrite.token) {
      (run.createdDefects ??= []).push({...run.defectWrite,id:input.id});
      delete run.defectWrite;
    }
  }
  sync(run,cfg,source);
  store.saveEntity(run);
  return {run:runDetail(run),records:source.records.map(brief),title:base.title};
}

// One status field per write. Re-read the exact table and version before
// writing and require a recorded retest against the same linked defect.
async function updateStatus({api,store,run,input,cfg,base,fields,source,operator}) {
  const {caseId,id,from,to}=input;
  const row=run.results[caseId];
  const local=run.defects?.records.find(r=>r.id===id);
  const remote=source.records.find(r=>r.id===id);
  const d=projectContext(store,run).defaults;
  const expected=row?.status==='passed'?d.closeStatus||cfg.closed[0]:row?.status==='failed'?d.reopenStatus:'';
  if(!validId(id)||!row?.bugIds?.includes(id)||!row.retestIds?.includes(id)||!local?.ready||
    input.confirm!==true||input.url!==cfg.url||input.version!==cfg.version||run.defects?.url!==cfg.url||
    run.defects?.projectRevision!==cfg.projectRevision||!expected||expected!==to||from===to||!cfg.ready.includes(from)) throw new AppError('请先保存复测结果并核对目标表、版本、缺陷和状态。');
  if(!remote || remote.status!==from || local.status!==from || remote.title.slice(0,300)!==local.title)
    throw new AppError('飞书记录已变更或不在当前版本，请重新同步。',409);
  const f=fields.status;
  if(![1,3].includes(f.type)||f.type===3&&!f.options.includes(to)||Object.values(cfg.mapping).filter(n=>n===f.name).length!==1)
    throw new AppError('状态字段或目标选项无效，请检查映射。');
  if(run.statusPending)throw new AppError('请先同步核对上一次写入。',409);
  const pending={time:new Date().toISOString(),caseId,id,from,to,operator,action:'update-status'};
  run.statusPending=pending;
  store.saveEntity(run);
  try {
    const response=await api.request('bitable/v1/apps/'+encodeURIComponent(base.token)+'/tables/'+encodeURIComponent(base.tableId)+'/records/'+encodeURIComponent(id),{fields:{[f.name]:to}},'PUT');
    if(response.record?.record_id!==id)throw Error('Receipt missing');
    const fresh=await api.bugs(cfg,{base,allowEmpty:true});
    if(!fresh.records.some(b=>b.id===id&&b.status===to))throw Error('Readback mismatch');
    sync(run,cfg,fresh);
    store.saveEntity(run);
    return {run:runDetail(run),verified:true};
  } catch(error) {
    if(error.confirmedNotCreated){ delete run.statusPending;store.saveEntity(run);throw error; }
    throw new AppError('状态写入尚未核实，请先同步核对飞书记录。',502,'STATUS_UNCERTAIN');
  }
}

export function createSyncService({store,locks,clientFactory,qaFactory,available}) {
  let running=false;
  const attempts=new Map();
  async function tick(now=Date.now()) {
    if(running||!available())return;
    running=true;
    try {
      const groups=Map.groupBy(store.listEntities('execution').filter(r=>r.versionId),r=>r.versionId);
      for(const [versionId,group] of groups) {
        if(!available())break;
        // A previous version's network call may have yielded to a user edit.
        const runs=group.map(r=>store.entity(r.id));
        const {project,defaults:d}=projectContext(store,runs[0]);
        if(!d.autoSync||!d.bugUrl||!runs.some(r=>r.statusPending||r.defectWrite||defectInfo(r).open||defectInfo(r).unmatched.length||r.cases.some(c=>!['passed','skipped'].includes(r.results[c.id]?.status))))continue;
        if(runs.some(r=>locks.has(r.id))||(attempts.has(versionId)&&now-attempts.get(versionId)<d.syncMinutes*60000)) continue;
        attempts.set(versionId,now);
        runs.forEach(r=>locks.set(r.id,project.id));
        let client;
        try {
          const cfg=settings(store,runs[0],{projectRevision:project.revision});
          client=clientFactory();
          const source=await qaFactory(client).bugs(cfg,{allowEmpty:true});
          for(const r of runs) {
            sync(r,cfg,source);
            store.saveEntity(r);
          }
        } catch(error) {
          for(const r of runs) {
            const current=store.entity(r.id);
            current.syncError=error instanceof AppError?error.message:'自动同步失败，请检查飞书连接。';
            store.saveEntity(current);
          }
        } finally {
          runs.forEach(r=>locks.delete(r.id));
          await client?.close();
        }
      }
    } finally {running=false;}
  }
  return tick;
}
