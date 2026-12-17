import { hashContent, isSupportedText } from './content';
import { assertCausalEndpointProvenance } from './causalProvenance';
import { applySelectiveRecoveryHunks, createSelectiveRecoveryPlan } from './selectiveRecovery';
import { buildRegressionInvestigation, RegressionChange, RegressionInvestigation } from './regressionInvestigation';
import { HistoryStore } from './store';
import { VerificationStore } from './verification';
import { containsLikelySecret } from './secretDetection';
import { assertSafeRestorePath } from './pathSafety';

const MAX_BYTES = 128 * 1024;
const MAX_TOTAL = 8 * 1024 * 1024;
const HASH = /^[a-f0-9]{64}$/;
export interface CausalChangeUnit {
  id:string; changeId:string; path:string; kind:'file'|'hunk'; hunkIndex?:number; label:string;
}
export interface CausalChangePlan {
  schemaVersion:1; mode:'file'|'hunk'; investigationFingerprint:string; fingerprint:string; units:CausalChangeUnit[];
}
function planFingerprint(mode:CausalChangePlan['mode'], investigationFingerprint:string, units:CausalChangeUnit[]):string {
  return hashContent(JSON.stringify([1,mode,investigationFingerprint,units]));
}
function fileUnit(change:RegressionChange):CausalChangeUnit {
  return {id:change.id,changeId:change.id,path:change.path,kind:'file',label:change.path+' (whole file)'};
}
export function validateCausalChangePlan(plan:CausalChangePlan):void {
  if(!plan||plan.schemaVersion!==1||!['file','hunk'].includes(plan.mode)||!HASH.test(plan.investigationFingerprint)||
    !HASH.test(plan.fingerprint)||!Array.isArray(plan.units)||!plan.units.length||plan.units.length>128||
    Object.keys(plan).some(key=>!['schemaVersion','mode','investigationFingerprint','fingerprint','units'].includes(key))||
    new Set(plan.units.map(unit=>unit.id)).size!==plan.units.length)throw new Error('Invalid causal change plan');
  for(const unit of plan.units){
    if(!unit||!HASH.test(unit.id)||!HASH.test(unit.changeId)||typeof unit.path!=='string'||unit.path.length>4096||
      Object.keys(unit).some(key=>!['id','changeId','path','kind','hunkIndex','label'].includes(key))||
      typeof unit.label!=='string'||unit.label.length>4200||!['file','hunk'].includes(unit.kind)||
      (unit.kind==='file'?(unit.id!==unit.changeId||unit.hunkIndex!==undefined):
        (plan.mode!=='hunk'||!Number.isSafeInteger(unit.hunkIndex)||unit.hunkIndex!<0||unit.hunkIndex!>=128))||
      (unit.kind==='file'?unit.label!==unit.path+' (whole file)':
        !unit.label.startsWith(unit.path+' lines ')||!/^\d+–\d+$/.test(unit.label.slice(unit.path.length+7))))
      throw new Error('Invalid causal change unit');
    assertSafeRestorePath(unit.path);
  }
  if(plan.fingerprint!==planFingerprint(plan.mode,plan.investigationFingerprint,plan.units))throw new Error('Causal change plan fingerprint mismatch');
}
export function assertCausalPlanInvestigation(plan:CausalChangePlan,investigation:RegressionInvestigation):void {
  validateCausalChangePlan(plan);
  if(plan.investigationFingerprint!==investigation.fingerprint)throw new Error('Causal change plan belongs to another investigation');
  const changes=new Map(investigation.changes.map(change=>[change.id,change]));
  for(const unit of plan.units){
    const change=changes.get(unit.changeId);
    if(!change||unit.path!==change.path||unit.kind==='hunk'&&change.kind!=='modified')
      throw new Error('Causal change plan references an unknown change');
  }
  if(investigation.changes.some(change=>!plan.units.some(unit=>unit.changeId===change.id)))
    throw new Error('Causal change plan omits a change');
}
function finish(mode:CausalChangePlan['mode'], investigation:RegressionInvestigation, units:CausalChangeUnit[]):CausalChangePlan {
  const plan:CausalChangePlan={schemaVersion:1,mode,investigationFingerprint:investigation.fingerprint,
    fingerprint:planFingerprint(mode,investigation.fingerprint,units),units};
  validateCausalChangePlan(plan);return plan;
}
export function createFileCausalChangePlan(investigation:RegressionInvestigation):CausalChangePlan {
  return finish('file',investigation,investigation.changes.map(fileUnit));
}
export function createCausalHunkUnit(change:RegressionChange,h:{index:number;oldStart:number;oldLines:number;newStart:number;newLines:number}):CausalChangeUnit {
  return {
    id:hashContent(JSON.stringify([1,change.id,change.beforeHash,change.afterHash,h.index,h.oldStart,h.oldLines,h.newStart,h.newLines])),
    changeId:change.id,path:change.path,kind:'hunk',hunkIndex:h.index,
    label:change.path+' lines '+h.oldStart+'–'+(h.oldStart+Math.max(0,h.oldLines-1)),
  };
}
/** Derive stable IDs from verified endpoint text. The patch never contains persisted source. */
export async function deriveCausalHunks(change:RegressionChange,before:string,after:string):Promise<CausalChangeUnit[]> {
  if(change.kind!=='modified'||hashContent(before)!==change.beforeHash||hashContent(after)!==change.afterHash)
    throw new Error('Causal hunk endpoints do not match');
  if(Buffer.byteLength(before)>MAX_BYTES||Buffer.byteLength(after)>MAX_BYTES)return [fileUnit(change)];
  let patch;
  try{patch=await createSelectiveRecoveryPlan(before,after);}catch{return [fileUnit(change)];}
  if(patch.hunks.length>128)return [fileUnit(change)];
  // Check that the full patch reproduces the exact endpoint before exposing any units.
  if(applySelectiveRecoveryHunks(before,patch,patch.hunks.map(h=>h.index))!==after)throw new Error('Causal hunk patch mismatch');
  return patch.hunks.map(h=>createCausalHunkUnit(change,h));
}
/** Build a preview from current, complete and visible verified endpoint evidence. */
export async function buildCausalChangePlan(history:HistoryStore,verification:VerificationStore,
  investigation:RegressionInvestigation,patterns:string[],mode:CausalChangePlan['mode'],isCancelled:()=>boolean=()=>false,
):Promise<CausalChangePlan> {
  if(mode==='file')return createFileCausalChangePlan(investigation);
  if(mode!=='hunk')throw new Error('Invalid causal change granularity');
  const fresh=await buildRegressionInvestigation(history,verification,investigation.failingRunId,patterns);
  if(JSON.stringify(fresh)!==JSON.stringify(investigation)||investigation.excludedChanges||investigation.changes.length>128)
    throw new Error('Causal investigation changed or exceeds the change limit');
  const runs=await verification.runs(),good=runs.find(r=>r.runId===investigation.passingRunId)?.after,
    bad=runs.find(r=>r.runId===investigation.failingRunId)?.after;
  if(!good||!bad)throw new Error('Causal verification endpoints are unavailable');
  await assertCausalEndpointProvenance(history,investigation.sessionId,investigation.passingSequence,good,patterns,isCancelled);
  await assertCausalEndpointProvenance(history,investigation.sessionId,investigation.failingSequence,bad,patterns,isCancelled);
  const units:CausalChangeUnit[]=[];let bytes=0;
  for(const change of investigation.changes){
    if(isCancelled())throw new Error('Causal change planning cancelled');
    if(change.kind!=='modified'||!change.beforeHash||!change.afterHash||bytes+2*MAX_BYTES>MAX_TOTAL){
      units.push(fileUnit(change));continue;
    }
    const before=await history.getContentBounded(change.beforeHash,MAX_BYTES);
    if(isCancelled())throw new Error('Causal change planning cancelled');
    const after=await history.getContentBounded(change.afterHash,MAX_BYTES);
    if('tooLarge'in before||'tooLarge'in after){units.push(fileUnit(change));continue;}
    bytes+=before.byteLength+after.byteLength;
    if(!isSupportedText(Buffer.from(before.text))||!isSupportedText(Buffer.from(after.text))||
      containsLikelySecret(before.text)||containsLikelySecret(after.text))throw new Error('Unsafe causal hunk content');
    units.push(...await deriveCausalHunks(change,before.text,after.text));
  }
  if(isCancelled())throw new Error('Causal change planning cancelled');
  if(units.length>128)throw new Error('Hunk plan exceeds 128 units; choose whole-file investigation');
  return finish('hunk',investigation,units);
}
/** Recreate a partial file only after verifying both endpoint hashes and the exact hunk IDs. */
export async function applyCausalHunks(change:RegressionChange,before:Buffer,after:Buffer,units:CausalChangeUnit[],selected:ReadonlySet<string>):Promise<Buffer> {
  const a=before.toString('utf8'),b=after.toString('utf8');
  if(!isSupportedText(before)||!isSupportedText(after)||hashContent(a)!==change.beforeHash||hashContent(b)!==change.afterHash||
    containsLikelySecret(a)||containsLikelySecret(b))throw new Error('Invalid causal hunk endpoints');
  const expected=await deriveCausalHunks(change,a,b);
  if(JSON.stringify(expected)!==JSON.stringify(units)||expected.some(u=>u.kind!=='hunk'))throw new Error('Causal hunk plan changed');
  const indices=expected.filter(u=>selected.has(u.id)).map(u=>u.hunkIndex!);
  if(!indices.length)return before;
  const patch=await createSelectiveRecoveryPlan(a,b);
  const result=applySelectiveRecoveryHunks(a,patch,indices);
  return Buffer.from(result,'utf8');
}

