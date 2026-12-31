// Restrict automatic decisions to a complete sentence and exact action.
const word='[\\u4e00-\\u9fa5A-Za-z]{1,12}';
const rolePattern=new RegExp('^('+word+'?)(允许|可以|禁止|不得)('+word+')[。.]?$');
const statePattern=new RegExp('^从('+word+')执行('+word+')后状态变为('+word+')[。.]?$');
const pairPattern=new RegExp('^仅当('+word+')且('+word+')时允许('+word+')，否则拒绝[。.]?$');
const enumPattern=new RegExp('^('+word+')仅允许('+word+'(?:、'+word+'){1,8})，其他值拒绝[。.]?$');
export function explicitRule(quote,action,expected){
  let m=quote.match(rolePattern);
  if(m&&!/如果|仅|不|除|非|当|若|取消|示例|默认|旧版/.test(m[1])&&action==='以'+m[1]+'身份'+m[3]){
    return binary('权限',['允许','可以'].includes(m[2]),m[3],expected);
  }
  m=quote.match(statePattern);
  if(m&&action==='在'+m[1]+'状态执行'+m[2]&&new RegExp('^状态变为'+word+'$').test(expected)){
    return {kind:'状态迁移',expected:'状态变为'+m[3],match:expected==='状态变为'+m[3]};
  }
  m=quote.match(pairPattern);
  if(m){
    for(const a of ['是','否'])for(const b of ['是','否']){
      if(action===m[1]+'='+a+'，'+m[2]+'='+b+'，'+m[3])
        return binary('组合条件',a==='是'&&b==='是',m[3],expected);
    }
  }
  m=quote.match(enumPattern);
  if(m&&action.startsWith('设置'+m[1]+'为')){
    const value=action.slice(m[1].length+3);
    if(new RegExp('^'+word+'$').test(value))return binary('枚举等价类',m[2].split('、').includes(value),'提交',expected);
  }
  return null;
}
function binary(kind,allowed,verb,result){
  if(!['允许'+verb,'拒绝'+verb].includes(result))return null;
  const expected=(allowed?'允许':'拒绝')+verb;
  return {kind,expected,match:result===expected};
}
export function applies(rule,c){
  return c.quote===rule.quote&&c.preconditions===rule.preconditions&&c.module===rule.module&&
    c.steps.length===1&&c.steps[0].action===rule.action;
}
