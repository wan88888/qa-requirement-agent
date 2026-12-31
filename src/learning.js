// Project-local knowledge. Existing feedback and report snapshots are projections:
// opening this page never rewrites a task or creates a database migration.
import {checkSuite} from './case-checks.js';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { AppError, hash, maskBotLinks } from './review.js';
import { qualityOf, qualitySummary, revision, text, object, targets } from './quality.js';
import { projectContext } from './projects.js';
import { usageSummary } from './usage.js';
import { caseEvidence } from './qa-workflows.js';

const names=['rule','module','term','decision','lesson','risk'];
const accepted=f=>['accepted','modified'].includes(f?.status);
const norm=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/\s+/gu,'');
const clean=s=>maskBotLinks(String(s||'')).trim();
const ratio=(a,b)=>b?a/b:null;
const digest=value=>hash(JSON.stringify(value));
const critical=s=>/^(P0|S0|阻断|致命|严重|紧急)$/i.test(s);
const stamp=()=>new Date().toISOString();
// Keep case, numbers, step boundaries and quoted conditions significant.
export const caseKey=c=>digest([c.module,c.title,c.preconditions,c.steps.map(s=>[s.action,s.expected]),c.assumptions,c.quote]
  .map(part=>typeof part==='string'?part.trim():part));
const sourceKey=(t,target)=>({taskId:t.id,versionId:t.versionId,target});

function readBook(store,projectId) {
  const id='memory:'+projectId;
  const row=store.db.prepare("SELECT body FROM qa_entities WHERE kind='memory' AND id=?").get(id);
  return row?JSON.parse(row.body):{kind:'memory',id,projectId,revision:0,entries:[],imports:{},reuse:false,audit:[]};
}
function history(store,projectId) {
  const query=(table,where)=>store.db.prepare("SELECT body FROM "+table+
    " WHERE "+where+" AND json_extract(body,'$.projectId')=? ORDER BY rowid DESC")
    .all(projectId).map(row=>JSON.parse(row.body));
  const all=query('reviews',"json_extract(body,'$.derivedFrom') IS NULL AND json_extract(body,'$.mode')='live'");
  const versions=store.db.prepare('SELECT id,name FROM project_versions WHERE projectId=? ORDER BY rowid DESC').all(projectId);
  return {all,versions,tasks:all.filter(t=>t.status==='completed'&&t.report),runs:query('qa_entities',"kind='execution'")};
}

function feedbackCandidates(tasks) {
  const items=[];
  for(const t of tasks) {
    if(!t.quality)continue;
    const q=t.quality;
    for(const x of t.design?.questions||[]){
      if(!x.remember||x.status!=='answered'||x.inherited)continue;
      const source=sourceKey(t,x.id);
      items.push({key:digest([source,x.title,x.answer]),category:'decision',title:clean(x.title),module:'',content:clean(x.answer),
        source:{...source,decision:'澄清',actor:x.actor,quote:clean(x.sources[0]?.quote).slice(0,320),time:x.time}});
    }
    const original=new Map(t.generatedReport?targets({report:t.generatedReport}).map(x=>[x.id,x.value]):[]);
    for(const {id,title,value,fields} of targets(t)) {
      const f=q.feedback[id];
      if(!f?.note||f.status==='pending'||f.note==='快捷确认')continue;
      const source=sourceKey(t,id);
      const reason=clean(f.note);
      const decision={accepted:'采纳',modified:'修改后采纳',dismissed:f.falsePositive?'误报':'驳回'}[f.status];
      const detail=f.status==='modified'?fields.filter(k=>JSON.stringify(value[k])!==JSON.stringify(original.get(id)?.[k]))
        .map(k=>k==='steps'?value.steps.map(s=>s.action+' → '+s.expected).join('、'):value[k]).join('。'):'';
      const content=(f.status==='dismissed'?'避免直接采纳原判断。':'')+reason+(detail?'。修订后参考内容为「'+clean(detail).slice(0,360)+'」':'');
      items.push({key:digest([source,f.status,reason,detail,title,decision]),category:'lesson',
        title:clean(title).slice(0,180),module:clean(value.module||'').slice(0,100),content:content.slice(0,1200),
        source:{...source,decision,actor:f.actor,quote:clean(value.quote).slice(0,320),time:f.updatedAt}});
    }
  }
  return items;
}

