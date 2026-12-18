import { hashContent } from './content';
import type { HistoryEvent } from './model';
import { createHistoricalPathVisibility } from './historicalPathAccess';
import { compareVerificationManifestPaths, LastKnownWorkingState } from './lastKnownWorkingState';
import { assertSafeRestorePath, restorePathKey } from './pathSafety';
import { containsLikelySecret } from './secretDetection';
import { HistoryStore } from './store';
import { canonicalManifestFingerprint, VerificationStore, VerificationState } from './verification';
import { WorkspaceReferenceReader } from './workspaceReferenceReader';

/** URI-derived namespaces used by recording and verification inventory. */
export function verificationRootPrefixes(uris:readonly string[]):string[]{
 if(!uris.length||uris.length>64||new Set(uris).size!==uris.length)throw new Error('Invalid verification roots');
 if(uris.length===1)return [];
 const prefixes=uris.map(uri=>hashContent(uri).slice(0,12)).sort();
 if(new Set(prefixes).size!==prefixes.length)throw new Error('Verification root namespace collision');
 return prefixes;
}

export function isVerifiedWorkspacePath(name:string,prefixes:readonly string[]):boolean{
 try{assertSafeRestorePath(name);}catch{return false;}
 // An empty namespace list is produced by verificationRootPrefixes only for
 // a validated single-root workspace. A literal @hex directory is legal.
 if(!prefixes.length)return true;
 const match=/^@([a-f0-9]{12})\/(.+)$/.exec(name);
 return !!match&&prefixes.includes(match[1]!);
}

/** Limit recovery candidates to visible origins after the verified endpoint. */
export function verifiedRecoveryPaths(references:ReadonlyMap<string,string>,events:readonly HistoryEvent[],
 prefixes:readonly string[],patterns:string[]):Set<string>{
 const visible=createHistoricalPathVisibility(patterns,[...prefixes]);
 const permitted=(name:string)=>isVerifiedWorkspacePath(name,prefixes)&&visible(name);
 const origin=new Map<string,{hash?:string;visible:boolean}>([...references].map(([name,hash])=>[name,{hash,visible:permitted(name)}]));
 const paths=new Set([...references.keys()].filter(permitted));
 for(const event of events){
  if(!['create','modify','save','delete','rename'].includes(event.kind))continue;
  if(event.kind!=='rename'&&event.oldPath!==undefined)throw new Error('Unexpected verification recovery old path');
  if(event.kind==='rename'){
   if(!event.oldPath||!event.path)throw new Error('Incomplete verification recovery rename');
   const prior=origin.get(event.oldPath);
   if(prior?.hash&&(event.contentHash&&event.contentHash!==prior.hash||event.previousHash&&event.previousHash!==prior.hash))
    throw new Error('Verification recovery rename version mismatch');
   const from=prior?.visible===true&&permitted(event.oldPath);
   if(from)paths.add(event.oldPath);
   origin.delete(event.oldPath);
   origin.set(event.path,{hash:prior?.hash,visible:from&&permitted(event.path)});
   if(from&&permitted(event.path))paths.add(event.path);
   else paths.delete(event.path);
   continue;
  }
  if(!event.path)throw new Error('Incomplete verification recovery file event');
  const name=event.path,prior=origin.get(name);
  if(event.previousHash&&prior?.hash!==event.previousHash)throw new Error('Verification recovery previous version mismatch');
  if(event.contentHash&&prior?.hash&&event.kind==='create'&&event.contentHash!==prior.hash&&!event.previousHash)
   throw new Error('Ambiguous verification recovery creation');
  const allowed=permitted(name)&&(prior?.visible===true||prior===undefined&&event.kind==='create');
  if(allowed)paths.add(name);
  else paths.delete(name);
  if(event.kind==='delete')origin.delete(name);
  else if(event.contentHash)origin.set(name,{hash:event.contentHash,visible:allowed});
  else{origin.set(name,{visible:false});paths.delete(name);}
 }
 return paths;
}

