import { HistoryEvent, Snapshot } from './model';
import { HistoryStore } from './store';
import { assertSafeRestorePath } from './pathSafety';
import { SnapshotFileProjection } from './snapshotFileProjection';

async function* snapshotAnchors(store:HistoryStore,sessionId:string|undefined,target:number,maxSnapshotBytes?:number,maxFiles?:number,maxCandidates?:number):AsyncGenerator<Snapshot|undefined>{
 if(sessionId)for await(const snapshot of store.snapshotCandidates(sessionId,target,maxSnapshotBytes,maxCandidates,maxFiles))yield snapshot;
 yield undefined;
}

async function readHistoricalContent(store:HistoryStore,hash:string,context:string,maxBytes?:number):Promise<string>{
 try{if(maxBytes===undefined)return await store.getContent(hash);const result=await store.getContentBounded(hash,maxBytes);if('tooLarge'in result)throw new Error(`Historical content exceeds the ${maxBytes}-byte read limit`);return result.text;}
 catch(error){const detail=error instanceof Error?error.message:String(error);throw new Error(`${context} (content ${hash}): ${detail}`);}
}

export function replayContentReferences(events: HistoryEvent[], target: number, baseline: Record<string,string> = {}, afterSequence = 0): Map<string, string> {
 const state = new Map<string, string>(Object.entries(baseline));
 for (const event of events.filter(e => e.sequence > afterSequence && e.sequence <= target).sort((a, b) => a.sequence - b.sequence)) {
  if (event.kind === 'rename' && event.oldPath && event.path) { const hash = state.get(event.oldPath); if (hash) { state.delete(event.oldPath); state.set(event.path, hash); } continue; }
  if (!event.path) continue;
  if (event.kind === 'delete') state.delete(event.path);
  else if ((event.kind === 'create' || event.kind === 'modify' || event.kind === 'save') && event.contentHash) state.set(event.path, event.contentHash);
 }
 return state;
}

export async function reconstruct(store: HistoryStore, events: HistoryEvent[], target: number, requestedPath: string): Promise<string | undefined> {
 if (!Number.isSafeInteger(target) || target < 0 || requestedPath.startsWith('/') || requestedPath.includes('\\') || requestedPath.split('/').some(part => part === '..')) throw new Error('Invalid historical reconstruction target');
 if(events.some(event=>event.workspaceId!==store.workspaceId))throw new Error('Historical event belongs to another workspace or session');
 if(new Set(events.map(event=>event.sessionId)).size>1)throw new Error('Historical reconstruction requires events from exactly one session');
 const sessionId = events[0]?.sessionId;
 let lastError: unknown;
 for await (const snapshot of snapshotAnchors(store,sessionId,target)) {
  try {
   const state = new Map<string, string>(); const start = snapshot?.sequence ?? 0;
   if (snapshot) {
    for (const [file, hash] of Object.entries(snapshot.files)) {
     if (file.startsWith('/') || file.includes('\\') || file.split('/').some(part => part === '..')) throw new Error('Unsafe path in snapshot');
     if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error('Invalid content hash in snapshot'); state.set(file, hash);
    }
   }
   const after = events.filter(e => e.sequence > start && e.sequence <= target).sort((a, b) => a.sequence - b.sequence);
   if (!snapshot && events.length && events[0]!.sequence !== 1) throw new Error(`History before sequence ${events[0]!.sequence} is unavailable and no valid snapshot covers it`);
   let expected = start + 1;
   for (const event of after) {
    if (event.sequence !== expected) throw new Error(`Incomplete event history at sequence ${expected}`); expected++;
    if (event.kind === 'rename' && event.oldPath && event.path) { const hash = state.get(event.oldPath); if (hash) { state.delete(event.oldPath); state.set(event.path, hash); } continue; }
    if (!event.path) continue;
    if (event.kind === 'delete') state.delete(event.path); else if ((event.kind === 'create' || event.kind === 'modify' || event.kind === 'save') && event.contentHash) state.set(event.path, event.contentHash);
   }
   if (expected <= target) throw new Error(`Incomplete event history at sequence ${expected}`);
   const hash = state.get(requestedPath); return hash ? await readHistoricalContent(store,hash,`Could not reconstruct ${requestedPath} in session ${sessionId} at sequence ${target}`) : undefined;
  } catch (error) { lastError = error; }
 }
 throw lastError instanceof Error ? lastError : new Error('Historical reconstruction failed');
}

