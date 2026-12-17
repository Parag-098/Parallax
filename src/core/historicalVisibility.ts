import { createHistoricalPathVisibility } from './historicalPathAccess';
import { HistoryEvent } from './model';
import { HistoryStore } from './store';

/** Return only event references whose visible origin is established by the original history. */
export async function visibleHistoricalEventIds(store:HistoryStore,sessionId:string,candidates:readonly HistoryEvent[],
 patterns:string[],rootPrefixes:string[],isCancelled:()=>boolean=()=>false,loadedEvents?:readonly HistoryEvent[]):Promise<Set<string>>{
 if(!candidates.length)return new Set();
 const through=Math.max(...candidates.map(event=>event.sequence));
 if(!Number.isSafeInteger(through)||through<2||through>5000)throw new Error('Original history prefix exceeds the provenance limit');
 const windows=createHistoricalPathVisibility(patterns,rootPrefixes,'win32'),mac=createHistoricalPathVisibility(patterns,rootPrefixes,'darwin');
 const visible=(name:string)=>windows(name)&&mac(name)&&(rootPrefixes.length>0||!/^@[a-f0-9]{12}\//i.test(name));
 const events=loadedEvents?loadedEvents.filter(event=>event.sequence<=through):await store.eventsBetween(sessionId,0,through,5000);
 if(events.length!==through||events[0]?.kind!=='session-start'||events[1]?.kind!=='workspace-baseline'||
  events.some((event,index)=>event.sequence!==index+1||event.workspaceId!==store.workspaceId||event.sessionId!==sessionId))
  throw new Error('Original history prefix is unavailable');
 const baseline=await store.getSnapshotAt(sessionId,2,8*1024*1024,5000);
 if(!baseline)throw new Error('Original baseline is unavailable');
 const state=new Map<string,boolean>();
 for(const name of Object.keys(baseline.snapshot.files))state.set(name,visible(name));
 const ids=new Set(candidates.map(event=>event.id)),result=new Set<string>();
 for(const event of events.slice(2)){
  if(isCancelled())throw new Error('Provenance review cancelled');
  if(!event.path)continue;
  const name=event.path,allowed=visible(name),prior=state.get(name);
  if(event.kind==='rename'){
   if(!event.oldPath)throw new Error('Incomplete rename provenance');
   const origin=state.get(event.oldPath)===true&&visible(event.oldPath);
   state.delete(event.oldPath);state.set(name,origin&&allowed);
   if(origin&&allowed&&ids.has(event.id))result.add(event.id);
   continue;
  }
  if(event.kind==='delete'){
   if(prior&&allowed&&ids.has(event.id))result.add(event.id);
   state.delete(name);continue;
  }
  if(event.contentHash){
   const permitted=allowed&&(prior??event.kind==='create');
   state.set(name,permitted);
   if(permitted&&ids.has(event.id))result.add(event.id);
  }else if(prior&&allowed&&ids.has(event.id)&&event.kind==='save')result.add(event.id);
  if(state.size>10000)throw new Error('Historical provenance exceeds its file limit');
 }
 return result;
}
