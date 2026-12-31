// Read-only, in-memory observations for a9afcb4. These are not desired outcomes.
// Run from the repository root with Node 24 and the project's dependencies.
import { parseSource } from '../../src/review.js';
import { normalizeCases } from '../../src/qa-workflows.js';
import { qualityOf, mutateQuality, qualitySummary, createRun, executionSummary } from '../../src/quality.js';
import { citationContext } from '../../src/learning.js';
import { compareDocument } from '../../src/desk.js';

const quote = '昵称长度为 2 到 8 个字符，含两端，超限拒绝保存。';
const other = '离线时保留草稿，恢复连接后允许手动重试。';
const source = parseSource([quote,other].join('\n'));
const draft = {
  module:'个人资料', title:'昵称过长', category:'边界', priority:'P1', preconditions:'已登录',
  steps:[{action:'输入 9 个字符并保存', expected:'保存成功'}], quote, assumptions:[]
};
const make = (items,src=source) => ({
  id:'probe', kind:'cases', status:'completed', publish:{status:'idle'}, source:src,
  report:normalizeCases({summary:'模拟', limitations:[], cases:items},src)
});
const task = make([draft]);
const change = fields => mutateQuality(task,{
  revision:qualityOf(task).revision, actor:'模拟审核者',note:'故意模拟漏审', ...fields
});
const [req] = qualityOf(task).requirements;
const {evidence,needsConfirmation} = task.report.cases[0];
console.log('1. 错误预期', {evidence,needsConfirmation});
console.log('2. 两条显式规则，首轮候选数', qualityOf(task).requirements.length);
change({action:'requirement',requirementId:req.id,status:'confirmed',title:req.title,quote});
change({action:'baseline',complete:true});
change({action:'suggest-links'});
change({action:'batch-feedback',targetIds:['TC001'],status:'accepted'});
const plan = createRun(task,{version:'SIM',environment:'模拟',build:'0',owner:'QA'});
console.log('3. 漏审后', {coverage:qualitySummary(task).coverage,executed:executionSummary(plan).executed});
try {
  const blank = make([{...draft,steps:[{action:'',expected:''}]}]);
  console.log('4. 空步骤和空预期通过结构校验', Boolean(blank.report.cases.length));
} catch { console.log('4. 空步骤被拒绝'); }
const repeated = parseSource([quote,other,quote].join('\n'));
console.log('5. 重复原句', {evidence:make([draft],repeated).report.cases[0].evidence,
  reusableContext:!!citationContext(quote,repeated)});
const added = parseSource(source.content+'\n未登录时不允许修改昵称。');
const delta = compareDocument(task,added,[task]);
console.log('6. 新增独立规则', {added:delta.addedCount,affected:delta.affected.length});
