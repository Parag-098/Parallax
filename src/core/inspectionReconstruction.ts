import { createHistoricalPathVisibility } from './historicalPathAccess';
import { HistoryStore } from './store';

/**
 * Inspection must not follow content through an excluded rename endpoint.
 * Only the initial baseline can anchor this replay: later snapshots do not
 * retain the provenance needed to make that decision.
 */
export async function reconstructInspectionFile(store:HistoryStore,sessionId:string,target:number,file:string,
  policy:{patterns:string[];rootPrefixes:string[];singleRoot?:boolean},maxContentBytes=2*1024*1024):Promise<string|undefined>{
  if(!Number.isSafeInteger(target)||target<0||!Number.isSafeInteger(maxContentBytes)||maxContentBytes<1||maxContentBytes>2*1024*1024||!Array.isArray(policy.patterns)||!Array.isArray(policy.rootPrefixes))
    throw new Error('Invalid inspection target');
  const windows=createHistoricalPathVisibility(policy.patterns,policy.rootPrefixes,'win32');
  const mac=createHistoricalPathVisibility(policy.patterns,policy.rootPrefixes,'darwin');
  const visible=(name:string):boolean=>windows(name)&&mac(name)&&
    (policy.rootPrefixes.length>0||policy.singleRoot===true||!/^@[a-f0-9]{12}\//i.test(name));
  if(!visible(file))throw new Error('Historical path is excluded');
  const events=await store.eventsBetween(sessionId,0,target,5000);
  let expected=1;
  for(const event of events){
    if(event.workspaceId!==store.workspaceId||event.sessionId!==sessionId||event.sequence!==expected++)
      throw new Error('Inspection history is incomplete or belongs to another workspace');
  }
  if(expected!==target+1)throw new Error('Inspection history is incomplete');
  const state=new Map<string,string>(),blocked=new Set<string>();let start=0;
  const baselineSequence=events[0]?.kind==='workspace-baseline'?1:
    events[0]?.kind==='session-start'&&events[1]?.kind==='workspace-baseline'?2:undefined;
  if(baselineSequence!==undefined&&target>=baselineSequence){
    for await(const snapshot of store.snapshotCandidates(sessionId,baselineSequence,8*1024*1024,2,5000)){
      if(snapshot.sequence!==baselineSequence)continue;
      for(const [name,hash] of Object.entries(snapshot.files)){
        if(!/^[a-f0-9]{64}$/.test(hash))throw new Error('Invalid baseline content reference');
        if(visible(name))state.set(name,hash);
      }
      start=baselineSequence;break;
    }
  }
  for(const event of events){
    if(event.sequence<=start)continue;
    if(event.kind==='rename'&&event.oldPath&&event.path){
      const hash=visible(event.oldPath)?state.get(event.oldPath):undefined;
      state.delete(event.oldPath);state.delete(event.path);blocked.delete(event.oldPath);blocked.delete(event.path);
      if(hash&&visible(event.path))state.set(event.path,hash);
      else if(visible(event.path))blocked.add(event.path);
      continue;
    }
    if(!event.path||!visible(event.path))continue;
    if(event.kind==='delete'){state.delete(event.path);blocked.delete(event.path);}
    else if(event.contentHash){
      if(!/^[a-f0-9]{64}$/.test(event.contentHash))throw new Error('Invalid historical content reference');
      // A modification cannot establish a new visible origin after a rename
      // crossed an exclusion, or when the original file was never captured.
      if(!blocked.has(event.path)&&(event.kind==='create'||state.has(event.path)))state.set(event.path,event.contentHash);
    }
    if(state.size>10000)throw new Error('Inspection history exceeds its file limit');
  }
  const hash=state.get(file);if(!hash)return undefined;
  const result=await store.getContentBounded(hash,maxContentBytes);
  if('tooLarge'in result)throw new Error('Historical content exceeds its size limit');
  return result.text;
}
