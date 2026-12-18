import * as path from 'path';
import { Worker } from 'node:worker_threads';
import { createHistoricalPathVisibility } from './historicalPathAccess';
import { assertSafeRestorePath } from './pathSafety';
import { containsLikelySecret } from './secretDetection';
import { HistoryStore } from './store';
import { ImpactAnalysis, ImpactWorkerRequest } from './changeImpactTypes';
import { DependencyGraphIndex, DependencyGraphSnapshot } from './dependencyGraphIndex';
import { hashContent } from './content';
import { SemanticRenameSelection } from './semanticRenameRecovery';
import type { SemanticHistoryEndpoint, SemanticHistoryResult } from './semanticBindingHistory';
import { HISTORICAL_TS_CONFIG_FILE as HISTORICAL_TS_CONFIG } from './historicalTsResolution';

const PACKAGE_JSON=/(^|\/)package\.json$/i;

/** Load only verified, visible historical text for bounded semantic recovery. */
export async function semanticRecoverySources(store:HistoryStore,sessionId:string,before:number,after:number,
 target:string,patterns:string[],cancelled:()=>boolean,singleRoot=false):Promise<{current:Record<string,string>;historical:Record<string,string>}>{
 const load=async(sequence:number):Promise<Record<string,string>>=>{
  const state=await visibleReferences(store,sessionId,sequence,patterns,singleRoot);
  if(state.incomplete||state.tsConfigUnavailable||state.semanticSourcesUnavailable||!state.files.has(target))throw new Error('Complete visible history is required for semantic recovery');
  const result:Record<string,string>=Object.create(null) as Record<string,string>;let bytes=0,count=0;
  for(const [name,hash] of state.files){
   if(/\.(?:mts|cts|mjs|cjs)$/i.test(name))throw new Error('Semantic recovery does not support this project module format');
   if(!/\.(?:ts|tsx|js|jsx)$/i.test(name)&&!HISTORICAL_TS_CONFIG.test(name))continue;
   if(cancelled()||++count>75||bytes>=1024*1024)throw new Error('Semantic recovery exceeds its project limits or was cancelled');
   const value=await store.getContentBounded(hash,Math.min(FILE_BYTES,1024*1024-bytes));
   if('tooLarge'in value||containsLikelySecret(value.text))throw new Error('Semantic recovery content is unavailable');
   bytes+=value.byteLength;result[name]=value.text;
  }
  const packages=await historicalPackages(store,state,cancelled,1024*1024-bytes);
  if(!packages)throw new Error('Complete visible history is required for semantic recovery');
  Object.assign(result,packages);
  return result;
 };
 return {historical:await load(before),current:await load(after)};
}

/** Keep TypeScript checker work off the extension host. */
export function runSemanticRecoveryWorker(input:{current:Record<string,string>;historical:Record<string,string>;target:string;
 selectionId?:string;live?:Record<string,string>},cancelled:()=>boolean):Promise<SemanticRenameSelection[]>{
 if(cancelled())return Promise.reject(new Error('Semantic recovery cancelled'));
 return new Promise((resolve,reject)=>{
  const worker=new Worker(path.join(__dirname,'semanticRecoveryWorker.js'),{workerData:input,
   resourceLimits:{maxOldGenerationSizeMb:256,maxYoungGenerationSizeMb:16,stackSizeMb:4}});
  let done=false;
  const finish=(error?:Error,result?:SemanticRenameSelection[])=>{
   if(done)return;done=true;clearTimeout(timer);clearInterval(poll);void worker.terminate().catch(()=>undefined);
   if(error||!result)reject(error??new Error('Semantic recovery failed'));else resolve(result);
  };
  const timer=setTimeout(()=>finish(new Error('Semantic recovery timed out')),15000);
  const poll=setInterval(()=>{if(cancelled())finish(new Error('Semantic recovery cancelled'));},25);
  worker.once('message',(message:{ok:boolean;result?:SemanticRenameSelection[];error?:string})=>{
   if(!message.ok||!Array.isArray(message.result))finish(new Error(message.error??'Semantic recovery failed'));
   else finish(undefined,message.result);
  });
  worker.once('error',()=>finish(new Error('Semantic recovery worker failed')));
  worker.once('exit',()=>{if(!done)finish(new Error('Semantic recovery worker stopped'));});
 });
}


