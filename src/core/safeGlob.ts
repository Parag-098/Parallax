type Token={kind:'literal';value:string}|{kind:'one'|'star'|'all'|'directories'};
export interface GlobBudget { remaining:number; }
const spend=(budget:GlobBudget|undefined,amount:number):boolean=>{
  if(!budget)return amount<=100_000;
  budget.remaining-=amount;return budget.remaining>=0;
};

function segmentMatches(pattern:string,value:string,budget?:GlobBudget):boolean{
  budget??={remaining:100_000};
  const starIndex=pattern.indexOf('*');
  if(starIndex>=0&&pattern.indexOf('*',starIndex+1)<0&&!pattern.includes('?')){
    if(!spend(budget,pattern.length+value.length+1))return true;
    const prefix=pattern.slice(0,starIndex),suffix=pattern.slice(starIndex+1);
    return value.length>=prefix.length+suffix.length&&value.startsWith(prefix)&&value.endsWith(suffix);
  }
  let p=0,v=0,star=-1,retry=0;
  while(v<value.length){
    if(!spend(budget,1))return true;
    if(pattern[p]==='*'){star=p++;retry=v;continue;}
    if(p<pattern.length&&(pattern[p]==='?'||pattern[p]===value[v])){p++;v++;continue;}
    if(star>=0){p=star+1;v=++retry;continue;}
    return false;
  }
  while(pattern[p]==='*')p++;
  return p===pattern.length;
}

/** Match the supported wildcard syntax without a backtracking regexp. */
export function compileSafeGlob(pattern:string):(value:string,budget?:GlobBudget)=>boolean{
  if(typeof pattern!=='string'||pattern.length>4096)throw new Error('Exclusion pattern exceeds its limit');
  if(!/[*?]/.test(pattern))return (value,budget)=>!spend(budget,1)||value===pattern;
  if(pattern.startsWith('**/')&&!pattern.slice(3).includes('/')&&!pattern.slice(3).includes('**')){
    const leaf=pattern.slice(3);
    return (value,budget)=>!spend(budget,value.length+1)||segmentMatches(leaf,value.slice(value.lastIndexOf('/')+1),budget);
  }
  const middle=/^\*\*\/([^/*?]+)\/\*\*$/.exec(pattern);
  if(middle){const dir=middle[1]!;return (value,budget)=>!spend(budget,value.length+1)||value.startsWith(dir+'/')||value.includes('/'+dir+'/');}
  if(!pattern.includes('/')&&!pattern.includes('**'))return (value,budget)=>!value.includes('/')&&segmentMatches(pattern,value,budget);
  const tokens:Token[]=[];
  for(let i=0;i<pattern.length;i++){
    const ch=pattern[i]!;
    if(ch==='*'&&pattern[i+1]==='*'){
      i++;if(pattern[i+1]==='/'){i++;tokens.push({kind:'directories'});}else tokens.push({kind:'all'});
    }else if(ch==='*')tokens.push({kind:'star'});
    else if(ch==='?')tokens.push({kind:'one'});
    else tokens.push({kind:'literal',value:ch});
  }
  return (value,budget)=>{
    // Fail closed for a match whose work would exceed the bound.
    if(!spend(budget,(tokens.length+1)*(value.length+1)))return true;
    let previous=new Uint8Array(value.length+1);previous[0]=1;
    for(const token of tokens){
      const next=new Uint8Array(value.length+1);let reachable=0;
      for(let j=0;j<=value.length;j++){
        if(token.kind==='star'||token.kind==='all'){
          next[j]=previous[j]||Number(j>0&&!!next[j-1]&&(token.kind==='all'||value[j-1]!=='/'));
        }else if(token.kind==='directories'){
          next[j]=previous[j]||Number(j>0&&value[j-1]==='/'&&!!reachable);
          if(previous[j])reachable=1;
        }else if(j>0&&previous[j-1]&&(token.kind==='one'?value[j-1]!=='/':token.kind==='literal'&&value[j-1]===token.value))next[j]=1;
      }
      previous=next;
    }
    return !!previous[value.length];
  };
}
