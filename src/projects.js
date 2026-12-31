import { randomUUID } from 'node:crypto';
import { AppError } from './review.js';
import { parseFeishuUrl } from './integrations.js';
import { parseResourceUrl } from './qa-workflows.js';
import { executionSummary, revision } from './quality.js';

const emptyDefaults = {
  enhanced:false, aiReview:false, autoGap:false, autoCases:false, autoPlan:false, autoSync:false, syncMinutes:5,
  environment:'', build:'', owner:'', initialStatus:'', reopenStatus:'', closeStatus:'',
  minPassRate:100, maxOpen:0,
  bugUrl: '', fields: {}, versionField: '', closedStatuses: [], retestStatuses: ['已修复','待验证','待验收','待复测'], parentUrl: '', targetMindnoteUrl: '', reportFolderToken: '',
};
const destinations = {
  bugUrl: ['base', 'wiki'], parentUrl: ['wiki'], targetMindnoteUrl: ['mindnotes', 'mindnote', 'wiki'],
};
function object(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new AppError('请提交有效的项目或版本信息。');
  return value;
}
function text(value, label, limit) {
  if (typeof value !== 'string' || value.length > limit || /[\u0000-\u001f\u007f]/u.test(value)) throw new AppError(label + '格式无效。');
  return value.trim();
}
function nameOf(value) {
  const name = text(value, '名称', 150);
  if (!name) throw new AppError('请填写名称。');
  return name;
}
function defaultsOf(input, previous, allowedHosts) {
  object(input);
  const result = { ...previous };
  for (const [key, value] of Object.entries(input)) {
    if (!Object.hasOwn(emptyDefaults, key)) throw new AppError('不支持的项目默认项。');
    if (['enhanced','aiReview','autoGap','autoCases','autoPlan','autoSync'].includes(key)) {
      if(typeof value!=='boolean') throw new AppError('自动化开关无效。');
      result[key]=value;
    } else if(['syncMinutes','minPassRate','maxOpen'].includes(key)) {
      const [min,max]={syncMinutes:[1,1440],minPassRate:[0,100],maxOpen:[0,10000]}[key];
      if(!Number.isInteger(value)||value<min||value>max) throw new AppError('请检查同步间隔和风险阈值。');
      result[key]=value;
    } else if(['environment','build','owner','initialStatus','reopenStatus','closeStatus'].includes(key)) {
      result[key]=text(value,'执行与缺陷设置',key==='owner'?100:150);
    } else if (key === 'fields') {
      result.fields = {};
      for (const [field, name] of Object.entries(object(value))) {
        if (!['title','status','severity','module','description'].includes(field)) throw new AppError('不支持的字段映射。');
        result.fields[field] = text(name, '字段名称', 1000);
      }
    } else if (key === 'closedStatuses' || key === 'retestStatuses') {
      if (!Array.isArray(value) || value.length > 30) throw new AppError('状态最多支持 30 项。');
      result[key] = [...new Set(value.map(s => text(s, '状态', 200)))];
      if (result[key].includes('')) throw new AppError('状态不能包含空值。');
    } else if (Object.hasOwn(destinations, key)) {
      const url = text(value, '飞书链接', 2048);
      result[key] = url ? parseResourceUrl(url, destinations[key], allowedHosts).url : '';
    } else if (key === 'reportFolderToken') {
      const destination = text(value, '报告目录', 2048);
      if (!destination || /^[A-Za-z0-9_-]{1,256}$/.test(destination)) {
        result[key] = destination;
      } else {
        let folder;
        try { folder = new URL(destination); } catch { throw new AppError('请填写飞书文件夹链接或目录 Token。'); }
        const match = folder.pathname.match(/^\/drive\/folder\/([A-Za-z0-9_-]{1,256})\/?$/);
        if (!match || folder.username || folder.password) throw new AppError('请填写飞书文件夹链接或目录 Token。');
        parseFeishuUrl(folder.origin + '/wiki/' + match[1], allowedHosts);
        result[key] = match[1];
      }
    } else {
      result[key] = text(value, '版本字段', 1000);
    }
  }
  if (result.bugUrl !== previous.bugUrl && !Object.hasOwn(input, 'fields')) result.fields = {};
  if(result.autoPlan && (!result.build||!result.environment)) throw new AppError('自动建计划需要默认环境和构建号。');
  if(result.closeStatus && !result.closedStatuses.includes(result.closeStatus)) throw new AppError('复测通过状态必须属于已关闭状态。');
  if([result.initialStatus,result.reopenStatus].some(s=>s && [...result.closedStatuses,...result.retestStatuses].includes(s))) throw new AppError('新建或重开状态不能属于待复测或关闭状态。');
  if (result.parentUrl && result.targetMindnoteUrl) throw new AppError('知识库父节点与已有思维笔记只能指定一个。');
  return result;
}
function unpackProject(row) {
  return { ...row, defaults: { ...emptyDefaults, ...JSON.parse(row.defaults) } };
}
function getProject(store, id) {
  const row = store.db.prepare('SELECT * FROM projects WHERE id = ?').get(id);
  if (!row) throw new AppError('项目不存在。', 404);
  return unpackProject(row);
}
function getVersion(store, projectId, versionId) {
  const row = store.db.prepare('SELECT * FROM project_versions WHERE id = ? AND projectId = ?').get(versionId, projectId);
  if (!row) throw new AppError('该版本不存在于所选项目。', 404);
  return { ...row };
}
export function projectContext(store, body) {
  const { projectId, versionId } = object(body);
  if ((projectId == null || projectId === '') && (versionId == null || versionId === '')) return {};
  if (typeof projectId !== 'string' || !projectId || typeof versionId !== 'string' || !versionId) throw new AppError('请选择同一项目下的项目和版本。');
  const project = getProject(store, projectId);
  const version = getVersion(store, projectId, versionId);
  return { projectId, versionId, project, version, defaults: project.defaults };
}