// Same record in repeated reports counts once. Newest full snapshot wins per table/version.
function defectInsights({tasks,runs},book) {
  const snapshots=new Map(), links=new Set(), records=new Map();
  function add(versionId,url,time,rows,taskId) {
    const key=JSON.stringify([versionId,url]);
    if(!time||!rows||snapshots.get(key)?.time>=time)return;
    snapshots.set(key,{versionId,url,time,rows,taskId});
  }
  for(const t of tasks)if(t.kind==='bugs')add(t.versionId,t.source.url,t.source.fetchedAt,t.source.records,t.id);
  for(const v of Object.values(book.imports))add(v.versionId,v.url,v.time,v.rows);
  for(const r of runs) {
    if(!r.defects?.url)continue;
    for(const b of r.defects.records) {
      if(!Object.values(r.results).some(x=>x.bugIds?.includes(b.id)))continue;
      const key=JSON.stringify([r.defects.url,b.id]);
      links.add(key);
      if(!records.has(key))records.set(key,{...b,module:'未映射',url:r.defects.url,versionId:r.versionId,runId:r.id});
    }
  }
  for(const s of [...snapshots.values()].sort((a,b)=>a.time.localeCompare(b.time))) {
    for(const b of s.rows) records.set(JSON.stringify([s.url,b.id]),{...b,url:s.url,versionId:s.versionId,taskId:s.taskId});
  }
  const groups=new Map();
  for(const [key,b] of records) {
    const module=clean(b.module||'未映射').slice(0,100);
    const g=groups.get(module)||{module,count:0,high:0,unlinked:0,versions:new Set(),titles:new Map(),examples:[]};
    g.versions.add(b.versionId);
    g.count++;if(critical(b.severity))g.high++;
    if(!links.has(key))g.unlinked++;
    const title=clean(b.title).slice(0,180);
    const same=g.titles.get(norm(title))||{title,n:0};
    same.n++;g.titles.set(norm(title),same);
    if(g.examples.length<6)g.examples.push({id:b.id,title,linked:links.has(key),severity:b.severity,versionId:b.versionId,taskId:b.taskId,runId:b.runId});
    groups.set(module,g);
  }
  const risks=[...groups.values()].map(({versions,titles,...g})=>({...g,versions:[...versions],
    repeated:[...titles.values()].filter(t=>t.n>1).sort((a,b)=>b.n-a.n).slice(0,5)}))
    .sort((a,b)=>b.high-a.high||b.count-a.count);
  const candidates=risks.map(g=>{
    const titles=[...new Set([...g.repeated.map(t=>t.title),...g.examples.map(b=>b.title)])].slice(0,4);
    return {key:digest(['risk',g.module,titles.slice().sort()]),category:'risk',module:g.module,
      title:(g.module+' · 历史缺陷回归').slice(0,180),
      content:'回归时检查'+titles.map(t=>'「'+t+'」').join('、')+'。先核实当前版本是否适用，不沿用历史预期。',
      source:{records:g.examples,decision:'缺陷分析',count:g.count,high:g.high,unlinked:g.unlinked}};
  });
  return {risks,candidates};
}

