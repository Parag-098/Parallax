import { VerificationRunSummary } from './verification';

export interface ExperimentPerformanceComparison {
 profileId:string;beforeMs?:number;afterMs?:number;deltaPercent?:number;
 status:'comparable'|'missing'|'inconclusive'|'different-profile';
}
export function parseExperimentPerformanceProfiles(value:unknown):string[]{
 if(value===undefined)return [];
 if(!Array.isArray(value)||value.length>20||value.some(id=>typeof id!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(id))||
  new Set(value).size!==value.length)throw new Error('Invalid experiment performance profiles');
 return value as string[];
}

/** Compare elapsed process time from the latest recorded run of each configured profile. */
export function compareExperimentPerformance(ids:readonly string[],before:readonly VerificationRunSummary[],after:readonly VerificationRunSummary[]):ExperimentPerformanceComparison[]{
 const latest=(runs:readonly VerificationRunSummary[],id:string)=>runs.filter(run=>run.profileId===id).sort((a,b)=>b.startedAt-a.startedAt)[0];
 return ids.map(profileId=>{
  const a=latest(before,profileId),b=latest(after,profileId);
  if(!a||!b)return {profileId,status:'missing'};
  if(!a.profileFingerprint||!b.profileFingerprint||a.profileFingerprint!==b.profileFingerprint)return {profileId,status:'different-profile'};
  if(a.status!=='passed-same-endpoints'||b.status!=='passed-same-endpoints'||
   a.durationMs===undefined||b.durationMs===undefined||a.durationMs<=0)return {profileId,status:'inconclusive'};
  return {profileId,status:'comparable',beforeMs:a.durationMs,afterMs:b.durationMs,deltaPercent:(b.durationMs-a.durationMs)/a.durationMs*100};
 });
}
