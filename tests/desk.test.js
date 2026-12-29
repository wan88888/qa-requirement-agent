import test from 'node:test';
import assert from 'node:assert/strict';
import {groupRequirements,nextAction,center} from '../public/center.js';
import {filterCases} from '../public/desk.js';
import {suggestFields,suggestStatuses} from '../public/wizard.js';

const scope={projectId:'a',versionId:'1'};
const source={...scope,sourceType:'feishu',sourceUrl:'https://a.feishu.cn/docx/a',title:'同名文档',status:'completed',qualitySummary:{revision:1,pendingItems:0,adoptedItems:2}};
const review={...source,id:'r',kind:'review',createdAt:'1'};
const suite={...source,id:'c',kind:'cases',createdAt:'2',options:{reviewId:'r',reviewRevision:1}};
const run={...scope,id:'e',taskId:suite.id,qualityRevision:1,revision:2,summary:{planned:2,executed:2},defectInfo:{retest:[]}};
const report={...scope,id:'b',kind:'bugs',plans:[{id:'e',revision:2}],status:'completed'};

test('需求中心不按标题猜测关联，隔离重复版本、发布副本及纯 BugList 报告',()=>{
  const groups=groupRequirements([review,suite,{...review,id:'2',derivedFrom:'r'},
    {...review,id:'3',sourceUrl:source.sourceUrl+'2'},{...review,id:'4',versionId:'2'},
    report,{...report,id:'5',plans:[]},{...report,id:'6',projectId:'b'}],[run,{...run,id:'other',versionId:'2'}]);
  assert.equal(groups.length,3);
  assert.deepEqual(groups[0].reviews,[review]);
  assert.deepEqual(groups[0].runs,[run]);
  assert.deepEqual(groups[0].reports,[report]);
  assert.equal(nextAction(groups[0])[0],'查看报告');
});
test('优先复测，识别旧修订，新一轮用例不沿用上轮进度',()=>{
  const action=(tasks,runs)=>nextAction(groupRequirements(tasks,runs)[0])[0];
  assert.equal(action([review],[]),'生成用例');
  assert.equal(action([suite,review],[]),'创建计划');
  assert.equal(action([suite,review],[{...run,defectInfo:{retest:['TC001']}}]),'待复测');
  assert.equal(action([suite,review,report],[{...run,revision:3}]),'更新快照');
  const tasks=[{...suite,id:'new'},suite,review,report];
  assert.equal(action(tasks,[run]),'创建计划');
  assert.match(center({tasks,runs:[run]},String,String),/本轮暂无计划/);
});
test('用例工作台组合筛选保持编号并区分复用、手工和回归',()=>{
  const task={report:{cases:[{id:'1',module:'续费',priority:'P0',regression:true,reusedFrom:{}},{id:'2',manual:true},{id:'3'}]},quality:{feedback:{1:{status:'accepted'}}}};
  for(const [v,id] of [[{origin:'建议回归',status:'accepted',module:'续费',priority:'P0'},'1'],[{origin:'手动编辑'},'2'],[{origin:'AI 新增',status:'pending'},'3']])
    assert.deepEqual(filterCases(task,v).map(x=>x.id),[id]);
});
test('向导匹配文本、单选、多选版本，失效映射留空，状态建议按精确选项',()=>{
  const fields=['标题','状态','版本号','等级','所属模块','备注'].map((field_name,i)=>({field_name,type:[1,3,4,1,1,1][i]}));
  assert.deepEqual(suggestFields(fields),{version:'版本号',title:'标题',status:'状态',severity:'等级',module:'所属模块',description:'备注'});
  assert.equal(suggestFields(fields,{title:'旧名称'}).title,'');
  assert.equal(suggestFields(fields,{description:''}).description,'');
  assert.equal(suggestFields(fields,{status:'版本号'}).status,'');
  assert.deepEqual(suggestStatuses(['验收通过','未验收通过','待复测','已修复','待处理']),{closedStatuses:['验收通过'],retestStatuses:['待复测','已修复']});
});
