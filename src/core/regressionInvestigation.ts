import { hashContent } from './content';
import { isRestorePathExcluded } from './excludes';
import { assertSafeRestorePath, restorePathKey } from './pathSafety';
import { reconstructWorkspaceAt } from './reconstruct';
import { HistoryStore } from './store';
import { canonicalManifestFingerprint, VerificationHistoryLink, VerificationRunSummary, VerificationStore } from './verification';
import type { RegressionChange, RegressionInvestigation } from './workflowViewTypes';
export type { RegressionChange, RegressionInvestigation } from './workflowViewTypes';

/** Derive the same stable change identities for live and archived endpoint evidence. */
export function compareRegressionReferences(workspaceId:string,sessionId:string,passingSequence:number,failingSequence:number,
  before:ReadonlyMap<string,string>,after:ReadonlyMap<string,string>,patterns:string[]):{changes:RegressionChange[];excludedChanges:number}{
  const changes:RegressionChange[]=[];let excludedChanges=0;
  for(const name of [...new Set([...before.keys(),...after.keys()])].sort()){
    const a=before.get(name),b=after.get(name);if(a===b)continue;
    if(isRestorePathExcluded(name,patterns)){excludedChanges++;continue;}
    if(changes.length>=500)throw new Error('Regression investigation exceeds the 500-change limit');
    const id=hashContent(JSON.stringify([workspaceId,sessionId,passingSequence,failingSequence,name,a??null,b??null]));
    changes.push({id,path:name,kind:a===undefined?'added':b===undefined?'removed':'modified',
      ...(a?{beforeHash:a}:{}),...(b?{afterHash:b}:{})});
  }
  return {changes,excludedChanges};
}
export function regressionReferenceFingerprint(passingRunId:string,failingRunId:string,before:string,after:string,
  changes:RegressionChange[],excludedChanges:number):string{
  return hashContent(JSON.stringify([passingRunId,failingRunId,before,after,changes,excludedChanges]));
}

/** Compare two linked verification endpoints. Differences are observations, not causes. */
export async function buildRegressionInvestigation(history:HistoryStore,verification:VerificationStore,
  failingRunId:string,patterns:string[]):Promise<RegressionInvestigation>{
  if(history.workspaceId!==verification.workspaceId)throw new Error('Verification belongs to another workspace');
  const [runs,links]=await Promise.all([verification.runs(),verification.historyLinks()]);
  const byRun=new Map<string,VerificationHistoryLink[]>();
  for(const link of links){const group=byRun.get(link.runId)??[];group.push(link);byRun.set(link.runId,group);}
  const endpoint=(run:VerificationRunSummary):VerificationHistoryLink|undefined=>{
    const pair=byRun.get(run.runId),before=pair?.find(link=>link.phase==='before'),after=pair?.find(link=>link.phase==='after');
    if(!run.sessionId||run.workspaceId!==history.workspaceId||run.stateRelation!=='exact'||!run.before.complete||
      !run.after?.complete||run.before.omitted!==0||run.after.omitted!==0||!before||!after||
      before.rootCount!==1||after.rootCount!==1||before.sessionId!==run.sessionId||after.sessionId!==run.sessionId||
      before.sequence>after.sequence||before.fingerprint!==run.before.fingerprint||after.fingerprint!==run.after.fingerprint||
      before.fingerprint!==after.fingerprint)return undefined;
    return after;
  };
  const failure=runs.find(run=>run.runId===failingRunId);
  if(!failure||failure.status!=='failed')throw new Error('Select a failed verification with complete matching endpoints');
  const failed=endpoint(failure);if(!failed)throw new Error('The failed verification has no complete single-root history link');
  const passing=runs.filter(run=>run.profileId===failure.profileId&&run.status==='passed-same-endpoints'&&
    run.endedAt!==undefined&&run.endedAt<=failure.startedAt&&run.sessionId===failure.sessionId)
    .map(run=>({run,link:endpoint(run)})).filter((item):item is {run:VerificationRunSummary;link:VerificationHistoryLink}=>
      !!item.link&&item.link.sequence<=failed.sequence).sort((a,b)=>
        Number(!!failure.profileFingerprint&&b.run.profileFingerprint===failure.profileFingerprint)-Number(!!failure.profileFingerprint&&a.run.profileFingerprint===failure.profileFingerprint)||
        (b.run.endedAt??0)-(a.run.endedAt??0))[0];
  if(!passing)throw new Error('No earlier passing verification with matching profile and linked session is available');
  const session=await history.getSession(failed.sessionId);
  if(!session||session.workspaceId!==history.workspaceId)throw new Error('The linked history session is unavailable');
  const read=async(sequence:number,expected:string,count:number):Promise<Map<string,string>>=>{
    const refs=await reconstructWorkspaceAt(history,failed.sessionId,sequence,{
      validateRestorePaths:true,shouldReadContent:()=>false,maxFiles:5000,maxSnapshotBytes:8*1024*1024,maxEvents:5000,
    });
    if(refs.size!==count||canonicalManifestFingerprint(Object.fromEntries(refs))!==expected)
      throw new Error('Reconstructed history does not match the verified endpoint');
    const aliases=new Set<string>();
    for(const name of refs.keys()){
      assertSafeRestorePath(name);
      if(/^@[a-f0-9]{12}\//i.test(name))throw new Error('Regression investigation requires a single workspace root');
      const key=restorePathKey(name);if(aliases.has(key))throw new Error('Historical paths alias on this filesystem');aliases.add(key);
    }
    return refs;
  };
  const before=await read(passing.link.sequence,passing.link.fingerprint,passing.run.after!.files);
  const after=await read(failed.sequence,failed.fingerprint,failure.after!.files);
  const {changes,excludedChanges}=compareRegressionReferences(history.workspaceId,failed.sessionId,passing.link.sequence,failed.sequence,before,after,patterns);
  const fingerprint=regressionReferenceFingerprint(passing.run.runId,failure.runId,passing.link.fingerprint,failed.fingerprint,changes,excludedChanges);
  const profileMatch=!failure.profileFingerprint||!passing.run.profileFingerprint?'unknown':failure.profileFingerprint===passing.run.profileFingerprint?'same':'different';
  return {schemaVersion:1,fingerprint,sessionId:failed.sessionId,profileId:failure.profileId,profileMatch,passingRunId:passing.run.runId,
    failingRunId:failure.runId,passingSequence:passing.link.sequence,failingSequence:failed.sequence,changes,excludedChanges};
}
