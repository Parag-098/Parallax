import { createHistoricalPathVisibility } from './historicalPathAccess';
import { HistoryStore } from './store';

export interface HistoricalPoint {sessionId:string;sequence:number;}
export interface HistoricalStateComparison {
 changes:{path:string;kind:'added'|'modified'|'removed'}[];
 counts:{added:number;modified:number;removed:number};
 omitted:number;truncated:boolean;
}

/** Compare visible, provenance-established file references across recorded sessions. */
export async function compareHistoricalStates(history:HistoryStore,a:HistoricalPoint,b:HistoricalPoint,
 policy:{patterns:string[];rootPrefixes:string[];rejectUnscopedRoots?:boolean},isCancelled:()=>boolean=()=>false):Promise<HistoricalStateComparison>{
 const win=createHistoricalPathVisibility(policy.patterns,policy.rootPrefixes,'win32');
 const mac=createHistoricalPathVisibility(policy.patterns,policy.rootPrefixes,'darwin');
 const visible=(name:string)=>!(policy.rejectUnscopedRoots&&!policy.rootPrefixes.length&&/^@[a-f0-9]{12}\//i.test(name))&&win(name)&&mac(name);
 const check=()=>{if(isCancelled())throw new Error('Historical comparison cancelled');};
 const replay=async(point:HistoricalPoint)=>{
  check();
  if(!/^[\w-]{1,128}$/.test(point.sessionId)||!Number.isSafeInteger(point.sequence)||point.sequence<2||point.sequence>5000)
   throw new Error('Historical comparison requires a sequence from 2 to 5,000');
  const events=await history.eventsBetween(point.sessionId,0,point.sequence,5000);
  if(events.length!==point.sequence||events[0]?.kind!=='session-start'||events[1]?.kind!=='workspace-baseline'||
    events.some((event,index)=>event.sequence!==index+1||event.sessionId!==point.sessionId||event.workspaceId!==history.workspaceId))
   throw new Error('The original history prefix is unavailable');
  let baseline;
  for await(const snapshot of history.snapshotCandidates(point.sessionId,2,8*1024*1024,2,5000)){
   check();if(snapshot.sequence===2&&snapshot.inventoryComplete&&!snapshot.omissionsTruncated){baseline=snapshot;break;}
  }
  if(!baseline)throw new Error('A complete original baseline is required for comparison');
  const files=new Map<string,string>(),blocked=new Set<string>((baseline.omittedPaths??[]).filter(visible));
  const isBlocked=(name:string)=>[...blocked].some(prefix=>name===prefix||name.startsWith(prefix+'/'));
  const validHash=(hash:string)=>/^[a-f0-9]{64}$/.test(hash);
  for(const [name,hash] of Object.entries(baseline.files)){
   check();if(!validHash(hash))throw new Error('Invalid historical content reference');
   if(visible(name)&&!isBlocked(name))files.set(name,hash);
  }
  for(const event of events.slice(2)){
   check();const name=event.path;
   if(event.kind==='rename'){
    if(!name||!event.oldPath)throw new Error('Incomplete historical rename');
    const old=event.oldPath,hash=visible(old)?files.get(old):undefined;
    files.delete(old);files.delete(name);
    if(visible(name)){if(hash&&!isBlocked(name))files.set(name,hash);else blocked.add(name);}
   }else if(name&&visible(name)){
    if(event.kind==='delete'){files.delete(name);}
    else if(event.contentHash){
     if(!validHash(event.contentHash))throw new Error('Invalid historical content reference');
     if(!isBlocked(name)&&(event.kind==='create'||files.has(name)))files.set(name,event.contentHash);
     else blocked.add(name);
    }
   }
   if(files.size+blocked.size>10000)throw new Error('Historical comparison exceeds its file limit');
  }
  return {files,blocked};
 };
 const left=await replay(a),right=await replay(b),blocked=new Set([...left.blocked,...right.blocked]);
 const counts={added:0,modified:0,removed:0},changes:HistoricalStateComparison['changes']=[];
 for(const name of [...new Set([...left.files.keys(),...right.files.keys()])].sort()){
  check();if([...blocked].some(prefix=>name===prefix||name.startsWith(prefix+'/')))continue;
  const before=left.files.get(name),after=right.files.get(name);
  if(before===after)continue;
  const kind=before===undefined?'added':after===undefined?'removed':'modified';counts[kind]++;
  if(changes.length<200)changes.push({path:name,kind});
 }
 return {counts,changes,omitted:blocked.size,truncated:counts.added+counts.modified+counts.removed>changes.length};
}
