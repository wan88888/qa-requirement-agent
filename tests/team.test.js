import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createApp} from '../src/server.js';
import {configuration} from '../src/integrations.js';
import {CALLBACK_PATH} from '../src/feishu-auth.js';
import {LOGIN_COOKIE} from '../src/workspace-login.js';
import {sandbox,journey} from './fixtures/agent.mjs';

test('团队模式 · 飞书成员会话隔离，测试员只能执行已分派用例，协作者只可评论，离组撤销访问',async t=>{
  const directory=mkdtempSync(join(tmpdir(),'qa17-team-'));
  const config=configuration({FEISHU_APP_ID:'test',FEISHU_APP_SECRET:'fake'});
  let who='owner',messages=0;
  const app=createApp({directory,config,env:{TEAM_MODE:'true',TEAM_FEISHU_WEBHOOK:'https://open.feishu.cn/open-apis/bot/v2/hook/sim'},
    authFetch:async (url,opts)=>{
      if(url.includes('/hook/')){
        messages++;assert.match(JSON.parse(opts.body).content.text,/TC001/);
        return Response.json({code:0});
      }
      if(url.endsWith('/user_info'))return Response.json({code:0,data:{open_id:'ou_'+who,tenant_key:'tenant',name:who}});
      return Response.json({code:0,access_token:'fake-'+who,expires_in:7200,scope:config.feishu.oauth.scopes.join(' ')});
    }});
  app.server.listen(0,'127.0.0.1');await once(app.server,'listening');
  const origin='http://127.0.0.1:'+app.server.address().port;
  app.auth.config.redirectUri=origin+CALLBACK_PATH;
  t.after(async()=>{await app.idle();await new Promise(r=>app.server.close(r));app.store.close();rmSync(directory,{recursive:true,force:true});});
  const call=(path,cookie='',body)=>fetch(origin+'/api'+path,{method:body?'POST':'GET',headers:{Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify(body)});
  async function login(name){
    who=name;
    const start=await call('/auth/feishu/start','',{member:name!=='owner'});
    const state=new URL((await start.json()).authorizationUrl).searchParams.get('state');
    const result=await fetch(app.auth.config.redirectUri+'?code=mock&state='+state,{redirect:'manual',headers:{Cookie:start.headers.get('set-cookie').split(';')[0]}});
    return result.headers.getSetCookie().find(x=>x.startsWith(LOGIN_COOKIE+'='))?.split(';')[0];
  }
  const owner=await login('owner');
  const project=await (await call('/projects',owner,{name:'模拟项目'})).json();
  const version=await (await call('/projects/'+project.id+'/versions',owner,{name:'SIM'})).json();
  const scope={projectId:project.id,versionId:version.id};
  const route='/agent/'+project.id+'/'+version.id;
  const admin=async b=>call(route,owner,b?{action:'team',...b}:undefined);
  const f=await sandbox();
  t.after(f.close);
  const {run,t:task}=await journey(f);
  const row=app.store.create({...task.options,...scope},'mock').task;
  app.store.save({...f.app.store.get(task.id),...scope,id:row.id});
  app.store.saveEntity({...run,...scope,taskId:row.id});
  const invite=role=>admin({op:'member',name:'成员',openId:'ou_member',role});
  assert.equal((await invite('tester')).status,200);
  assert.equal(await login('other'),undefined);
  const token=await login('member');
  assert.ok(token);
  assert.equal(app.auth.session.accessToken,'fake-owner');
  const key=(await (await admin()).json()).team.team[0].key;
  const target={run:true,target:run.id,caseId:'TC001'};
  const guest=b=>call('/team',token,b?{...scope,...target,...b}:undefined);
  const result={op:'result',revision:0,status:'passed',note:'模拟验证'};
  assert.equal((await guest(result)).status,403);
  assert.equal((await admin({...target,op:'assign',assignee:key})).status,200);
  for(const path of ['/tasks','/config','/projects',route,'/runs/'+run.id])assert.equal((await call(path,token)).status,403);
  const work=(await (await guest()).json())[0].work;
  assert.equal(work.length,1);
  assert.equal((await guest({...result,caseId:'TC002'})).status,403);
  assert.equal((await guest(result)).status,200);
  assert.equal((await guest(result)).status,409);
  assert.equal(app.store.entity(run.id).results.TC001.tester,'member');
  const preview='QA 待办 · 成员 · 执行 TC001 · '+work[0].c.title;
  const notify={op:'notify',...target,assignment:work[0].id,preview};
  assert.equal((await admin(notify)).status,403);
  assert.equal(messages,0);
  assert.equal((await admin({...notify,confirm:true})).status,200);
  assert.equal(messages,1);
  assert.equal((await invite('observer')).status,200);
  assert.equal((await guest({...result,revision:1})).status,403);
  assert.equal((await guest({op:'comment',note:'收到'})).status,200);
  assert.equal((await invite('lead')).status,200);
  const review={run:false,target:row.id,caseId:'TC001',op:'review',status:'dismissed',note:'模拟退回',revision:task.quality.revision};
  assert.equal((await guest(review)).status,200);
  assert.equal((await guest({op:'member',role:'lead',openId:'ou_fake'})).status,403);
  assert.equal((await admin({op:'remove',assignee:key})).status,200);
  assert.equal((await guest()).status,401);
  assert.equal((await call('/projects',owner)).status,200);
});