/** Compare only a linked endpoint whose entire visible manifest matches its recorded fingerprint. */
export async function locateVerifiedWorkspacePaths(history:HistoryStore,verification:VerificationStore,
 state:LastKnownWorkingState,current:Record<string,string>,patterns:string[],uris:readonly string[],
 reader:Pick<WorkspaceReferenceReader,'read'>,cancelled:()=>boolean=()=>false){
 const prefixes=verificationRootPrefixes(uris),visible=createHistoricalPathVisibility(patterns,prefixes);
 if(history.workspaceId!==verification.workspaceId||state.run.workspaceId!==history.workspaceId||
  !state.run.sessionId||!state.run.after?.complete||state.run.after.omitted!==0||state.run.after.files>5000)return;
 const link=(await verification.historyLinks(state.run.runId)).find(item=>item.phase==='after');
 if(!link||link.rootCount!==uris.length||link.sessionId!==state.run.sessionId||link.fingerprint!==state.fingerprint)return;
 const references=await reader.read(history,link.sessionId,link.sequence,cancelled,{maxFiles:5000,maxSnapshotBytes:8*1024*1024});
 if(cancelled())throw new Error('Verification comparison cancelled');
 const original:Record<string,string>=Object.create(null) as Record<string,string>;
 const eligible:Record<string,string>=Object.create(null) as Record<string,string>;
 let excludedPaths=0;
 for(const [name,hash] of references.entries){
  if(!isVerifiedWorkspacePath(name,prefixes)||Object.hasOwn(original,name))return;
  original[name]=hash;
  if(!visible(name)){excludedPaths++;continue;}
  eligible[name]=hash;
 }
 // A path excluded since verification still contributes to the recorded
 // fingerprint. Validate the complete historical manifest before filtering
 // it for display. Also accept a match of the currently visible manifest for
 // histories that already excluded the hidden paths at verification time.
 const matches=(manifest:Record<string,string>)=>Object.keys(manifest).length===state.run.after!.files&&
  canonicalManifestFingerprint(manifest)===state.fingerprint;
 if(!matches(original)&&!matches(eligible))return;
 for(const name of Object.keys(current))if(!isVerifiedWorkspacePath(name,prefixes)||!visible(name))return;
 return {diff:compareVerificationManifestPaths(eligible,current),excludedPaths,sessionId:link.sessionId,sequence:link.sequence};
}

export interface VerifiedWorkspaceOmissions {paths:string[];suppressed:number;}

