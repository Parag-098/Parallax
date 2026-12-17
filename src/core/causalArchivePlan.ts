import { applyPatch, structuredPatch } from 'diff';
import { performance } from 'perf_hooks';
import { CausalChangePlan, createCausalHunkUnit, createFileCausalChangePlan, validateCausalChangePlan } from './causalChangePlan';
import { hashContent, isSupportedText } from './content';
import type { RegressionInvestigation } from './regressionInvestigation';
import { containsLikelySecret } from './secretDetection';

/** Shared across one archive inspection so untrusted plans cannot multiply diff work. */
export interface CausalArchiveWorkBudget {
  deadline:number;
  remainingBytes:number;
  validated:Map<string,boolean>;
}
export function createCausalArchiveWorkBudget():CausalArchiveWorkBudget {
  return {deadline:performance.now()+2000,remainingBytes:8*1024*1024,validated:new Map()};
}

/** Recompute whole-file and textual hunk identities from verified archived content. */
export function validateArchivedCausalPlan(plan:CausalChangePlan,investigation:RegressionInvestigation,
  contents:Record<string,string>,budget:CausalArchiveWorkBudget):boolean {
  try{validateCausalChangePlan(plan);}catch{return false;}
  const cached=budget.validated.get(plan.fingerprint);
  if(cached!==undefined)return cached;
  const validate=():boolean=>{
    if(plan.investigationFingerprint!==investigation.fingerprint)return false;
    const files=createFileCausalChangePlan(investigation);
    if(plan.mode==='file')return plan.fingerprint===files.fingerprint;
    let cursor=0;
    for(const [index,change] of investigation.changes.entries()){
      const group=plan.units.filter(unit=>unit.changeId===change.id);
      if(!group.length)return false;
      if(group.length===1&&group[0]!.kind==='file'){
        if(JSON.stringify(group[0])!==JSON.stringify(files.units[index]))return false;
      }else{
        if(change.kind!=='modified'||!change.beforeHash||!change.afterHash||group.some(unit=>unit.kind!=='hunk')||
          !Object.hasOwn(contents,change.beforeHash)||!Object.hasOwn(contents,change.afterHash))return false;
        const encodedBefore=contents[change.beforeHash]!,encodedAfter=contents[change.afterHash]!;
        if(encodedBefore.length>Math.ceil(128*1024/3)*4||encodedAfter.length>Math.ceil(128*1024/3)*4)return false;
        const before=Buffer.from(encodedBefore,'base64'),after=Buffer.from(encodedAfter,'base64');
        if(before.length>128*1024||after.length>128*1024||before.length+after.length>budget.remainingBytes||
          !isSupportedText(before)||!isSupportedText(after))return false;
        budget.remainingBytes-=before.length+after.length;
        const a=before.toString('utf8'),b=after.toString('utf8');
        if(hashContent(a)!==change.beforeHash||hashContent(b)!==change.afterHash||containsLikelySecret(a)||containsLikelySecret(b))return false;
        const remaining=Math.floor(budget.deadline-performance.now());
        if(remaining<1)return false;
        const patch=structuredPatch('current','historical',a,b,undefined,undefined,{context:1,timeout:remaining});
        if(!patch||!patch.hunks.length||patch.hunks.length>128||
          applyPatch(a,patch,{fuzzFactor:0,autoConvertLineEndings:false})!==b||performance.now()>budget.deadline)return false;
        const expected=patch.hunks.map((h,i)=>createCausalHunkUnit(change,{...h,index:i}));
        if(JSON.stringify(group)!==JSON.stringify(expected))return false;
      }
      if(plan.units.slice(cursor,cursor+group.length).some((unit,i)=>unit!==group[i]))return false;
      cursor+=group.length;
    }
    return cursor===plan.units.length;
  };
  let valid=false;
  try{valid=validate();}catch{/* Invalid or over-budget plans stay local. */}
  budget.validated.set(plan.fingerprint,valid);
  return valid;
}
