import {FeishuAuth} from './feishu-auth.js';
import {identityKey} from './workspace-login.js';
import {projectContext} from './projects.js';
import {applyResults,text} from './quality.js';
import {ensure} from './agent.js';
import {randomBytes} from 'node:crypto';

const same=(a,b)=>a.projectId===b.projectId&&a.versionId===b.versionId;
const now=()=>new Date().toISOString();
const roles=['lead','tester','observer'];
export function createTeam({store,login,env,authNow,authFetch,unlocked,saveReview}){
  const sessions=new Map(),pending=new Map();
  const enabled=env.TEAM_MODE==='true';
  const members=()=>store.listEntities('member').filter(x=>!x.disabled);
  const member=(scope,id)=>members().find(x=>x.projectId===scope.projectId&&x.key===id);
  const role=(s,o)=>o.member?member(s,o.id)?.role:'admin';
  function start(origin){
    ensure(enabled&&login.owner&&members().length,'请先由管理员添加项目成员。',403);
    for(const [key,x] of pending)if(!x.isAuthorizing())pending.delete(key);
    ensure(pending.size<50,'登录队列已满。',429);
    // Isolate PKCE challenges. Member tokens are only used to verify identity.
    const attempt=new FeishuAuth({
      config:{...login.config,scopes:['contact:user.base:readonly']},now:authNow,fetchImpl:authFetch,identityOnly:true
    });
    const request=attempt.start(origin);
    pending.set(attempt.pending.state,attempt);
    return request;
  }
  async function complete(params,cookie,origin){
    const state=params.get('state'),attempt=pending.get(state);
    if(!attempt.isAuthorizing()){pending.delete(state);ensure(false,'成员登录已过期。');}
    const identify=token=>login.identify(token,{member:true});
    try{return await attempt.complete(params,cookie,origin,{identify,issue(profile){
      ensure(members().some(x=>x.key===profile.key),'未分配项目。',403);
      const ticket=randomBytes(32).toString('base64url');
      sessions.set(ticket,{id:profile.key,name:profile.name,member:true,until:authNow()+8*3600000});
      return {ticket};
    }});}finally{if(!attempt.pending)pending.delete(state);}
  }
  function session(ticket){
    const o=sessions.get(ticket);
    if(o&&o.until>authNow()&&members().some(x=>x.key===o.id))return {id:o.id,name:o.name,member:true};
    sessions.delete(ticket);
  }
  const entries=scope=>store.listEntities('team-event').filter(x=>same(scope,x));
  function view(scope,o){
    const access=role(scope,o);
    ensure(access,'没有此项目权限。',403);
    const events=entries(scope);
    const team=members().filter(x=>x.projectId===scope.projectId).map(({name,key,role})=>({name,key,role}));
    const latest=new Map();
    for(const event of events.filter(x=>x.op==='assign')){
      const key=[event.target,event.caseId].join('/');
      if(!latest.has(key))latest.set(key,event);
    }
    const work=[];
    for(const event of latest.values()){
      if(!['admin','lead'].includes(access)&&event.assignee!==o.id)continue;
      const execution=event.run;
      const t=execution?store.entity(event.target):store.get(event.target);
      const c=(execution?t.cases:t.report?.cases)?.find(x=>x.id===event.caseId);
      if(!c)continue;
      const status=execution?t.results[c.id]?.status:t.quality?.feedback[c.id]?.status;
      work.push({...event,c,title:t.title,status:status||(execution?'not_run':'pending'),revision:execution?t.revision:t.quality?.revision||0});
    }
    return {access,enabled,team,work,events:events.filter(x=>['admin','lead'].includes(access)||work.some(w=>w.target===x.target&&w.caseId===x.caseId)).slice(0,50),
      canNotify:!!env.TEAM_FEISHU_WEBHOOK&&access==='admin'};
  }
  async function act(scope,b,o,tenant){
    const access=role(scope,o),op=b.op;
    ensure(access,'没有项目权限。',403);
    ensure(['member','remove','assign','comment','result','review','notify'].includes(op),'未知操作。',400);
    const event={id:crypto.randomUUID(),kind:'team-event',...scope,operator:o,op,time:now()};
    const admin=access==='admin',lead=admin||access==='lead';
    if(op==='member'||op==='remove'){
      ensure(admin&&enabled,'请由工作台管理员开启团队模式。',403);
      if(op==='member'){
        ensure(/^ou_[A-Za-z0-9_-]{1,100}$/.test(b.openId)&&roles.includes(b.role)&&tenant,'请核对成员身份和角色。',400);
        const key=identityKey(login.config.appId,tenant,b.openId);
        ensure(key!==login.owner,'管理员已经拥有此项目权限。');
        const name=text(b.name,'成员名',80);
        store.saveEntity({id:'member:'+scope.projectId+':'+key,kind:'member',projectId:scope.projectId,key,name,role:b.role});
        Object.assign(event,{assignee:key,note:name+' · '+b.role});
      }else{
        const item=member(scope,b.assignee);
        ensure(item,'没有该成员。');
        store.saveEntity({...item,disabled:true});
        for(const [k,x] of sessions)if(x.id===item.key)sessions.delete(k);
        event.note=item.name;
      }
    }else{
      const run=b.run===true;
      const t=run?store.entity(b.target):store.get(b.target);
      ensure(same(t,scope)&&!t.derivedFrom,'目标不属于当前项目版本。',403);
      const c=(run?t.cases:t.report?.cases)?.find(x=>x.id===b.caseId);
      ensure(c,'用例不存在。');
      Object.assign(event,{run,target:t.id,caseId:c.id});
      const assignment=entries(scope).find(x=>x.op==='assign'&&x.target===t.id&&x.caseId===c.id);
      const mine=assignment?.assignee===o.id;
      ensure(lead||mine,'仅限负责当前用例的成员。',403);
      if(op==='assign'){
        ensure(lead&&member(scope,b.assignee),'请选择项目成员。',403);
        event.assignee=b.assignee;
        event.note=c.title;
      }else if(op==='comment'){
        event.note=text(b.note,'评论',800);
      }else if(op==='result'){
        ensure(run&&access!=='observer','无执行权限。',403);
        unlocked(t.id);
        const row={caseId:c.id,tester:o.name,status:b.status,actual:text(b.note,'实测结果',1000)};
        store.saveEntity(applyResults(t,{operator:o,revision:b.revision,rows:[row]}));
        event.note=row.status+' · '+row.actual;
      }else if(op==='review'){
        ensure(!run&&lead,'需要负责人权限。',403);
        ensure(!t.options?.autoPublish,'含自动发布或衔接的任务请由管理员审核。',403);
        ensure(['accepted','dismissed'].includes(b.status),'审核决定无效。');
        saveReview(t,{action:'feedback',revision:b.revision,actor:o.name,targetId:c.id,status:b.status,note:text(b.note,'审核意见',800)},null,o);
        event.note=b.status+' · '+b.note;
      }else if(op==='notify'){
        ensure(admin&&assignment&&b.confirm===true&&/^https:\/\/open\.feishu\.cn\/open-apis\/bot\/v2\/hook\/[a-z0-9-]+$/i.test(env.TEAM_FEISHU_WEBHOOK||''),'请先配置群机器人并确认发送。',403);
        const recipient=member(scope,assignment.assignee);
        ensure(recipient&&assignment.id===b.assignment,'分派已更新。');
        const message='QA 待办 · '+recipient.name+' · '+(run?'执行':'审核')+' '+c.id+' · '+c.title;
        ensure(b.preview===message,'提醒内容已变化，请重新预览。');
        const res=await authFetch(env.TEAM_FEISHU_WEBHOOK,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({msg_type:'text',content:{text:message}}),redirect:'error',signal:AbortSignal.timeout(10000)});
        ensure(res.ok&&(await res.json()).code===0,'提醒发送未确认，请核对群消息。');
        event.note=message;
      }else ensure(false,'未知协作操作。',400);
    }
    store.saveEntity(event);
    return {ok:true};
  }
  function inbox(o){
    return store.db.prepare('SELECT id,projectId,name FROM project_versions').all().filter(v=>member(v,o.id)).map(v=>{
      const scope={projectId:v.projectId,versionId:v.id};
      return {...scope,name:projectContext(store,scope).project.name+' · '+v.name,...view(scope,o)};
    });
  }
  return {enabled,session,start,complete,view,act,inbox,isMemberLogin:state=>pending.has(state),logout:key=>sessions.delete(key)};
}