function writeUnique(statement, args, message) {
  try { return statement.run(...args); }
  catch (error) {
    if (error.errcode === 2067) throw new AppError(message, 409);
    throw error;
  }
}

function projectWork(db, projectId, versionId = null) {
  // Both identifiers must match an existing version, including in the all-versions view.
  const scope = `JOIN project_versions v
    ON v.id = json_extract(item.body, '$.versionId') AND v.projectId = json_extract(item.body, '$.projectId')
    WHERE v.projectId = ? AND (? IS NULL OR v.id = ?)`;
  const params = [projectId, versionId, versionId];
  const tasks = db.prepare(`SELECT item.body FROM reviews item ${scope} ORDER BY item.rowid DESC`).all(...params).map(row => {
    const t = JSON.parse(row.body);
    return {
      id: t.id, title: t.title, kind: t.kind || 'review', status: t.status, createdAt: t.createdAt,
      projectId: t.projectId, versionId: t.versionId, sourceUrl: t.source?.url || t.sourceUrl || t.options?.url || '',
      publish: { status: t.publish?.status || 'idle', outOfDate: !!t.publish?.outOfDate, url: t.publish?.url || null },
      issueCount: t.report?.issues?.length ?? 0, caseCount: t.report?.cases?.length ?? 0, bugCount: t.report?.stats?.total ?? 0,
    };
  });
  const runs = db.prepare(`SELECT item.body FROM qa_entities item ${scope} AND item.kind = 'execution' ORDER BY item.rowid DESC`).all(...params).map(row => {
    const r = JSON.parse(row.body);
    return { id: r.id, taskId: r.taskId, title: r.title, projectId: r.projectId, versionId: r.versionId, version: r.version, environment: r.environment, build: r.build, revision: r.revision, summary: executionSummary(r) };
  });
  return { tasks, runs };
}

export async function projectRoutes({ store, path, method, body, json, allowedHosts, includeVersions }) {
  const db = store.db;
  if (path === '/api/projects') {
    if (method === 'GET') {
      const projects = db.prepare('SELECT * FROM projects ORDER BY rowid DESC').all().map(unpackProject);
      if (includeVersions) {
        const versions = db.prepare('SELECT * FROM project_versions ORDER BY rowid DESC').all();
        for (const p of projects) p.versions = versions.filter(v => v.projectId === p.id);
      }
      return json(200, projects);
    }
    if (method === 'POST') {
      const input = object(await body()), id = randomUUID(), name = nameOf(input.name);
      const defaults = defaultsOf(input.defaults ?? {}, emptyDefaults, allowedHosts);
      writeUnique(db.prepare('INSERT INTO projects (id,name,defaults) VALUES (?,?,?)'), [id, name, JSON.stringify(defaults)], '项目名称已存在。');
      return json(201, getProject(store, id));
    }
  }
  const match = path.match(/^\/api\/projects\/([a-f0-9-]{36})(?:\/(versions)(?:\/([a-f0-9-]{36}))?)?$/);
  if (!match) throw new AppError('项目接口不存在。', 404);
  const [, projectId, collection, versionId] = match;
  const versions = () => db.prepare('SELECT * FROM project_versions WHERE projectId = ? ORDER BY rowid DESC').all(projectId);
  const project = getProject(store, projectId);
  if (!collection && method === 'GET') return json(200, { project, versions: versions(), ...projectWork(db, projectId) });
  if (!collection && method === 'PATCH') {
    const input = object(await body());
    revision(project.revision, input.revision);
    const name = input.name === undefined ? project.name : nameOf(input.name);
    const defaults = defaultsOf(input.defaults ?? {}, project.defaults, allowedHosts);
    const update = writeUnique(db.prepare('UPDATE projects SET name=?, defaults=?, revision=revision+1 WHERE id=? AND revision=?'),
      [name, JSON.stringify(defaults), projectId, input.revision], '项目名称已存在。');
    if (!update.changes) throw new AppError('项目已更新，请刷新后再保存。', 409);
    return json(200, getProject(store, projectId));
  }
  if (collection && !versionId) {
    if (method === 'GET') return json(200, versions());
    if (method === 'POST') {
      const input = object(await body()), name = nameOf(input.name), id = randomUUID();
      writeUnique(db.prepare('INSERT INTO project_versions (id,projectId,name) VALUES (?,?,?)'), [id, projectId, name], '此项目下已有同名版本。');
      return json(201, getVersion(store, projectId, id));
    }
  }
  if (versionId && method === 'GET') {
    const version = getVersion(store, projectId, versionId);
    return json(200, { project, version, ...projectWork(db, projectId, versionId) });
  }
  throw new AppError('不支持的项目操作。', 405);
}
