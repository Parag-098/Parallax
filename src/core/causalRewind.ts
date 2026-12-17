import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { containsLikelySecret } from './secretDetection';
import { isRestorePathExcluded } from './excludes';
import { restorePathKey } from './pathSafety';
import { reconstructWorkspaceAt } from './reconstruct';
import { assertCausalEndpointProvenance } from './causalProvenance';
import { HistoryStore } from './store';
import { VerificationStore, VerificationState, canonicalManifestFingerprint } from './verification';

const MAX_FILES=5000;
const MAX_FILE_BYTES=10*1024*1024;
const MAX_TOTAL_BYTES=64*1024*1024;
const MAX_SNAPSHOT_READ_BYTES=8*1024*1024;

export interface CausalMaterializationOptions {
 excludePatterns:string[];
 secretDetectionEnabled?:boolean;
 maxFiles?:number;
 maxFileBytes?:number;
 maxTotalBytes?:number;
 maxSnapshotBytes?:number;
 isCancelled?:()=>boolean;
}

export interface MaterializedHistoricalWorkspace {
 root:string;
 fingerprint:string;
 files:number;
 bytes:number;
 dispose():Promise<void>;
}

/** A failed write whose temporary directory also resisted its first cleanup attempt. */
export class CausalMaterializationError extends Error {
 readonly name='CausalMaterializationError';
 constructor(message:string,readonly temporaryRoot:string,private readonly removeTemporaryRoot:()=>Promise<void>){super(message);Object.setPrototypeOf(this,new.target.prototype);}
 async cleanup():Promise<void>{await this.removeTemporaryRoot();}
}

/** Materialize only a persisted, validated, complete single-root verification endpoint. */
export async function materializeVerificationEndpoint(historyStore:HistoryStore,verificationStore:VerificationStore,runId:string,phase:'before'|'after',options:CausalMaterializationOptions):Promise<MaterializedHistoricalWorkspace>{
 checkCancellation(options);
 if(historyStore.workspaceId!==verificationStore.workspaceId)throw new Error('History and verification records belong to different workspaces');
 if(phase!=='before'&&phase!=='after')throw new Error('Invalid verification endpoint phase');
 const [runs,links]=await Promise.all([verificationStore.runs(),verificationStore.historyLinks(runId)]),run=runs.find(candidate=>candidate.runId===runId),link=links.find(candidate=>candidate.phase===phase);
 if(!run)throw new Error('Causal materialization requires a persisted verification run');
 if(!link)throw new Error(`Causal materialization requires a persisted ${phase} history link`);
 if(link.rootCount!==1)throw new Error('Causal materialization requires a linked single-root workspace');
 const beforeLink=links.find(candidate=>candidate.phase==='before'),afterLink=links.find(candidate=>candidate.phase==='after');
 if(beforeLink&&afterLink&&(beforeLink.rootCount===undefined||afterLink.rootCount===undefined||beforeLink.rootCount!==afterLink.rootCount||beforeLink.sessionId!==afterLink.sessionId||beforeLink.sequence>afterLink.sequence))throw new Error('Persisted verification endpoint links have inconsistent roots, sessions, or ordering');
 if(run.workspaceId!==historyStore.workspaceId||link.workspaceId!==run.workspaceId||!run.sessionId||link.sessionId!==run.sessionId)throw new Error('Verification endpoint link does not match its recorded run and session');
 const expectedState=phase==='before'?run.before:run.after;
 if(!expectedState||link.fingerprint!==expectedState.fingerprint)throw new Error('Verification endpoint link does not match its persisted manifest');
 if(!expectedState.complete||expectedState.omitted!==0)throw new Error('Causal materialization requires a complete verification endpoint');
 // Establish visible lineage before reconstruction is allowed to read any content.
 await assertCausalEndpointProvenance(historyStore,link.sessionId,link.sequence,expectedState,options.excludePatterns,options.isCancelled);
 return materializeHistoricalPoint(historyStore,link.sessionId,link.sequence,expectedState,options);
}