// A substring can survive a changed rule, e.g. “取消「…」”. Check the
// enclosing sentence too. Skip ambiguous matches rather than choosing a section.
export function citationContext(quote,source) {
  const block=caseEvidence(quote,source);
  if(!block||block.kind==='visual')return null;
  const q=quote.trim();
  if(q.includes('\n'))return digest([block.section,q]);
  const index=block.text.indexOf(q);
  if(index!==block.text.lastIndexOf(q)||source.blocks.some(b=>b!==block&&b.kind!=='visual'&&b.text.includes(q)))return null;
  const before=block.text.slice(0,index).split(/[。！？!?]/u).at(-1).trim();
  const after=block.text.slice(index+q.length).split(/[。！？!?]/u)[0].trim();
  return digest([block.section,before,q,after]);
}
function library({tasks,runs}) {
  const failed=new Set();
  for(const r of runs)for(const h of r.history)if(h.after?.status==='failed'||h.after?.bugIds?.length)failed.add(r.taskId+'/'+h.caseId);
  const cases=new Map();
  for(const t of tasks)if(t.kind==='cases') {
    const q=qualityOf(t);
    const checks=checkSuite(t);
    for(const c of t.report.cases){
      if(checks&&(checks.open||checks.blocked.includes(c.id)))continue;
      if(!accepted(q.feedback[c.id])||c.evidence!=='text'||!c.quote?.trim())continue;
      const key=caseKey(c);
      const item=cases.get(key)||{...c,key,context:citationContext(c.quote,t.source),source:sourceKey(t,c.id),count:0,regression:false};
      item.count++;
      if(failed.has(t.id+'/'+c.id))item.regression=true;
      cases.set(key,item);
    }
  }
  return [...cases.values()].sort((a,b)=>Number(b.regression)-Number(a.regression)||a.priority.localeCompare(b.priority));
}

function measurements({all,versions}) {
  return versions.map(version=>{
    const row={...version,reviewed:0,accepted:0,modified:0,dismissed:0,errors:0,issues:0,coverageBase:0,covered:0,
      designs:[],generated:0,duplicates:0,reused:0,calls:0,cost:0,unknown:0,hits:0,models:new Set()};
    for(const t of all) {
      if(t.versionId!==version.id)continue;
      const u=usageSummary(t);
      row.cost+=u.estimatedUsd;row.calls+=u.calls;row.unknown+=u.unknown;
      for(const c of t.usage?.calls||[])if(c.model)row.models.add(c.model);
      if(!t.report||t.status!=='completed')continue;
      row.hits+=t.learning?.knowledge?.length||0;
      if(t.kind==='bugs')continue;
      const q=qualityOf(t);
      for(const item of t.report.issues||t.report.cases||[]) {
        const f=q.feedback[item.id];
        if(!f||f.status==='pending'||item.reusedFrom||item.manual||item.retained)continue;
        row.reviewed++; row[f.status]++;
        if(t.kind==='review'){row.issues++;if(f.falsePositive&&f.status==='dismissed')row.errors++;}
      }
      if(t.kind==='cases'){
        if(t.design){
          const checks=checkSuite(t);
          row.designs.push({taskId:t.id,model:t.design.stages.find(x=>x.name==='test_cases'&&x.state==='completed')?.model,
            accepted:t.report.cases.filter(c=>accepted(q.feedback[c.id])&&!c.manual&&!c.reusedFrom&&!c.retained).length,
            metrics:checks.metrics,missing:checks.unreviewed.length,gaps:checks.gaps.length,conflicts:checks.conflicts.length,
            added:t.report.cases.filter(c=>c.gap).length,calls:u.calls,cost:u.unknown?null:u.estimatedUsd});
        }
        const s=qualitySummary(t);
        if(q.baselineComplete&&s.coverage!==null){row.coverageBase+=s.confirmedRequirements;row.covered+=s.coveredRequirements;}
        row.generated+=t.learning?.generated??t.generatedReport?.cases?.length??t.report.cases.length;
        row.reused+=t.learning?.reused||0;row.duplicates+=t.learning?.duplicates||0;
      }
    }
    return {...row,models:[...row.models],acceptance:ratio(row.accepted+row.modified,row.reviewed),editRate:ratio(row.modified,row.reviewed),
      falsePositiveRate:ratio(row.errors,row.issues),coverage:ratio(row.covered,row.coverageBase),duplicateRate:ratio(row.duplicates,row.generated)};
  });
}

