import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createApp } from '../src/server.js';
import { configuration } from '../src/integrations.js';
import { projectContext } from '../src/projects.js';

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'qa-projects-'));
  const app = createApp({ directory, config: configuration({ FEISHU_ALLOWED_HOSTS: 'team.feishu.cn' }), requireLogin: false });
  app.server.listen(0, '127.0.0.1'); await once(app.server, 'listening');
  t.after(async () => { await new Promise(resolve => app.server.close(resolve)); app.store.close(); rmSync(directory, { recursive: true, force: true }); });
  const origin = 'http://127.0.0.1:' + app.server.address().port;
  const request = async (suffix = '', method = 'GET', body) => {
    const response = await fetch(origin + '/api/projects' + suffix, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, data: await response.json() };
  };
  return { store: app.store, request };
}
test('项目默认值在写入时校验，局部编辑保留其余字段，过期修订不会覆盖', async t => {
  const { store, request } = await fixture(t);
  assert.equal(store.hasRecords(), false);
  const defaults = { bugUrl: 'https://team.feishu.cn/base/A?table=tblABC&view=v', closedStatuses: ['已验收','已验收'], reportFolderToken: 'https://team.feishu.cn/drive/folder/Folder1' };
  const { status, data: project } = await request('', 'POST', { name: ' A ', defaults });
  assert.equal(status, 201); assert.equal(project.name, 'A'); assert.equal(project.defaults.reportFolderToken, 'Folder1');
  assert.equal(store.hasRecords(), true);
  const path = '/' + project.id;
  assert.deepEqual((await request('')).data, [project]);
  assert.equal((await request('', 'POST', { name: 'A' })).status, 409);
  const patch = d => request(path, 'PATCH', { revision: project.revision, defaults:d });
  assert.equal((await patch({ bugUrl: 'https://outsider.feishu.cn/base/foo' })).status, 400);
  assert.equal((await patch({ reportFolderToken: 'https://evil.example/drive/folder/foo' })).status, 400);
  const {data:updated} = await patch({ versionField:'版本号' });
  assert.equal(updated.revision, 1); assert.equal(updated.defaults.bugUrl,'https://team.feishu.cn/base/A?table=tblABC');
  assert.deepEqual(updated.defaults.closedStatuses,['已验收']);
  assert.equal((await patch({versionField:'另一个版本'})).status, 409);
  assert.equal((await request(path)).data.project.defaults.versionField,'版本号');
});

test('同名版本各自归属项目；版本详情精确归集，排除旧记录及其他项目的同名版本', async t => {
  const { store, request } = await fixture(t);
  const setup = async name => {
    const {data:project} = await request('', 'POST', {name});
    const {data:version} = await request('/' + project.id + '/versions','POST',{name:'1.2.0'});
    return {projectId:project.id,versionId:version.id};
  };
  const a=await setup('项目 A'), b=await setup('项目 B');
  assert.equal((await request('/' + a.projectId + '/versions','POST',{name:'1.2.0'})).status,409);
  assert.equal((await request('/' + a.projectId)).data.versions[0].id,a.versionId);
  assert.deepEqual(projectContext(store,{}),{});
  assert.equal(projectContext(store,a).version.name,'1.2.0');
  assert.throws(() => projectContext(store,{projectId:a.projectId}), /项目和版本/);
  assert.throws(() => projectContext(store,{projectId:a.projectId,versionId:b.versionId}), /不存在/);
  const task=store.create({...a, title:'本版用例',kind:'cases',reportFolderToken:'Folder123'},'this').task;
  assert.equal(task.reportFolderToken,'Folder123');
  store.create({...b, title:'另一个项目'},'other');
  store.create({version:'1.2.0',title:'未归档'},'legacy');
  const run={id:'runA',...a,taskId:task.id,kind:'execution',cases:[],results:{},requirements:[],links:{}};
  store.saveEntity(run);
  store.saveEntity({...run,...b,id:'runB'});
  const next = (await request('/'+a.projectId+'/versions','POST',{name:'1.3.0'})).data;
  const nextTask = store.create({projectId:a.projectId,versionId:next.id,title:'新版评审'},'next').task;
  store.change(task.id, t => {
    t.source = { url:'https://team.feishu.cn/docx/A', content:'sensitive-snapshot' };
    t.usage = { calls:[{input:'sensitive-call'}] }; t.publish.markdown = 'sensitive-markdown';
  });
  store.saveEntity({...run,versionId:next.id,id:'runNext'});
  const projectView = (await request('/'+a.projectId)).data;
  assert.deepEqual(projectView.tasks.map(t=>t.id),[nextTask.id, task.id]);
  assert.deepEqual(projectView.runs.map(r=>r.id),['runNext','runA']);
  assert.ok(!JSON.stringify(projectView).includes('sensitive-'));
  const {data:view}=await request('/'+a.projectId+'/versions/'+a.versionId);
  assert.deepEqual(view.tasks.map(t=>t.id),[task.id]); assert.deepEqual(view.runs.map(r=>r.id),['runA']);
  assert.equal((await request('/'+a.projectId+'/versions/'+b.versionId)).status,404);
});