async function materializeHistoricalPoint(store:HistoryStore,sessionId:string,sequence:number,expected:VerificationState,options:CausalMaterializationOptions):Promise<MaterializedHistoricalWorkspace>{
 checkCancellation(options);
 if(!expected.complete||expected.omitted!==0)throw new Error('Causal materialization requires a complete verification endpoint');
 const maxFiles=boundedLimit(options.maxFiles,MAX_FILES,'file-count'),maxFileBytes=boundedLimit(options.maxFileBytes,MAX_FILE_BYTES,'per-file byte'),maxTotalBytes=boundedLimit(options.maxTotalBytes,MAX_TOTAL_BYTES,'total byte'),maxSnapshotBytes=boundedLimit(options.maxSnapshotBytes,MAX_SNAPSHOT_READ_BYTES,'snapshot read byte');
 if(!Number.isSafeInteger(expected.files)||expected.files<0)throw new Error('Invalid verification endpoint file count');
 if(expected.files>maxFiles)throw new Error(`Verification endpoint exceeds the ${maxFiles}-file materialization limit`);
 const patterns=options.excludePatterns;
 if(!Array.isArray(patterns)||patterns.some(pattern=>typeof pattern!=='string'))throw new Error('Invalid exclusion patterns');

 // Snapshot bytes and manifest entries are bounded before a candidate can become a reconstruction Map.
 const references=await reconstructWorkspaceAt(store,sessionId,sequence,{validateRestorePaths:true,shouldReadContent:()=>false,maxFiles,maxSnapshotBytes});
 checkCancellation(options);
 if(references.size>maxFiles||references.size!==expected.files)throw new Error('Historical workspace file count does not match the complete verification endpoint');
 if(canonicalManifestFingerprint(Object.fromEntries(references))!==expected.fingerprint)throw new Error('Historical workspace does not match the verification endpoint fingerprint');

 const aliases=new Map<string,string>(),fileKeys=new Set<string>(),paths=[...references.keys()].sort((a,b)=>a<b?-1:a>b?1:0);
 for(const relative of paths){
  checkCancellation(options);
  if(/^@[a-f0-9]{12}\//i.test(relative))throw new Error('Multi-root verification materialization is not supported');
  const segments=relative.split('/');let parent='';
  for(let index=0;index<segments.length;index++){
   parent=parent?`${parent}/${segments[index]}`:segments[index]!;
   const key=restorePathKey(parent),prior=aliases.get(key);
   if(prior!==undefined&&prior!==parent)throw new Error(`Historical paths alias on this filesystem: ${prior} and ${parent}`);
   aliases.set(key,parent);
   if(index<segments.length-1&&fileKeys.has(key))throw new Error(`Historical file path conflicts with a directory: ${parent}`);
  }
  const key=restorePathKey(relative);
  if(aliases.get(key)!==relative)throw new Error(`Historical paths alias on this filesystem: ${aliases.get(key)} and ${relative}`);
  if(isRestorePathExcluded(relative,patterns))throw new Error(`Historical state contains a currently excluded path: ${relative}`);
  fileKeys.add(key);
 }
 const contents:{relative:string;text:string;byteLength:number}[]=[];let bytes=0;
 for(const relative of paths){
  checkCancellation(options);
  const hash=references.get(relative)!;const content=await store.getContentBounded(hash,maxFileBytes);
  checkCancellation(options);
  if('tooLarge'in content)throw new Error(`Historical file exceeds the per-file byte limit (${maxFileBytes} bytes): ${relative}`);
  if(content.byteLength>maxTotalBytes-bytes)throw new Error(`Historical workspace exceeds the total byte limit (${maxTotalBytes} bytes)`);
  if(options.secretDetectionEnabled!==false&&containsLikelySecret(content.text))throw new Error(`Historical file resembles a credential and was not materialized: ${relative}`);
  bytes+=content.byteLength;contents.push({relative,text:content.text,byteLength:content.byteLength});
 }
 if(canonicalManifestFingerprint(Object.fromEntries(contents.map(item=>[item.relative,references.get(item.relative)!])))!==expected.fingerprint)throw new Error('Verified historical references changed during materialization');

 const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-causal-'));
 try{
  for(const item of contents){checkCancellation(options);const destination=path.resolve(root,...item.relative.split('/')),relative=path.relative(root,destination);if(relative==='..'||relative.startsWith(`..${path.sep}`)||path.isAbsolute(relative))throw new Error('Historical path escaped the disposable directory');await fs.mkdir(path.dirname(destination),{recursive:true});checkCancellation(options);await fs.writeFile(destination,item.text,{encoding:'utf8',flag:'wx'});}
  let disposed=false;
  return{root,fingerprint:expected.fingerprint,files:contents.length,bytes,dispose:async()=>{if(disposed)return;await fs.rm(root,{recursive:true,force:true});disposed=true;}};
 }catch(error){
  try{await fs.rm(root,{recursive:true,force:true});}
  catch(cleanupError){const detail=(value:unknown)=>value instanceof Error?value.message:String(value);throw new CausalMaterializationError(`Historical workspace materialization failed (${detail(error)}) and temporary cleanup failed (${detail(cleanupError)}). Retry cleanup for the reported temporary directory.`,root,()=>fs.rm(root,{recursive:true,force:true}));}
  throw error;
 }
}

function checkCancellation(options:CausalMaterializationOptions):void{
 if(options.isCancelled?.())throw new Error('Causal experiment cancelled or deadline exceeded');
}

function boundedLimit(value:number|undefined,hardMaximum:number,label:string):number{
 const limit=value??hardMaximum;if(!Number.isSafeInteger(limit)||limit<1||limit>hardMaximum)throw new Error(`Invalid ${label} materialization limit`);return limit;
}
