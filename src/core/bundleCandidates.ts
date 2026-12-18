import { memoryEventKey, visibleMemoryEventKeys } from './developmentMemoryEvidence';
import { createHistoricalPathVisibility } from './historicalPathAccess';
import { HistoryStore } from './store';

/** Return only policy-visible, provenance-established file versions for the export picker. */
export async function bundleCandidates(history:HistoryStore,sessionId:string,patterns:string[],rootPrefixes:string[],
 cancelled:()=>boolean=()=>false,singleRoot=false){
 const visible=createHistoricalPathVisibility(patterns,rootPrefixes),seen=new Set<string>();
 const latest=(await history.eventPage(sessionId,Number.MAX_SAFE_INTEGER,1))[0]?.sequence??0;
 const page=latest>5000?await history.eventsBetween(sessionId,0,5000,5000):
  await history.eventPage(sessionId,Number.MAX_SAFE_INTEGER,1000);
 const candidates=page.sort((a,b)=>b.sequence-a.sequence).filter(event=>{
  if(event.workspaceId!==history.workspaceId||event.sessionId!==sessionId||!event.path||!visible(event.path)||
   event.oldPath&&!visible(event.oldPath)||seen.has(event.path)||!['create','modify','save'].includes(event.kind))return false;
  seen.add(event.path);return true;
 }).slice(0,100);
 const permitted=await visibleMemoryEventKeys(history,candidates.map(event=>({kind:'event',sessionId,sequence:event.sequence,eventId:event.id})),
  patterns,rootPrefixes,cancelled,singleRoot);
 if(cancelled())throw new Error('Bundle selection cancelled');
 return candidates.filter(event=>permitted.has(memoryEventKey({kind:'event',sessionId,sequence:event.sequence,eventId:event.id})));
}
