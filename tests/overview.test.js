import test from 'node:test';
import assert from 'node:assert/strict';
import { summarize } from '../public/overview.js';

const run={id:'run',taskId:'case',title:'订单',build:'3',revision:2,summary:{planned:6,executed:3,passed:2,failed:1,blocked:1,not_run:1,skipped:1}};
const suite={id:'case',title:'订单',kind:'cases',caseCount:2,status:'completed',publish:{},qualitySummary:{adoptedItems:1,pendingItems:1}};
test('总览排除修订副本，按实际执行数计算通过率，提示过期报告',()=>{
  const report={id:'report',title:'订单',kind:'bugs',status:'completed',publish:{},runId:run.id,runRevision:1};
  const m=summarize([suite,{...suite,id:'copy',derivedFrom:suite.id},report],[run]);
  assert.equal(m.adopted,1);
  assert.equal(m.cases,2);
  assert.equal(m.rate,'66.7%');
  assert.deepEqual(m.todo.map(t=>t.to).sort(),['review/case','review/report','run/run']);
  assert.equal(summarize([],[]).rate,'—');
});
test('待办链接携带具体来源，待审核和已采纳分别计数',()=>{
  const review={id:'review',kind:'review',sourceUrl:'https://team.feishu.cn/docx/doc',status:'completed',publish:{},qualitySummary:{pendingItems:0,pendingP0:0}};
  const m=summarize([review,suite],[]);
  assert.deepEqual(m.todo.map(t=>t.to),['cases/from/review','review/case','runs/from/case']);
  assert.equal(summarize([{...suite,options:{reviewId:review.id}},review],[]).todo.length,2);
});