/**
 * Map selected observed changes to the endpoints of a three-way recovery.
 * The caller must validate the plan against fresh investigation evidence and
 * read both endpoint blobs from verified storage before using this result.
 */
export async function createCausalRecoveryTarget(change:RegressionChange,units:CausalChangeUnit[],
  removedIds:ReadonlySet<string>,before:Buffer|undefined,after:Buffer|undefined,
):Promise<{base:string|undefined;desired:string|undefined}> {
  const decode=(bytes:Buffer|undefined,expected:string|undefined):string|undefined=>{
    if(!bytes){if(expected)throw new Error('Missing causal recovery endpoint');return undefined;}
    if(!expected||!isSupportedText(bytes))throw new Error('Invalid causal recovery endpoint');
    const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
    if(hashContent(text)!==expected||containsLikelySecret(text))throw new Error('Invalid causal recovery endpoint');
    return text;
  };
  const original=decode(before,change.beforeHash),base=decode(after,change.afterHash);
  if(!units.length||!removedIds.size||units.some(unit=>unit.changeId!==change.id||unit.path!==change.path)||
    [...removedIds].some(id=>!units.some(unit=>unit.id===id)))throw new Error('Invalid causal recovery selection');
  if(units.length===1&&units[0]!.kind==='file'&&units[0]!.id===change.id)return {base,desired:original};
  if(!before||!after||units.some(unit=>unit.kind!=='hunk'))throw new Error('Invalid causal hunk recovery');
  const kept=new Set(units.filter(unit=>!removedIds.has(unit.id)).map(unit=>unit.id));
  const desired=await applyCausalHunks(change,before,after,units,kept);
  return {base,desired:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(desired)};
}
