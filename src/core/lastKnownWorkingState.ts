import { VerificationRunSummary } from './verification';

export interface LastKnownWorkingState {
 profileId:string;
 run:VerificationRunSummary;
 fingerprint:string;
 verifiedAt:number;
}

export type LastKnownWorkingStateComparison='matches'|'stale'|'inconclusive';
export type VerificationManifestChangeKind='added'|'removed'|'modified';
export interface VerificationManifestPathChange {path:string;kind:VerificationManifestChangeKind;}
export interface VerificationManifestPathDiff {counts:{added:number;removed:number;modified:number};changes:VerificationManifestPathChange[];truncated:boolean;}

const MAX_PATH_DIFF_PREVIEW=100;

/** Returns the newest complete passing endpoint state for one verification profile. */
export function latestPassingState(runs:readonly VerificationRunSummary[],profileId:string):LastKnownWorkingState|undefined{
 const run=runs.filter(item=>item.profileId===profileId&&item.result==='passed'&&item.status==='passed-same-endpoints'&&item.stateRelation==='exact'&&item.after?.complete&&item.endedAt!==undefined)
  .sort((a,b)=>b.endedAt!-a.endedAt!||b.startedAt-a.startedAt||(a.runId<b.runId?-1:a.runId>b.runId?1:0))[0];
 if(!run?.after||run.endedAt===undefined)return undefined;
 return{profileId,run,fingerprint:run.after.fingerprint,verifiedAt:run.endedAt};
}

/** Compares the current bounded eligible-file manifest with the saved endpoint fingerprint. */
export function compareWithLastKnownWorkingState(state:LastKnownWorkingState,current:{fingerprint:string;complete:boolean}):LastKnownWorkingStateComparison{
 if(!current.complete||!state.run.after?.complete)return'inconclusive';
 return current.fingerprint===state.fingerprint?'matches':'stale';
}

/** Compares bounded, verified path/hash manifests and returns a deterministic display prefix. */
export function compareVerificationManifestPaths(reference:Readonly<Record<string,string>>,current:Readonly<Record<string,string>>,maxChanges=MAX_PATH_DIFF_PREVIEW):VerificationManifestPathDiff{
 if(!Number.isSafeInteger(maxChanges)||maxChanges<1||maxChanges>MAX_PATH_DIFF_PREVIEW)throw new Error(`Path-diff preview must be between 1 and ${MAX_PATH_DIFF_PREVIEW}`);
 const counts={added:0,removed:0,modified:0},changes:VerificationManifestPathChange[]=[];
 for(const path of [...new Set([...Object.keys(reference),...Object.keys(current)])].sort((left,right)=>left<right?-1:left>right?1:0)){
  const before=reference[path],after=current[path];let kind:VerificationManifestChangeKind|undefined;
  if(before===undefined&&after!==undefined)kind='added';else if(before!==undefined&&after===undefined)kind='removed';else if(before!==after)kind='modified';
  if(!kind)continue;counts[kind]++;if(changes.length<maxChanges)changes.push({path,kind});
 }
 return{counts,changes,truncated:changes.length<counts.added+counts.removed+counts.modified};
}