/** Indexed variant used by the extension host; event memory is bounded to the range after a snapshot. */
export async function reconstructAt(store:HistoryStore,sessionId:string,target:number,requestedPath:string,maxContentBytes?:number,limits?:{maxSnapshotBytes:number;maxSnapshotCandidates:number;maxFiles:number;maxEvents:number}):Promise<string|undefined>{
 if(!Number.isSafeInteger(target)||target<0||requestedPath.startsWith('/')||requestedPath.includes('\\')||requestedPath.split('/').some(part=>part==='..'))throw new Error('Invalid historical reconstruction target');
 let lastError:unknown,selectedTail:{sequence:number;events:HistoryEvent[]}|undefined;
 const select=async(sequence:number):Promise<ReadonlySet<string>>=>{
  const events=await store.eventsBetween(sessionId,sequence,target,limits?.maxEvents);selectedTail={sequence,events};
  const paths=new Set([requestedPath]);
  // A rename may move an existing destination or source into the requested path.
  // Retain every rename endpoint so replay preserves the full-manifest semantics.
  for(const event of events)if(event.kind==='rename'){if(event.path)paths.add(event.path);if(event.oldPath)paths.add(event.oldPath);}
  return paths;
 };
 async function* anchors(){
  yield* store.projectedSnapshotCandidates(sessionId,target,requestedPath,select,limits?.maxSnapshotBytes,limits?.maxSnapshotCandidates,limits?.maxFiles);
  yield undefined;
 }
 for await(const snapshot of anchors())try{
  const start=snapshot?.sequence??0,events=snapshot&&selectedTail?.sequence===start?selectedTail.events:await store.eventsBetween(sessionId,start,target,limits?.maxEvents);const newest=(await store.eventPage(sessionId,Number.MAX_SAFE_INTEGER,1))[0];
  if(newest&&(newest.workspaceId!==store.workspaceId||newest.sessionId!==sessionId))throw new Error('Historical event belongs to another workspace or session');if(!newest&&target>start)throw new Error(`History through sequence ${target} is unavailable`);
  if(target>Math.max(start,newest?.sequence??0))throw new Error(`History through sequence ${target} is unavailable`);
  // The projection has already validated the full snapshot fingerprint.
  const state=Object.fromEntries(snapshot?.files??[]) as Record<string,string>;
  for(const file in state)if(Object.prototype.hasOwnProperty.call(state,file)){const hash=state[file]!;if(file.startsWith('/')||file.includes('\\')||file.split('/').some(p=>p==='..')||!/^[a-f0-9]{64}$/.test(hash))throw new Error('Unsafe path or content reference in snapshot');}
  let expected=start+1;const first=await store.firstEvent(sessionId);if(first&&(first.workspaceId!==store.workspaceId||first.sessionId!==sessionId))throw new Error('Historical event belongs to another workspace or session');
  // Retention can remove the prefix only when a retained anchor snapshot covers it.
  if(!snapshot&&first&&first.sequence!==1)throw new Error(`History before sequence ${first.sequence} is unavailable and no valid snapshot covers it`);
  for(const event of events){if(event.workspaceId!==store.workspaceId||event.sessionId!==sessionId)throw new Error('Historical event belongs to another workspace or session');if(event.sequence!==expected++)throw new Error(`Incomplete event history at sequence ${expected-1}`);if(event.kind==='rename'&&event.oldPath&&event.path){if(Object.prototype.hasOwnProperty.call(state,event.oldPath)){const hash=state[event.oldPath]!;delete state[event.oldPath];Object.defineProperty(state,event.path,{value:hash,enumerable:true,writable:true,configurable:true});}continue;}if(!event.path)continue;if(event.kind==='delete')delete state[event.path];else if((event.kind==='create'||event.kind==='modify'||event.kind==='save')&&event.contentHash)Object.defineProperty(state,event.path,{value:event.contentHash,enumerable:true,writable:true,configurable:true});}
  if(target>start&&(!events.length||events.at(-1)!.sequence<target))throw new Error(`Incomplete event history at sequence ${(events.at(-1)?.sequence??start)+1}`);
  const hash=Object.prototype.hasOwnProperty.call(state,requestedPath)?state[requestedPath]:undefined;return hash?await readHistoricalContent(store,hash,`Could not reconstruct ${requestedPath} in session ${sessionId} at sequence ${target}`,maxContentBytes):undefined;
 }catch(error){lastError=error;}
 throw lastError instanceof Error?lastError:new Error('Historical reconstruction failed');
}

