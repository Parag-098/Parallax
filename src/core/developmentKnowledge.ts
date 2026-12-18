import { MemoryEvidence } from './developmentMemory';
import { memoryEventKey, visibleMemoryEventKeys } from './developmentMemoryEvidence';
import { checkpointMatchesEvent } from './checkpointEvidence';
import { visibleHistoricalEventIds } from './historicalVisibility';
import { HistoryEvent } from './model';
import { containsLikelySecret } from './secretDetection';
import { HistoryStore } from './store';
import { VerificationRunSummary, VerificationStore } from './verification';

export interface KnowledgeObservation {
 kind:'file-change'|'checkpoint'|'verification';
 timestamp:number;
 text:string;
 evidence:MemoryEvidence;
}
export interface DevelopmentKnowledge {
 sessionId:string;
 observations:KnowledgeObservation[];
 incomplete:boolean;
}

/** Derive bounded, factual observations. No source text or inferred decisions are stored. */
export async function deriveDevelopmentKnowledge(history:HistoryStore,verification:VerificationStore,
 sessionId:string,patterns:string[],rootPrefixes:string[],isCancelled:()=>boolean=()=>false,
 preparedRuns?:readonly VerificationRunSummary[],singleRoot=false):Promise<DevelopmentKnowledge>{
 if(history.workspaceId!==verification.workspaceId)throw new Error('Knowledge sources belong to different workspaces');
 const session=await history.getSession(sessionId);
 if(!session||session.workspaceId!==history.workspaceId)throw new Error('History session is unavailable');
 const result:DevelopmentKnowledge={sessionId,observations:[],incomplete:false};
 const check=()=>{if(isCancelled())throw new Error('Knowledge summary cancelled');};
 const events:HistoryEvent[]=[];let before=Number.MAX_SAFE_INTEGER;
 while(events.length<5000){
  check();const size=Math.min(500,5000-events.length),page=await history.eventPage(sessionId,before,size);
  for(const event of [...page].reverse()){
   if(event.workspaceId!==history.workspaceId||event.sessionId!==sessionId||event.sequence>=before)throw new Error('Invalid knowledge evidence');
   before=event.sequence;events.push(event);
  }
  if(page.length<size)break;
 }
 if(before>1)result.incomplete=true;
 const fileCandidates=events.filter(event=>['create','modify','save','delete','rename'].includes(event.kind)).slice(0,100);
 let visible=new Set<string>();
 if(fileCandidates.length){
  try{visible=await visibleHistoricalEventIds(history,sessionId,fileCandidates,patterns,rootPrefixes,isCancelled,
   undefined,undefined,undefined,undefined,singleRoot?()=>true:undefined);}
  catch{check();result.incomplete=true;}
 }
 const fileEvidence:Extract<MemoryEvidence,{kind:'event'}>[]=[];
 for(const event of fileCandidates)if(visible.has(event.id)&&event.path&&event.contentHash&&['create','modify','save'].includes(event.kind))
  fileEvidence.push({kind:'event',sessionId,sequence:event.sequence,eventId:event.id,file:{path:event.path,contentHash:event.contentHash}});
 const verifiedFiles=await visibleMemoryEventKeys(history,fileEvidence,patterns,rootPrefixes,isCancelled,singleRoot);
 const fileById=new Map(fileEvidence.filter(e=>verifiedFiles.has(memoryEventKey(e))).map(e=>[e.eventId,e]));
 for(const event of fileCandidates){
  check();
  if(!visible.has(event.id)||!event.path||event.path.length>800||containsLikelySecret(event.path)){result.incomplete=true;continue;}
  result.observations.push({kind:'file-change',timestamp:event.timestamp,
   text:`${event.kind[0]!.toUpperCase()+event.kind.slice(1)} observed for ${event.path}.`,
   evidence:fileById.get(event.id)??{kind:'event',sessionId,sequence:event.sequence,eventId:event.id}});
  if(result.observations.filter(item=>item.kind==='file-change').length>=20)break;
 }
 const checkpoints=events.filter(event=>event.kind==='checkpoint'&&event.sequence>=3&&event.sequence<=5000);
 if(events.some(event=>event.kind==='checkpoint'&&(event.sequence<3||event.sequence>5000)))result.incomplete=true;
 let checkpointRecords:Awaited<ReturnType<HistoryStore['checkpointsPage']>>['items']=[];
 if(checkpoints.some(event=>event.name))try{
  const readOnly=new HistoryStore(history.storageDirectory,history.workspaceId,true);
  const page=await readOnly.checkpointsPage(1000,undefined,isCancelled);checkpointRecords=page.items;
  if(page.hasMore||!page.complete)result.incomplete=true;
 }catch{check();result.incomplete=true;}
 for(const event of checkpoints.slice(0,10)){
  const matches=checkpointRecords.filter(c=>checkpointMatchesEvent(c,event));
  result.observations.push({kind:'checkpoint',timestamp:event.timestamp,text:`Checkpoint recorded at event #${event.sequence}.`,
   evidence:{kind:'event',sessionId,sequence:event.sequence,eventId:event.id,...(matches.length===1?{checkpointId:matches[0]!.id}:{})}});
 }
 if(checkpoints.length>10||fileCandidates.length>20)result.incomplete=true;
 check();const runs=(preparedRuns??await verification.runs()).filter(run=>run.workspaceId===history.workspaceId&&run.sessionId===sessionId);
 for(const run of runs.slice(0,20)){
  check();const profile=containsLikelySecret(run.profileId)?'verification profile':run.profileId;
  result.observations.push({kind:'verification',timestamp:run.startedAt,
   text:`Verification ${profile}: ${run.status}.`,evidence:{kind:'verification',runId:run.runId}});
 }
 if(runs.length>20)result.incomplete=true;
 result.observations.sort((a,b)=>b.timestamp-a.timestamp||a.kind.localeCompare(b.kind));
 return result;
}

/** Review the ten newest sessions with a shared verification read and bounded output. */
export async function deriveProjectKnowledge(history:HistoryStore,verification:VerificationStore,patterns:string[],
 rootPrefixes:string[],isCancelled:()=>boolean=()=>false,singleRoot=false){
 if(history.workspaceId!==verification.workspaceId)throw new Error('Knowledge sources belong to different workspaces');
 const check=()=>{if(isCancelled())throw new Error('Knowledge summary cancelled');};
 check();const page=await history.sessionsPage(10,undefined,isCancelled),runs=await verification.runs();
 const observations:KnowledgeObservation[]=[];let incomplete=page.hasMore||!page.complete,sessionsReviewed=0;
 for(const session of page.items){
  check();try{
   const knowledge=await deriveDevelopmentKnowledge(history,verification,session.id,patterns,rootPrefixes,isCancelled,runs,singleRoot);
   sessionsReviewed++;incomplete||=knowledge.incomplete;observations.push(...knowledge.observations);
  }catch{check();incomplete=true;}
 }
 check();observations.sort((a,b)=>b.timestamp-a.timestamp||a.kind.localeCompare(b.kind));
 if(observations.length>100){observations.length=100;incomplete=true;}
 return {sessionsReviewed,observations,incomplete};
}