function projectData(store,projectId) {
  const book=readBook(store,projectId), h=history(store,projectId);
  const {risks,candidates}=defectInsights(h,book);
  const proposals=[...feedbackCandidates(h.tasks),...candidates];
  const decided=new Set(book.entries.map(e=>e.key));
  const current=new Set(proposals.map(c=>c.key));
  const entries=book.entries.map(e=>({...e,obsolete:!!e.source?.taskId&&!current.has(e.key)}));
  return {book,h,risks,entries,candidates:proposals.filter(c=>!decided.has(c.key))};
}

export function regressionRisks(store,scope){
  return defectInsights(history(store,scope.projectId),readBook(store,scope.projectId)).risks;
}

export function learningView(store,scope) {
  const {projectId,versionId}=projectContext(store,scope);
  if(!projectId)throw new AppError('请选择项目版本。');
  const {book,h,risks,entries,candidates}=projectData(store,projectId);
  const imported=book.imports[versionId];
  return {projectId,versionId,revision:book.revision,reuse:book.reuse,entries,candidates,risks,
    imported:imported&&{count:imported.rows.length,time:imported.time,url:imported.url},
    cases:library(h),metrics:measurements(h),audit:book.audit.slice(-100).reverse()};
}

function writeBook(store,book,action,operator,entry) {
  const time=stamp();
  book.revision++;
  book.audit.push({action,time,operator,revision:book.revision,id:entry?.id,title:entry?.title,versionId:entry?.versionId});
  const result=store.db.prepare(`INSERT INTO qa_entities (id,kind,body) VALUES (?,'memory',?)
    ON CONFLICT(id) DO UPDATE SET body=excluded.body
    WHERE qa_entities.kind='memory' AND json_extract(qa_entities.body,'$.revision')=?`)
    .run(book.id,JSON.stringify(book),book.revision-1);
  if(!result.changes)throw new AppError('项目记忆已更新，请刷新后重试。',409,'REVISION_CONFLICT');
}
export function changeLearning(store,scope,body,operator) {
  const {projectId}=projectContext(store,scope);
  if(!projectId)throw new AppError('请选择项目版本。');
  object(body);
  const {book,candidates,entries}=projectData(store,projectId);
  revision(book.revision,body.revision);
  const {action}=body;
  if(action==='reuse'){
    if(typeof body.enabled!=='boolean')throw new AppError('请选择是否启用回归复用。');
    book.reuse=body.enabled;
    writeBook(store,book,action,operator);
    return;
  }
  const existing=book.entries.find(e=>e.id===body.id);
  const proposal=candidates.find(c=>c.key===body.key);
  if(['approve','ignore'].includes(action)&&!proposal)throw new AppError('候选已变化，请刷新后核对。',409);
  if(['edit','archive','restore','revive'].includes(action)&&!existing)throw new AppError('本项目没有这条知识。',404);
  let entry;
  if(['ignore','approve','add'].includes(action)){
    entry={id:randomUUID(),key:action==='add'?randomUUID():proposal.key,source:action==='add'?null:proposal.source,history:[]};
    book.entries.unshift(entry);
  }else if(['edit','archive','restore','revive'].includes(action)){
    entry=existing;
    if((action==='restore'?entry.status!=='archived':action==='revive'?entry.status!=='ignored':entry.status!=='active'))throw new AppError('知识状态已更改。',409);
    entry.history.push({...entry,history:undefined,source:undefined});
  }else throw new AppError('未知知识操作。');
  if(action==='ignore')Object.assign(entry,{...proposal,status:'ignored',versionId:null});
  else if(action==='archive')entry.status='archived';
  else {
    if(entries.find(e=>e.id===entry.id)?.obsolete)throw new AppError('审核依据已变化，请重新确认最新候选。',409);
    const value=action==='restore'?entry:body;
    if(value.versionId!=null&&typeof value.versionId!=='string')throw new AppError('版本范围无效。');
    if(!names.includes(value.category))throw new AppError('知识分类无效。');
    if(value.versionId)projectContext(store,{projectId,versionId:value.versionId});
    const title=clean(text(value.title,'标题',180)),content=clean(text(value.content,'内容',1200));
    if(entries.some(e=>e.id!==entry.id&&e.status==='active'&&!e.obsolete&&(!value.versionId||!e.versionId||e.versionId===value.versionId)&&norm(e.title)===norm(title)))throw new AppError('同一范围已有同名知识，请编辑原条目或修改标题。',409);
    Object.assign(entry,{title,content,module:clean(text(value.module??'','模块',100,false)),category:value.category,versionId:value.versionId||null,status:'active'});
  }
  entry.operator=operator;entry.time=stamp();
  writeBook(store,book,action,operator,entry);
}