/** Prepare authenticated names for display without exposing unsafe metadata. */
export function displayVerifiedWorkspaceOmissions(names:Iterable<string>):VerifiedWorkspaceOmissions{
 const paths:string[]=[];let bytes=0,suppressed=0;
 for(const name of names){
  if(name.length>240||/[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/u.test(name)||containsLikelySecret(name)||
   /\b(?:authorization|proxy-authorization|cookie|set-cookie)\s*:|\bbearer\s+\S+/i.test(name)){
   suppressed++;continue;
  }
  const size=Buffer.byteLength(`${name} (excluded)\n`,'utf8');
  if(paths.length>=500||bytes+size>8192){suppressed++;continue;}
  paths.push(name);bytes+=size;
 }
 return {paths,suppressed};
}
/** Verify original lineage before recovery may read any historical content. */
export async function assertVerifiedWorkspaceLineage(history:HistoryStore,sessionId:string,sequence:number,
 expected:VerificationState,patterns:string[],uris:readonly string[],cancelled:()=>boolean=()=>false,
 onOmissions?:(omissions:VerifiedWorkspaceOmissions)=>void):Promise<Map<string,string>>{
 const prefixes=verificationRootPrefixes(uris),visible=createHistoricalPathVisibility(patterns,prefixes);
 const check=()=>{if(cancelled())throw new Error('Verification recovery cancelled');};
 check();
 if(!expected.complete||expected.omitted!==0||expected.files>5000||!Number.isSafeInteger(sequence)||sequence<2||sequence>5000)
  throw new Error('Verification recovery requires a complete bounded history');
 const events=await history.eventsBetween(sessionId,0,sequence,5000);
 if(events.length!==sequence||events[0]?.kind!=='session-start'||events[1]?.kind!=='workspace-baseline')
  throw new Error('Verification recovery requires the original event prefix');
 let baseline;
 for await(const candidate of history.snapshotCandidates(sessionId,2,8*1024*1024,2,5000)){
  check();if(candidate.sequence===2&&candidate.inventoryComplete&&!candidate.omissionsTruncated&&!candidate.omittedPaths?.length){baseline=candidate;break;}
 }
 if(!baseline)throw new Error('Verification recovery requires a complete initial baseline');
 const files=new Map<string,{hash:string;visible:boolean}>();
 const allowed=(name:string)=>{if(!isVerifiedWorkspacePath(name,prefixes))throw new Error('Invalid verification root path');return visible(name);};
 const validHash=(hash:string)=>{if(!/^[a-f0-9]{64}$/.test(hash))throw new Error('Invalid verification content reference');};
 for(const [name,hash] of Object.entries(baseline.files)){check();validHash(hash);files.set(name,{hash,visible:allowed(name)});}
 for(let i=0;i<events.length;i++){
  check();const event=events[i]!;
  if(event.workspaceId!==history.workspaceId||event.sessionId!==sessionId||event.sequence!==i+1)
   throw new Error('Verification recovery history is incomplete');
  if(i<2)continue;
  if(!['create','modify','save','delete','rename'].includes(event.kind))continue;
  if(event.kind!=='rename'&&event.oldPath!==undefined)throw new Error('Unexpected verification recovery old path');
  if(event.kind==='rename'){
   if(!event.oldPath||!event.path)throw new Error('Incomplete verification rename');
   const oldVisible=allowed(event.oldPath),newVisible=allowed(event.path),prior=files.get(event.oldPath);
   if(!prior)throw new Error('Verification rename source unavailable');
   if(event.path!==event.oldPath&&files.has(event.path))throw new Error('Verification rename destination already exists');
   if(event.contentHash&&event.contentHash!==prior.hash||event.previousHash&&event.previousHash!==prior.hash)
    throw new Error('Verification rename version unavailable');
   files.delete(event.oldPath);files.set(event.path,{hash:prior.hash,visible:prior.visible&&oldVisible&&newVisible});continue;
  }
  if(!event.path)throw new Error('Incomplete verification file event');
  const permitted=allowed(event.path),prior=files.get(event.path);
  if(event.previousHash&&prior?.hash!==event.previousHash)throw new Error('Verification previous version unavailable');
  if(event.kind==='create'&&prior&&event.contentHash&&event.contentHash!==prior.hash&&!event.previousHash)
   throw new Error('Ambiguous verification creation');
  if(event.kind==='delete'){files.delete(event.path);continue;}
  if(event.contentHash){validHash(event.contentHash);if(!prior&&event.kind!=='create')throw new Error('Verification file origin unavailable');
   files.set(event.path,{hash:event.contentHash,visible:permitted&&(prior?.visible??true)});}
  else throw new Error('Verification file content unavailable');
  if(files.size>5000)throw new Error('Verification recovery exceeds its file limit');
 }
 const original:Record<string,string>=Object.create(null) as Record<string,string>;
 const eligible:Record<string,string>=Object.create(null) as Record<string,string>,aliases=new Set<string>();
 for(const [name,item] of files){
  check();original[name]=item.hash;if(!visible(name))continue;
  if(!item.visible)throw new Error('Verification recovery includes an excluded origin');
  const key=restorePathKey(name);if(aliases.has(key))throw new Error('Verification recovery contains path aliases');aliases.add(key);
  eligible[name]=item.hash;
 }
 // Newly excluded paths still contributed to the recorded fingerprint. Check
 // their hashes as metadata, then return only currently visible, untainted
 // references. An originally excluded inventory can match the visible set.
 const matches=(manifest:Record<string,string>)=>Object.keys(manifest).length===expected.files&&
  canonicalManifestFingerprint(manifest)===expected.fingerprint;
 const fullMatch=matches(original);
 if(!fullMatch&&!matches(eligible))
  throw new Error('Verification recovery lineage does not match the recorded endpoint');
 // Only names authenticated by the full recorded fingerprint may appear in
 // the preview. Hidden inventory outside that fingerprint stays undisclosed.
 if(onOmissions){
  const hidden=fullMatch?Object.keys(original).filter(name=>!visible(name)):[];
  onOmissions(displayVerifiedWorkspaceOmissions(hidden));
 }
 return new Map(Object.entries(eligible));
}