export async function reconstructWorkspaceReferences(store:HistoryStore,events:HistoryEvent[],target:number):Promise<Map<string,string>>{
 if(!Number.isSafeInteger(target)||target<0)throw new Error('Invalid historical reconstruction target');
 if(events.some(event=>event.workspaceId!==store.workspaceId))throw new Error('Historical event belongs to another workspace or session');
 if(new Set(events.map(e=>e.sessionId)).size>1)throw new Error('Historical reconstruction requires events from exactly one session');
 const sessionId=events[0]?.sessionId;if(!sessionId){if(target>0)throw new Error('Historical event history is unavailable');return new Map();}let lastError:unknown;
 for await(const snapshot of snapshotAnchors(store,sessionId,target))try{
  const state=new Map<string,string>(Object.entries(snapshot?.files??{}));const start=snapshot?.sequence??0;
  for(const [name,hash] of state)if(name.startsWith('/')||name.includes('\\')||name.split('/').some(p=>p==='..')||! /^[a-f0-9]{64}$/.test(hash))throw new Error('Unsafe or invalid path in snapshot');
  const tail=events.filter(e=>e.sequence>start&&e.sequence<=target).sort((a,b)=>a.sequence-b.sequence);if(!snapshot&&events.length&&events[0]!.sequence!==1)throw new Error('History before retained events is unavailable');let expected=start+1;
  for(const event of tail){if(event.workspaceId!==store.workspaceId||event.sessionId!==sessionId)throw new Error('Historical event belongs to another workspace or session');if(event.sequence!==expected++)throw new Error(`Incomplete event history at sequence ${expected-1}`);if(event.kind==='rename'&&event.path&&event.oldPath){const hash=state.get(event.oldPath);if(hash){state.delete(event.oldPath);state.set(event.path,hash);}continue;}if(!event.path)continue;if(event.kind==='delete')state.delete(event.path);else if((event.kind==='create'||event.kind==='modify'||event.kind==='save')&&event.contentHash)state.set(event.path,event.contentHash);}
  if(expected<=target)throw new Error(`Incomplete event history at sequence ${expected}`);
  for(const [file,hash] of state)await readHistoricalContent(store,hash,`Could not reconstruct workspace file ${file} in session ${sessionId} at sequence ${target}`);return state;
 }catch(error){lastError=error;}
 throw lastError instanceof Error?lastError:new Error('Workspace reconstruction failed');
}