export async function importBugs(store,scope,body,operator,api) {
  const ctx=projectContext(store,scope), d=ctx.defaults;
  revision(ctx.project.revision,body.projectRevision);
  revision(readBook(store,ctx.projectId).revision,body.revision);
  const tableId=d.bugUrl&&new URL(d.bugUrl).searchParams.get('table');
  if(!tableId||!d.fields.title||!d.fields.status||!d.fields.severity||!d.versionField)throw new AppError('请先在版本报告页保存 BugList 及字段映射。');
  const mapping={version:d.versionField,title:d.fields.title,status:d.fields.status,severity:d.fields.severity,module:d.fields.module||''};
  const source=await api.bugs({url:d.bugUrl,tableId,version:ctx.version.name,mapping});
  revision(projectContext(store,scope).project.revision,body.projectRevision);
  const book=readBook(store,ctx.projectId);
  revision(book.revision,body.revision);
  const rows=source.records.map(({id,title,severity,module})=>({id,title:clean(title).slice(0,180),severity:clean(severity).slice(0,100),module:clean(module).slice(0,100)}));
  book.imports[ctx.versionId]={versionId:ctx.versionId,url:d.bugUrl,rows,time:source.fetchedAt};
  writeBook(store,book,'import',operator,{title:ctx.version.name+' · '+rows.length+' 条缺陷',versionId:ctx.versionId});
}