const SOURCE=/\.(?:ts|tsx|js|jsx|py)$/i;
const FILE_LIMIT=2000,FILE_BYTES=512*1024,TOTAL_BYTES=16*1024*1024;

/** Run syntax analysis in a bounded worker. It performs no filesystem access. */
export function analyzeImpactSources(request:ImpactWorkerRequest,isCancelled:()=>boolean=()=>false):Promise<ImpactAnalysis>{
 const entries=Object.entries(request.files);
 if(entries.length>FILE_LIMIT||!SOURCE.test(request.target)||entries.some(([name,text])=>
   (!SOURCE.test(name)&&!HISTORICAL_TS_CONFIG.test(name)&&!PACKAGE_JSON.test(name))||typeof text!=='string'||Buffer.byteLength(text)>FILE_BYTES)||
   entries.reduce((sum,[,text])=>sum+Buffer.byteLength(text),Buffer.byteLength(request.before??''))>TOTAL_BYTES||
   Buffer.byteLength(request.before??'')>FILE_BYTES||request.beforeFiles&&(
    Object.entries(request.beforeFiles).length>139||Object.entries(request.beforeFiles).some(([name,text])=>
     (!/\.(?:ts|tsx|js|jsx)$/i.test(name)&&!HISTORICAL_TS_CONFIG.test(name)&&!PACKAGE_JSON.test(name))||typeof text!=='string'||Buffer.byteLength(text)>FILE_BYTES)||
    Object.values(request.beforeFiles).reduce((sum,text)=>sum+Buffer.byteLength(text),0)>1024*1024))throw new Error('Impact analysis exceeds its source limits');
 if(isCancelled())throw new Error('Impact analysis cancelled');
 return new Promise((resolve,reject)=>{
  const worker=new Worker(path.join(__dirname,'changeImpactWorker.js'),{workerData:request,
   resourceLimits:{maxOldGenerationSizeMb:256,maxYoungGenerationSizeMb:16,stackSizeMb:4}});
  let finished=false;
  const finish=(error?:Error,result?:ImpactAnalysis):void=>{
   if(finished)return;finished=true;clearTimeout(timeout);clearInterval(poll);
   void worker.terminate().catch(()=>undefined);
   if(error||!result)reject(error??new Error('Impact analysis failed'));else resolve(result);
  };
  const timeout=setTimeout(()=>finish(new Error('Impact analysis timed out')),15000);
  const poll=setInterval(()=>{if(isCancelled())finish(new Error('Impact analysis cancelled'));},25);
  worker.once('message',(value:unknown)=>{
   const message=value as {ok?:boolean;result?:ImpactAnalysis};
   if(!message?.ok||!message.result||!Array.isArray(message.result.symbols)||!Array.isArray(message.result.dependents))
    finish(new Error('Impact analysis failed'));
   else finish(undefined,message.result);
  });
  worker.once('error',()=>finish(new Error('Impact analysis worker failed')));
  worker.once('exit',()=>{if(!finished)finish(new Error('Impact analysis worker stopped'));});
 });
}

/** Replay the original baseline and event prefix so excluded rename origins stay excluded. */
interface VisibleReferences {files:Map<string,string>;unavailablePaths:Set<string>;incomplete:boolean;tsConfigUnavailable:boolean;semanticSourcesUnavailable:boolean;packageMetadataUnavailable:boolean;}

/** Package resolution requires a complete, bounded inventory of visible manifests. */
async function historicalPackages(store:HistoryStore,state:VisibleReferences,cancelled:()=>boolean,maxBytes:number):Promise<Record<string,string>|undefined>{
 const result:Record<string,string>=Object.create(null) as Record<string,string>;
 if(state.packageMetadataUnavailable)return undefined;
 const entries=[...state.files].filter(([name])=>PACKAGE_JSON.test(name));
 if(entries.length>64)return undefined;
 if(!entries.length)return result;
 if(maxBytes<=0)return undefined;
 let remaining=Math.min(maxBytes,1024*1024);
 for(const [name,hash] of entries){
  if(cancelled())throw new Error('Historical package analysis cancelled');
  if(remaining<=0)return undefined;
  let value:Awaited<ReturnType<HistoryStore['getContentBounded']>>;
  try{value=await store.getContentBounded(hash,Math.min(128*1024,remaining));}
  catch{if(cancelled())throw new Error('Historical package analysis cancelled');return undefined;}
  if('tooLarge'in value||containsLikelySecret(value.text))return undefined;
  remaining-=value.byteLength;result[name]=value.text;
 }
 return result;
}