export type WorkspaceAnchorMetadata=Pick<Snapshot,'sequence'|'inventoryComplete'|'omittedPaths'|'omissionsTruncated'>;
export interface WorkspaceReconstructionOptions { validateRestorePaths?:boolean; shouldReadContent?:(path:string)=>boolean; maxFiles?:number; maxSnapshotBytes?:number; maxEvents?:number; requireCompleteInventory?:boolean; onAnchor?:(snapshot:WorkspaceAnchorMetadata)=>void; projectSnapshotPathBytes?:number; }
class UnsafeWorkspaceRestorePathError extends Error { constructor(message:string){super(message);this.name='UnsafeWorkspaceRestorePathError';} }
function validateWorkspaceRestorePath(relativePath:string):void{try{assertSafeRestorePath(relativePath);}catch(error){throw new UnsafeWorkspaceRestorePathError(error instanceof Error?error.message:'Unsafe restore path');}}
export async function reconstructWorkspaceAt(store:HistoryStore,sessionId:string,target:number,options:WorkspaceReconstructionOptions={}):Promise<Map<string,string>>{
 if(!Number.isSafeInteger(target)||target<0||options.maxFiles!==undefined&&(!Number.isSafeInteger(options.maxFiles)||options.maxFiles<1)||options.maxSnapshotBytes!==undefined&&(!Number.isSafeInteger(options.maxSnapshotBytes)||options.maxSnapshotBytes<1||options.maxSnapshotBytes>256*1024*1024))throw new Error('Invalid historical reconstruction target or bound');let lastError:unknown;
 if(options.projectSnapshotPathBytes!==undefined&&(!Number.isSafeInteger(options.projectSnapshotPathBytes)||options.projectSnapshotPathBytes<1||options.maxFiles===undefined))throw new Error('Invalid workspace projection bounds');
 async function* workspaceAnchors():AsyncGenerator<Snapshot|SnapshotFileProjection|undefined>{
  if(options.projectSnapshotPathBytes!==undefined&&options.maxFiles!==undefined){
   yield* store.workspaceSnapshotCandidates(sessionId,target,options.maxSnapshotBytes,options.maxFiles,options.projectSnapshotPathBytes);yield undefined;
  }else yield* snapshotAnchors(store,sessionId,target,options.maxSnapshotBytes,options.maxFiles);
 }
 for await(const snapshot of workspaceAnchors())try{
  if(options.requireCompleteInventory&&snapshot?.inventoryComplete!==true)continue;
 const start=snapshot?.sequence??0,tail=await store.eventsBetween(sessionId,start,target,options.maxEvents);let expected=start+1;const state=snapshot?.files instanceof Map?snapshot.files:new Map<string,string>(Object.entries(snapshot?.files??{}));
  for(const [name,hash]of state){if(options.validateRestorePaths)validateWorkspaceRestorePath(name);else if(name.startsWith('/')||name.includes('\\')||name.split('/').some(p=>p==='..'))throw new Error('Unsafe or invalid path in snapshot');if(!/^[a-f0-9]{64}$/.test(hash))throw new Error('Unsafe or invalid path in snapshot');}
  if(!snapshot){const first=await store.firstEvent(sessionId);if(first&&first.sequence!==1)throw new Error('History before retained events is unavailable');}
  for(const event of tail){if(event.workspaceId!==store.workspaceId||event.sessionId!==sessionId)throw new Error('Historical event belongs to another workspace or session');if(event.sequence!==expected++)throw new Error(`Incomplete event history at sequence ${expected-1}`);if(options.validateRestorePaths){if(event.path)validateWorkspaceRestorePath(event.path);if(event.oldPath)validateWorkspaceRestorePath(event.oldPath);}if(event.kind==='rename'&&event.path&&event.oldPath){const hash=state.get(event.oldPath);if(hash){state.delete(event.oldPath);state.set(event.path,hash);}continue;}if(!event.path)continue;if(event.kind==='delete')state.delete(event.path);else if((event.kind==='create'||event.kind==='modify'||event.kind==='save')&&event.contentHash){state.set(event.path,event.contentHash);if(options.maxFiles!==undefined&&state.size>options.maxFiles)throw new Error(`Historical workspace exceeds the ${options.maxFiles}-file reconstruction limit`);}}
  if(expected<=target)throw new Error(`Incomplete event history at sequence ${expected}`);
  for(const [file,hash] of state)if(options.shouldReadContent?.(file)!==false)await readHistoricalContent(store,hash,`Could not reconstruct workspace file ${file} in session ${sessionId} at sequence ${target}`);
  if(snapshot)options.onAnchor?.(snapshot);return state;
 }catch(error){if(error instanceof UnsafeWorkspaceRestorePathError)throw error;lastError=error;}
 throw lastError instanceof Error?lastError:new Error(options.requireCompleteInventory?'Full-workspace restore requires a valid complete inventory snapshot at or before this point.':'Workspace reconstruction failed');
}
