import { createHistoricalPathVisibility } from './historicalPathAccess';
import { HistoryEvent } from './model';
import { HistoryStore } from './store';

/** Return only event references whose visible origin is established by the original history. */
export async function visibleHistoricalEventIds(store:HistoryStore,sessionId:string,candidates:readonly HistoryEvent[],
 patterns:string[],rootPrefixes:string[],isCancelled:()=>boolean=()=>false,loadedEvents?:readonly HistoryEvent[],
 verifiedPrevious?:Map<string,string>,verifiedCreates?:Set<string>,observedCreates?:Set<string>,
 pathAllowed?:(name:string)=>boolean):Promise<Set<string>>{
 if(!candidates.length)return new Set();
 const through=Math.max(...candidates.map(event=>event.sequence));
 if(!Number.isSafeInteger(through)||through<2||through>5000)throw new Error('Original history prefix exceeds the provenance limit');
 const windows=createHistoricalPathVisibility(patterns,rootPrefixes,'win32'),mac=createHistoricalPathVisibility(patterns,rootPrefixes,'darwin');
 // An unscoped root-shaped path is ambiguous unless a trusted caller explicitly permits it.
 const visible=(name:string)=>windows(name)&&mac(name)&&
  (rootPrefixes.length>0||!/^@[a-f0-9]{12}\//i.test(name)||pathAllowed?.(name)===true)&&(!pathAllowed||pathAllowed(name));
 const events=loadedEvents?loadedEvents.filter(event=>event.sequence<=through):await store.eventsBetween(sessionId,0,through,5000);
 if(events.length!==through||events[0]?.kind!=='session-start'||events[1]?.kind!=='workspace-baseline'||
  events.some((event,index)=>event.sequence!==index+1||event.workspaceId!==store.workspaceId||event.sessionId!==sessionId))
  throw new Error('Original history prefix is unavailable');
 const eventIds=new Set<string>();
 for(const event of events){
  if(typeof event.id!=='string'||!event.id||eventIds.has(event.id))throw new Error('Original history contains duplicate or invalid event identity');
  eventIds.add(event.id);
 }
 const candidatesById=new Map<string,HistoryEvent>();
 for(const candidate of candidates){
  const original=events[candidate.sequence-1];
  if(candidatesById.has(candidate.id)||!original||original.id!==candidate.id||original.workspaceId!==candidate.workspaceId||
   original.sessionId!==candidate.sessionId||original.kind!==candidate.kind||original.path!==candidate.path||
   original.oldPath!==candidate.oldPath||original.contentHash!==candidate.contentHash||original.previousHash!==candidate.previousHash)
   throw new Error('Historical candidate does not match the original event');
  candidatesById.set(candidate.id,candidate);
 }
 const baseline=await store.getSnapshotAt(sessionId,2,8*1024*1024,5000);
 if(!baseline)throw new Error('Original baseline is unavailable');
 const state=new Map<string,boolean>(),hashes=new Map<string,string>(),absent=new Set<string>();
 for(const [name,hash] of Object.entries(baseline.snapshot.files)){state.set(name,visible(name));if(visible(name))hashes.set(name,hash);}
 const ids=new Set(candidatesById.keys()),result=new Set<string>();
 for(const event of events.slice(2)){
  if(isCancelled())throw new Error('Provenance review cancelled');
  // Metadata events cannot establish or replace a file's content lineage.
  if(!['create','modify','save','rename','delete'].includes(event.kind))continue;
  if(event.kind!=='rename'&&event.oldPath!==undefined)throw new Error('Unexpected old path in file provenance');
  if(!event.path)continue;
  const name=event.path,allowed=visible(name),prior=state.get(name);
  if(event.kind==='rename'){
   if(!event.oldPath)throw new Error('Incomplete rename provenance');
   const origin=state.get(event.oldPath)===true&&visible(event.oldPath);
   const hash=hashes.get(event.oldPath);hashes.delete(event.oldPath);hashes.delete(name);
   if(origin&&allowed&&hash)hashes.set(name,hash);
   absent.add(event.oldPath);absent.delete(name);
   state.delete(event.oldPath);state.set(name,origin&&allowed);
   if(origin&&allowed&&ids.has(event.id))result.add(event.id);
   continue;
  }
  if(event.kind==='delete'){
   if(prior&&allowed&&ids.has(event.id))result.add(event.id);
   state.delete(name);hashes.delete(name);absent.add(name);continue;
  }
  if(event.contentHash){
   const permitted=allowed&&(prior??event.kind==='create');
   if(permitted&&event.kind==='create'&&!event.previousHash&&!state.has(name)&&ids.has(event.id)){
    observedCreates?.add(event.id);
    // Baseline inventories can omit paths excluded at recording time.
    if(absent.has(name))verifiedCreates?.add(event.id);
   }
   if(permitted&&ids.has(event.id)&&event.previousHash&&hashes.get(name)===event.previousHash)
    verifiedPrevious?.set(event.id,event.previousHash);
   if(permitted)hashes.set(name,event.contentHash);else hashes.delete(name);
   state.set(name,permitted);
   absent.delete(name);
   if(permitted&&ids.has(event.id))result.add(event.id);
  }else{
   // A file observation without content cannot preserve the prior version.
   state.set(name,false);hashes.delete(name);absent.delete(name);
  }
  if(state.size>10000)throw new Error('Historical provenance exceeds its file limit');
 }
 return result;
}
