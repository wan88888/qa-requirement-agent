import test from 'node:test';
import assert from 'node:assert/strict';
import {fixed,holdout} from './fixtures/design-eval.mjs';
import {checkSuite} from '../src/case-checks.js';

for(const [name,docs] of Object.entries({fixed,holdout})){
  test('V1.6 离线预期判定 · '+name,t=>{
    const stats={samples:0,conflicts:0,hits:0,falsePositives:0,unassessed:0};
    for(const [quote,examples] of docs)for(const [action,expected,truth] of examples){
      const c={id:'TC001',title:'验证',module:'模块',category:'功能',priority:'P1',quote,blockId:'line-1',evidence:'text',
        preconditions:'',assumptions:[],steps:[{action,expected}]};
      const design={questions:[],points:[{id:'TP001',status:'confirmed'}],links:{TC001:['TP001']},
        resolutions:{},judgements:{},waivers:{},removed:[],confirmed:true};
      const s=checkSuite({source:{blocks:[{id:c.blockId,text:quote}]},report:{cases:[c]},design,quality:{feedback:{},baselineComplete:true}});
      const actual=s.conflicts.length?'conflict':s.metrics.consistent.total?'match':'unknown';
      stats.samples++;
      if(truth==='conflict')stats.conflicts++;
      if(actual==='conflict')stats[truth==='conflict'?'hits':'falsePositives']++;
      if(actual==='unknown')stats.unassessed++;
      assert.equal(actual,truth,action+' → '+expected);
    }
    t.diagnostic(JSON.stringify({...stats,recall:stats.hits/stats.conflicts}));
  });
}