async function visibleReferences(store:HistoryStore,sessionId:string,sequence:number,patterns:string[],singleRoot=false):Promise<VisibleReferences>{
 if(!Number.isSafeInteger(sequence)||sequence<2||sequence>5000)throw new Error('Impact analysis requires an original history prefix of at most 5,000 events');
 const windows=createHistoricalPathVisibility(patterns,[],'win32'),mac=createHistoricalPathVisibility(patterns,[],'darwin');
 const visible=(name:string):boolean=>{
  assertSafeRestorePath(name);
  return (singleRoot||!/^@[a-f0-9]{12}\//i.test(name))&&windows(name)&&mac(name);
 };
 const events=await store.eventsBetween(sessionId,0,sequence,5000);
 if(events.length!==sequence||events[0]?.kind!=='session-start'||events[1]?.kind!=='workspace-baseline'||
   events.some((event,index)=>event.sequence!==index+1||event.sessionId!==sessionId||event.workspaceId!==store.workspaceId))
  throw new Error('Impact analysis requires complete original history');
 let baseline;
 for await(const item of store.snapshotCandidates(sessionId,2,8*1024*1024,2,5000)){
  if(item.sequence===2&&item.inventoryComplete&&!item.omissionsTruncated){baseline=item;break;}
 }
 if(!baseline)throw new Error('Impact analysis requires a complete initial baseline');
 const state=new Map<string,{hash:string;visible:boolean;tainted?:boolean}>(),omitted=baseline.omittedPaths??[];
 const blocked=(name:string)=>omitted.some(prefix=>name===prefix||name.startsWith(prefix+'/'));
 for(const [name,hash] of Object.entries(baseline.files)){
  if(!/^[a-f0-9]{64}$/.test(hash))throw new Error('Invalid historical content reference');
  state.set(name,{hash,visible:visible(name)&&!blocked(name)});
 }
 for(const event of events.slice(2)){
  if(!event.path)continue;
  const allowed=visible(event.path)&&!blocked(event.path),prior=state.get(event.path);
  if(event.kind==='rename'){
   if(!event.oldPath)throw new Error('Incomplete historical rename');
   const origin=state.get(event.oldPath),originAllowed=visible(event.oldPath)&&!blocked(event.oldPath);
   state.delete(event.oldPath);state.delete(event.path);
   state.set(event.path,{hash:origin?.hash??'',visible:!!origin&&allowed&&originAllowed&&origin.visible,
    tainted:!origin||origin.tainted});
  }else if(event.kind==='delete')state.delete(event.path);
  else if(['create','modify','save'].includes(event.kind)&&event.contentHash){
   if(!/^[a-f0-9]{64}$/.test(event.contentHash))throw new Error('Invalid historical content reference');
   state.set(event.path,{hash:event.contentHash,visible:allowed&&(prior?.visible??event.kind==='create'),
    tainted:prior?.tainted||!prior&&event.kind!=='create'});
  }else if(['create','modify','save'].includes(event.kind)){
   // A file observation without content cannot authenticate the previous
   // bytes. Retain the path as unavailable so it can still shadow a module
   // or invalidate configuration/package evidence without reading stale text.
   state.set(event.path,{hash:prior?.hash??'',visible:false,tainted:true});
  }
  if(state.size>5000)throw new Error('Impact history exceeds its file limit');
 }
 const tsConfigUnavailable=omitted.length>0||[...state].some(([name,item])=>HISTORICAL_TS_CONFIG.test(name)&&!item.visible);
 // A hidden source may take precedence over a visible module during resolution.
 // Withhold checker evidence without reading or exposing the hidden source.
 const semanticSourcesUnavailable=omitted.length>0||[...state].some(([name,item])=>
  !item.visible&&/\.(?:ts|tsx|js|jsx|mts|cts|mjs|cjs)$/i.test(name));
 const packageMetadataUnavailable=omitted.length>0||[...state].some(([name,item])=>PACKAGE_JSON.test(name)&&!item.visible);
 const unavailablePaths=new Set([...state].filter(([,item])=>!item.visible).map(([name])=>name));
 const tainted=[...state].some(([name,item])=>item.tainted&&(SOURCE.test(name)||HISTORICAL_TS_CONFIG.test(name)||PACKAGE_JSON.test(name)));
 return {files:new Map([...state].filter(([,item])=>item.visible).map(([name,item])=>[name,item.hash])),unavailablePaths,
  incomplete:omitted.length>0||tainted,tsConfigUnavailable,semanticSourcesUnavailable,packageMetadataUnavailable};
}

/** Load a bounded set of observed declaration paths and compare them in a worker.
 * Every endpoint is reconstructed from the original recorded baseline and current
 * visibility policy. The caller supplies only sequence/path pairs, never source text.
 */
export async function analyzeHistoricalSemanticLineages(store:HistoryStore,sessionId:string,
 points:readonly {sequence:number;target:string}[],patterns:string[],cancelled:()=>boolean=()=>false,singleRoot=false):Promise<SemanticHistoryResult>{
 const unavailable=():SemanticHistoryResult=>({status:'unavailable',lineages:[]});
 if(!/^[\w-]{1,128}$/.test(sessionId)||points.length<2||points.length>6||points.some((p,i)=>
  !Number.isSafeInteger(p.sequence)||p.sequence<2||p.sequence>5000||i>0&&p.sequence<=points[i-1]!.sequence))return unavailable();
 const visible=createHistoricalPathVisibility(patterns,[],'win32'),visibleMac=createHistoricalPathVisibility(patterns,[],'darwin');
 for(const point of points){try{assertSafeRestorePath(point.target);}catch{return unavailable();}
  if(!/\.(?:ts|tsx)$/i.test(point.target)||!visible(point.target)||!visibleMac(point.target)||!singleRoot&&/^@[a-f0-9]{12}\//i.test(point.target))return unavailable();}
 const endpoints:SemanticHistoryEndpoint[]=[],cache=new Map<string,string>();
 for(const point of points){
  if(cancelled())throw new Error('Semantic history cancelled');
  const state=await visibleReferences(store,sessionId,point.sequence,patterns,singleRoot);
  if(state.incomplete||state.tsConfigUnavailable||state.semanticSourcesUnavailable||!state.files.has(point.target))return unavailable();
  if([...state.files.keys()].some(name=>/\.(?:mts|cts|mjs|cjs|js|jsx)$/i.test(name)))return unavailable();
  const refs=[...state.files].filter(([name])=>/\.(?:ts|tsx)$/i.test(name)||HISTORICAL_TS_CONFIG.test(name));
  if(refs.length>75)return unavailable();
  const files:Record<string,string>=Object.create(null) as Record<string,string>;let bytes=0;
  for(const [name,hash] of refs){
   if(cancelled())throw new Error('Semantic history cancelled');
   let text=cache.get(hash);
   if(text===undefined){
    if(bytes>=1024*1024)return unavailable();
    const value=await store.getContentBounded(hash,Math.min(FILE_BYTES,1024*1024-bytes));
    if('tooLarge'in value||containsLikelySecret(value.text))return unavailable();
    text=value.text;cache.set(hash,text);
   }
   if((bytes+=Buffer.byteLength(text))>1024*1024)return unavailable();
   files[name]=text;
  }
  const packages=await historicalPackages(store,state,cancelled,1024*1024-bytes);
  if(!packages)return unavailable();
  Object.assign(files,packages);
  endpoints.push({...point,files});
 }
 if(cancelled())throw new Error('Semantic history cancelled');
 return new Promise((resolve,reject)=>{
  const worker=new Worker(path.join(__dirname,'semanticLineageWorker.js'),{workerData:endpoints,
   resourceLimits:{maxOldGenerationSizeMb:256,maxYoungGenerationSizeMb:16,stackSizeMb:4}});
  let done=false;
  const finish=(error?:Error,result?:SemanticHistoryResult)=>{
   if(done)return;done=true;clearTimeout(timeout);clearInterval(poll);void worker.terminate().catch(()=>undefined);
   if(error||!result)reject(error??new Error('Semantic history failed'));else resolve(result);
  };
  const timeout=setTimeout(()=>finish(new Error('Semantic history timed out')),15000);
  const poll=setInterval(()=>{if(cancelled())finish(new Error('Semantic history cancelled'));},25);
  worker.once('message',(message:{ok:boolean;result?:SemanticHistoryResult})=>{
   if(!message?.ok||!message.result||!Array.isArray(message.result.lineages))finish(new Error('Semantic history failed'));
   else finish(undefined,message.result);
  });
  worker.once('error',()=>finish(new Error('Semantic history worker failed')));
  worker.once('exit',()=>{if(!done)finish(new Error('Semantic history worker stopped'));});
 });
}

export async function analyzeHistoricalChangeImpact(store:HistoryStore,sessionId:string,passingSequence:number,
 failingSequence:number,target:string,patterns:string[],isCancelled:()=>boolean=()=>false,singleRoot=false):Promise<ImpactAnalysis>{
 assertSafeRestorePath(target);
 if(!SOURCE.test(target)||!createHistoricalPathVisibility(patterns,[],'win32')(target)||
   !createHistoricalPathVisibility(patterns,[],'darwin')(target))throw new Error('Select an eligible TypeScript, JavaScript or Python file');
 const beforeState=await visibleReferences(store,sessionId,passingSequence,patterns,singleRoot);
 const afterState=await visibleReferences(store,sessionId,failingSequence,patterns,singleRoot);
 if(beforeState.unavailablePaths.has(target)||afterState.unavailablePaths.has(target))throw new Error('The target content is unavailable');
 const before=beforeState.files,after=afterState.files;
 let bytes=0,incomplete=beforeState.incomplete||afterState.incomplete;
 let tsConfigUnavailable=afterState.tsConfigUnavailable;
 const configStamp=(values:Map<string,string>):string=>JSON.stringify([...values].filter(([name])=>HISTORICAL_TS_CONFIG.test(name)||PACKAGE_JSON.test(name)).sort(([a],[b])=>a<b?-1:a>b?1:0));
 const omitImportDelta=beforeState.tsConfigUnavailable||afterState.tsConfigUnavailable||configStamp(before)!==configStamp(after);
 if(omitImportDelta)incomplete=true;
 const read=async(hash:string):Promise<string|undefined>=>{
  if(isCancelled())throw new Error('Impact analysis cancelled');
  if(bytes>=TOTAL_BYTES){incomplete=true;return undefined;}
  let value:Awaited<ReturnType<HistoryStore['getContentBounded']>>;
  try{value=await store.getContentBounded(hash,Math.min(FILE_BYTES,TOTAL_BYTES-bytes));}
  catch{if(isCancelled())throw new Error('Impact analysis cancelled');incomplete=true;return undefined;}
  if('tooLarge'in value){incomplete=true;return undefined;}
  bytes+=value.byteLength;
  if(containsLikelySecret(value.text)){incomplete=true;return undefined;}
  return value.text;
 };
 const prior=before.get(target);
 if(!prior&&!after.has(target))throw new Error('The target has no visible history at either endpoint');
 const original=prior?await read(prior):undefined;
 if(prior&&original===undefined)throw new Error('The prior target content is unavailable');
 const files:Record<string,string>=Object.create(null) as Record<string,string>;
 const byHash=new Map<string,string>();
 if(prior&&original!==undefined)byHash.set(prior,original);
 for(const [name,hash] of [...after].sort(([a],[b])=>Number(HISTORICAL_TS_CONFIG.test(b))-Number(HISTORICAL_TS_CONFIG.test(a))||a.localeCompare(b))){
  if(bytes>=TOTAL_BYTES){incomplete=true;tsConfigUnavailable=true;break;}
  if(!SOURCE.test(name)&&!HISTORICAL_TS_CONFIG.test(name))continue;
  if(Object.keys(files).length>=FILE_LIMIT){incomplete=true;break;}
  const text=await read(hash);if(text!==undefined){files[name]=text;byHash.set(hash,text);}else if(HISTORICAL_TS_CONFIG.test(name))tsConfigUnavailable=true;
 }
 if(after.has(target)&&files[target]===undefined)throw new Error('The target content is unavailable');
 const packages=await historicalPackages(store,afterState,isCancelled,TOTAL_BYTES-bytes);
 if(packages&&Object.keys(files).length+Object.keys(packages).length<=FILE_LIMIT){
  Object.assign(files,packages);bytes+=Object.values(packages).reduce((sum,text)=>sum+Buffer.byteLength(text),0);
 }else{incomplete=true;tsConfigUnavailable=true;}
 // Binding continuity needs the same bounded, verified project at both endpoints.
 const semanticFiles=[...before].filter(([name])=>/\.(?:ts|tsx|js|jsx)$/i.test(name)||HISTORICAL_TS_CONFIG.test(name));
 let beforeFiles:Record<string,string>|undefined;
 const unsupportedModules=[...before.keys(),...after.keys()].some(name=>/\.(?:mts|cts|mjs|cjs)$/i.test(name));
 if(!incomplete&&!omitImportDelta&&!unsupportedModules&&!beforeState.semanticSourcesUnavailable&&!afterState.semanticSourcesUnavailable&&semanticFiles.length<=75&&prior&&after.has(target)){
  const candidate:Record<string,string>=Object.create(null) as Record<string,string>;let size=0,valid=true;
  for(const [name,hash] of semanticFiles){
   const text=byHash.get(hash)??await read(hash);
   if(text===undefined||(size+=Buffer.byteLength(text))>1024*1024){valid=false;break;}
   candidate[name]=text;
  }
  if(valid&&packages){
   const priorPackages=await historicalPackages(store,beforeState,isCancelled,1024*1024-size);
   if(priorPackages){Object.assign(candidate,priorPackages);beforeFiles=candidate;}
  }
 }
 const result=await analyzeImpactSources({files,target,before:original,tsConfigUnavailable,omitImportDelta,beforeFiles},isCancelled);
 return {...result,semanticBindings:result.semanticBindings??{status:'unavailable' as const,entries:[]},incomplete:result.incomplete||incomplete};
}

/** Build an advisory graph for one historical endpoint. Cache entries never authorize writes. */
export async function historicalDependencyGraph(store:HistoryStore,sessionId:string,sequence:number,patterns:string[],
 isCancelled:()=>boolean=()=>false,singleRoot=false):Promise<DependencyGraphSnapshot>{
 const check=()=>{if(isCancelled())throw new Error('Dependency graph cancelled');};
 check();
 const state=await visibleReferences(store,sessionId,sequence,patterns,singleRoot);check();
 const refs=[...state.files].filter(([name])=>SOURCE.test(name)||HISTORICAL_TS_CONFIG.test(name)||PACKAGE_JSON.test(name)).sort(([a],[b])=>a<b?-1:a>b?1:0);
 const key=hashContent(JSON.stringify(['graph-v5-recorded-packages-ts5.9.3-py1.1.19',store.workspaceId,sessionId,sequence,patterns,state.incomplete,state.tsConfigUnavailable,state.packageMetadataUnavailable,refs]));
 const index=new DependencyGraphIndex(store.storageDirectory);
 const cached=await index.read(key,new Set(refs.map(([name])=>name))).catch(()=>undefined);
 check();if(cached)return cached;
 const files:Record<string,string>=Object.create(null) as Record<string,string>;
 let bytes=0,incomplete=state.incomplete||state.tsConfigUnavailable,cacheable=true,tsConfigUnavailable=state.tsConfigUnavailable;
 for(const [name,hash] of refs){
  if(PACKAGE_JSON.test(name))continue;
  check();
  if(Object.keys(files).length>=FILE_LIMIT||bytes>=TOTAL_BYTES){incomplete=true;tsConfigUnavailable=true;break;}
  let value:Awaited<ReturnType<HistoryStore['getContentBounded']>>;
  try{value=await store.getContentBounded(hash,Math.min(FILE_BYTES,TOTAL_BYTES-bytes));}
  catch{check();incomplete=true;cacheable=false;if(HISTORICAL_TS_CONFIG.test(name))tsConfigUnavailable=true;continue;}
  if('tooLarge'in value){incomplete=true;if(HISTORICAL_TS_CONFIG.test(name))tsConfigUnavailable=true;continue;}
  bytes+=value.byteLength;
  if(containsLikelySecret(value.text)){incomplete=true;if(HISTORICAL_TS_CONFIG.test(name))tsConfigUnavailable=true;continue;}
  files[name]=value.text;
 }
 const packages=await historicalPackages(store,state,isCancelled,TOTAL_BYTES-bytes);
 if(packages&&Object.keys(files).length+Object.keys(packages).length<=FILE_LIMIT)Object.assign(files,packages);
 else{incomplete=true;cacheable=false;tsConfigUnavailable=true;}
 check();
 const target=Object.keys(files).find(name=>SOURCE.test(name));
 const result=target?await analyzeImpactSources({files,target,includeGraph:true,tsConfigUnavailable},isCancelled):undefined;
 check();
 const graph:DependencyGraphSnapshot={edges:result?.graph??[],incomplete:incomplete||!!result?.incomplete,
  unresolvedImports:result?.unresolvedImports??0};
 if(cacheable)await index.write(key,graph).catch(()=>undefined);
 check();return graph;
}