// SQLite's default tokenizer treats a long Chinese phrase as one word.
// Add Han bigrams; keep the full-text index ephemeral and scoped to this project.
function tokens(value) {
  const out=new Set();
  for(const [word] of value.normalize('NFKC').toLowerCase().matchAll(/[\p{Script=Han}]+|[a-z0-9_]{2,}/gu)){
    if(/^[a-z0-9_]/.test(word))out.add(word.slice(0,60));
    else for(let i=1;i<word.length;i++)out.add(word.slice(i-1,i+1));
  }
  return out;
}
function retrieve(entries,query) {
  if(!entries.length)return [];
  const words=tokens(query), plain=norm(query);
  const db=new DatabaseSync(':memory:');
  try{
    db.exec('CREATE VIRTUAL TABLE knowledge USING fts5(terms)');
    const add=db.prepare('INSERT INTO knowledge(rowid,terms) VALUES (?,?)');
    const matched=new Set();
    const ranked=entries.map((entry,i)=>{
      const terms=tokens([entry.title,entry.module,entry.content].join(' '));
      const overlap=[...terms].filter(t=>words.has(t));
      for(const word of overlap)matched.add(word);
      add.run(i+1,[...terms].join(' '));
      const direct=entry.module&&plain.includes(norm(entry.module));
      const general=!entry.module&&['rule','decision'].includes(entry.category);
      const score=(direct?10:0)+(plain.includes(norm(entry.title))?12:0)+Math.min(6,overlap.length)+(general?1:0);
      return {entry,score};
    });
    const terms=[...matched].slice(0,96).map(s=>'"'+s+'"').join(' OR ');
    if(terms)for(const r of db.prepare('SELECT rowid,bm25(knowledge) score FROM knowledge WHERE knowledge MATCH ?').all(terms))
      ranked[r.rowid-1].score+=Math.min(2,-r.score);
    return ranked.filter(r=>r.score>0).sort((a,b)=>b.score-a.score||b.entry.time.localeCompare(a.entry.time)).slice(0,8)
      .map(({entry:{id,title,category,module,content,time,versionId}})=>({id,title,category,module,content,time,versionId}));
  }finally{db.close();}
}
export function prepareLearning(store,input,source) {
  if(!input.projectId||input.mode!=='live'||input.statsOnly)return null;
  const book=readBook(store,input.projectId);
  const incremental=input.kind==='cases'&&(input.incremental??book.reuse);
  const active=book.entries.filter(e=>e.status==='active'&&(!e.versionId||e.versionId===input.versionId));
  const checkFeedback=active.some(e=>e.source?.taskId);
  const h=incremental||checkFeedback?history(store,input.projectId):null;
  const latest=checkFeedback?new Set(feedbackCandidates(h.tasks).map(c=>c.key)):null;
  const eligible=active.filter(e=>!e.source?.taskId||latest.has(e.key));
  const query=[source.title,...(source.records?source.records.slice(0,500).map(b=>b.module+' '+b.title):source.blocks.map(b=>b.text))].join('\n');
  const knowledge=retrieve(eligible,query);
  const reusable=[];
  if(incremental){
    const context=norm(query);
    const terms=tokens(query);
    for(const c of library(h)){
      if(!c.context||norm(c.quote).length<4||citationContext(c.quote,source)!==c.context)continue;
      if(!context.includes(norm(c.module))&&![...tokens(c.title)].some(t=>terms.has(t)))continue;
      // Never carry over a link, a test result, approval or the previous location.
      const {module,title,category,priority,preconditions,steps,quote,assumptions}=c;
      reusable.push({module,title,category,priority,preconditions,steps,quote,assumptions,source:c.source,regression:c.regression});
      if(reusable.length===40)break;
    }
  }
  const memory={knowledge:knowledge.map(({title,category,module,content})=>({title,category,module,content})),
    existingCases:reusable.map(({module,title,priority,steps})=>({module,title,priority,expected:steps.map(s=>s.expected).join('、').slice(0,180)}))};
  return {snapshot:{revision:book.revision,knowledge,incremental:!!incremental},memory,reusable};
}
export function combineCases(raw,source,learning,normalize) {
  const {snapshot,reusable}=learning;
  const refs=reusable.map(({source:ref,regression,...c})=>c);
  const history=refs.length?normalize({summary:'',limitations:[],cases:refs},source).cases:[];
  const report=normalize(raw,source,history.length>0);
  const seen=new Map(), unique=[];
  let duplicates=0;
  const add=c=>{
    const key=caseKey(c)+(c.blockId||'');
    if(seen.has(key)){duplicates++;return;}
    seen.set(key,c);unique.push(c);
  };
  history.forEach((c,i)=>add({...c,reusedFrom:reusable[i].source,regression:reusable[i].regression,needsConfirmation:true}));
  const generated=report.cases.length;
  report.cases.forEach(add);
  if(unique.length>80)throw new AppError('复用和新增用例合计超过 80 条，请缩小需求范围或选择完整生成。');
  report.cases=unique.map((c,i)=>({...c,id:'TC'+String(i+1).padStart(3,'0')}));
  Object.assign(snapshot,{generated,duplicates,reused:history.length,added:unique.length-history.length});
  if(history.length)report.limitations.push('复用用例已重新定位原句，预期与适用性需重新审核。');
  return report;
}

export function learningSettings(store,scope,withPending=false) {
  if(withPending){
    const {book,entries,candidates}=projectData(store,scope.projectId);
    const active=entries.filter(e=>!e.obsolete&&e.status==='active'&&(!e.versionId||e.versionId===scope.versionId));
    return {reuse:book.reuse,pending:candidates.length,active:active.length};
  }
  const book=readBook(store,scope.projectId);
  const entries=book.entries.filter(e=>e.status==='active'&&(!e.versionId||e.versionId===scope.versionId));
  const latest=entries.some(e=>e.source?.taskId)?new Set(feedbackCandidates(history(store,scope.projectId).tasks).map(c=>c.key)):null;
  return {reuse:book.reuse,active:entries.filter(e=>!e.source?.taskId||latest.has(e.key)).length};
}
