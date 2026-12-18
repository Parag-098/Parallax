import { collectCatalogPages } from './catalogTraversal';
import * as fs from 'fs/promises';
import { createHistoricalPathVisibility } from './historicalPathAccess';
import { HistoryEvent, Session } from './model';
import { HistorySearchCancelledError, HistorySearchClause, parseHistorySearchQuery } from './historySearch';
import { HistoryStore } from './store';
import { createHash } from 'crypto';
import type { HistoryCatalogCursor } from './store';
import { assertSafeRestorePath } from './pathSafety';

export const HISTORICAL_CONTENT_SEQUENCE_LIMIT=25_000;
export const HISTORICAL_CONTENT_BLOB_LIMIT=500;
export const HISTORICAL_CONTENT_PER_BLOB_BYTES=2*1024*1024;
export const HISTORICAL_CONTENT_TOTAL_BYTES=32*1024*1024;
export const HISTORICAL_CONTENT_RESULT_LIMIT=200;
export const HISTORICAL_CONTENT_SESSION_LIMIT=100;
const BASELINE_MANIFEST_BYTES=4*1024*1024,BASELINE_TOTAL_BYTES=16*1024*1024,BASELINE_FILE_LIMIT=5000;
const CATALOG_DIRECTORY_LIMIT=8192,CATALOG_EXTRA_SESSION_LIMIT=2000;
const BATCH_SIZE=512;

export interface HistoricalContentSearchResult { sessionId:string; sequence:number; timestamp:number; path:string; contentHash:string; snippet:string; }
export interface HistoricalContentSearchProgress { scannedSequenceSlots:number; scannedEvents:number; blobsRead:number; bytesRead:number; }
export interface HistoricalContentSearchOptions { excludePatterns?:string[]; multiRootPrefixes?:string[]; singleRoot?:boolean; maxSequenceSlots?:number; maxBlobs?:number; maxBlobBytes?:number; maxTotalBytes?:number; maxResults?:number; batchSize?:number; isCancelled?:()=>boolean; onProgress?:(state:HistoricalContentSearchProgress)=>void; }
export type HistoricalContentLimit='catalog'|'sessions'|'sequence-slots'|'unique-blobs'|'blob-bytes'|'total-bytes'|'results'|'baseline'|'provenance';
export interface HistoricalContentSearchPage { results:HistoricalContentSearchResult[]; scannedSequenceSlots:number; scannedEvents:number; blobsRead:number; bytesRead:number; skippedBlobs:number; truncated:boolean; limitReached:HistoricalContentLimit[]; }

interface BlobMatch { matches:boolean; snippet?:string; skipped?:boolean; }

function bounded(value:number|undefined,fallback:number,minimum:number,maximum:number):number{return value===undefined?fallback:Number.isSafeInteger(value)?Math.max(minimum,Math.min(maximum,value)):fallback;}
function checkCancelled(options:HistoricalContentSearchOptions):void{if(options.isCancelled?.())throw new HistorySearchCancelledError();}
function searchRootPrefixes(input:readonly string[]|undefined):string[]{
 if(input===undefined)return [];
 if(!Array.isArray(input)||input.length>64||input.some(value=>typeof value!=='string'||!/^[0-9a-f]{12}$/i.test(value)))
  throw new Error('Invalid historical search root prefixes');
 const prefixes=input.map(value=>value.toLowerCase());
 if(new Set(prefixes).size!==prefixes.length)throw new Error('Invalid historical search root prefixes');
 return prefixes;
}
function searchPathVisibility(patterns:string[],prefixes:string[],singleRoot=false):(name:string)=>boolean{
 const windows=createHistoricalPathVisibility(patterns,prefixes,'win32'),mac=createHistoricalPathVisibility(patterns,prefixes,'darwin');
 return name=>windows(name)&&mac(name)&&(prefixes.length>0||singleRoot||!/^@[a-f0-9]{12}\//i.test(name));
}
function validSession(value:Session,workspaceId:string):boolean{return !!value&&typeof value.id==='string'&&/^[\w-]+$/.test(value.id)&&value.workspaceId===workspaceId&&Number.isFinite(value.startedAt)&&value.startedAt>=0;}
function compare(left:HistoricalContentSearchResult,right:HistoricalContentSearchResult):number{return right.timestamp-left.timestamp||(left.sessionId<right.sessionId?-1:left.sessionId>right.sessionId?1:0)||right.sequence-left.sequence||(left.path<right.path?-1:left.path>right.path?1:0);}
function retain(results:HistoricalContentSearchResult[],result:HistoricalContentSearchResult,limit:number):void{let low=0,high=results.length;while(low<high){const middle=(low+high)>>1;if(compare(results[middle]!,result)<=0)low=middle+1;else high=middle;}if(low>=limit)return;results.splice(low,0,result);if(results.length>limit)results.pop();}
function relativeSearchPath(value:string,prefixes:readonly string[]):string{for(const prefix of prefixes)if(value.startsWith(`@${prefix}/`))return value.slice(prefix.length+2);return value;}
function validCandidate(event:HistoryEvent,session:Session,clauses:HistorySearchClause[],prefixes:readonly string[]):boolean{return clauses.every(clause=>{
 if(clause.field==='text')return true;
 if(clause.field==='path')return typeof event.path==='string'&&(event.path.toLowerCase().includes(clause.value)||relativeSearchPath(event.path,prefixes).toLowerCase().includes(clause.value));
 if(clause.field==='session')return event.sessionId.toLowerCase().includes(clause.value);
 if(clause.field==='kind')return event.kind===clause.value;
 if(clause.field==='after')return event.timestamp>=clause.timestamp!;
 if(clause.field==='before')return event.timestamp<=clause.timestamp!;
 return false;
});}
function originalOffsetForFoldedIndex(content:string,foldedIndex:number):number{
 let original=0,folded=0;
 for(const character of content){if(folded>=foldedIndex)return original;folded+=character.toLowerCase().length;original+=character.length;}
 return content.length;
}
function matchContent(content:string,terms:readonly string[]):string|undefined{
 const folded=content.toLowerCase();for(const term of terms)if(!folded.includes(term))return undefined;
 const position=folded.indexOf(terms[0]!);const original=originalOffsetForFoldedIndex(content,position),start=Math.max(0,original-90),end=Math.min(content.length,original+Math.max(terms[0]!.length,1)+110);
 return`${start>0?'…':''}${content.slice(start,end)}${end<content.length?'…':''}`;
}

/** Recover sessions outside the catalog head without an unbounded directory walk. */
async function discoverAdditionalSessions(store:HistoryStore,head:Session[],clauses:HistorySearchClause[],
 options:HistoricalContentSearchOptions):Promise<{sessions:Session[];complete:boolean}>{
 const sessions=[...head],known=new Set(head.map(session=>session.id));let complete=true,entries=0,reads=0;
 try{
  const before=await fs.stat(store.storageDirectory,{bigint:true}),directory=await fs.opendir(store.storageDirectory);
  for await(const entry of directory){
   checkCancelled(options);
   if(++entries>CATALOG_DIRECTORY_LIMIT){complete=false;break;}
   const match=/^session-([\w-]{1,128})\.json$/.exec(entry.name);if(!match||known.has(match[1]!))continue;
   const id=match[1]!;
   if(!entry.isFile()){complete=false;continue;}
   if(!clauses.every(clause=>clause.field!=='session'||id.toLowerCase().includes(clause.value)))continue;
   if(++reads>CATALOG_EXTRA_SESSION_LIMIT){complete=false;break;}
   const session=await store.getSession(id);checkCancelled(options);
   if(!session||!validSession(session,store.workspaceId)){complete=false;continue;}
   known.add(id);sessions.push(session);
  }
  const after=await fs.stat(store.storageDirectory,{bigint:true});
  if(before.dev!==after.dev||before.ino!==after.ino||before.mtimeNs!==after.mtimeNs||before.ctimeNs!==after.ctimeNs)complete=false;
 }catch(error){checkCancelled(options);complete=false;}
 return{sessions,complete};
}

/** Search bounded event versions and the original workspace-baseline manifest. */
export async function searchHistoricalContent(store:HistoryStore,input:string,options:HistoricalContentSearchOptions={}):Promise<HistoricalContentSearchPage>{
 const query=parseHistorySearchQuery(input),terms=query.clauses.filter(clause=>clause.field==='text').map(clause=>clause.value),clauses=query.clauses;
 if(!terms.length)throw new Error('Enter at least one text term to search historical content');
 if(clauses.some(clause=>clause.field==='checkpoint'))throw new Error('Checkpoint filters are not supported for historical content search');
 const prefixes=searchRootPrefixes(options.multiRootPrefixes),slotLimit=bounded(options.maxSequenceSlots,HISTORICAL_CONTENT_SEQUENCE_LIMIT,1,HISTORICAL_CONTENT_SEQUENCE_LIMIT),blobLimit=bounded(options.maxBlobs,HISTORICAL_CONTENT_BLOB_LIMIT,1,HISTORICAL_CONTENT_BLOB_LIMIT),perBlobLimit=bounded(options.maxBlobBytes,HISTORICAL_CONTENT_PER_BLOB_BYTES,1,HISTORICAL_CONTENT_PER_BLOB_BYTES),totalByteLimit=bounded(options.maxTotalBytes,HISTORICAL_CONTENT_TOTAL_BYTES,1,HISTORICAL_CONTENT_TOTAL_BYTES),resultLimit=bounded(options.maxResults,HISTORICAL_CONTENT_RESULT_LIMIT,1,HISTORICAL_CONTENT_RESULT_LIMIT),batchSize=bounded(options.batchSize,BATCH_SIZE,1,1000);
 const isVisible=searchPathVisibility(options.excludePatterns??[],prefixes,options.singleRoot===true);
 checkCancelled(options);const sessionCatalog=await collectCatalogPages((limit,cursor,cancel)=>store.sessionsPage(limit,cursor,cancel),3000,options.isCancelled);checkCancelled(options);
 let allSessions=sessionCatalog.items.filter(value=>validSession(value,store.workspaceId)),catalogComplete=sessionCatalog.complete&&!sessionCatalog.hasMore;
 if(!catalogComplete){const discovered=await discoverAdditionalSessions(store,allSessions,clauses,options);allSessions=discovered.sessions;catalogComplete=discovered.complete;}
 allSessions.sort((a,b)=>b.startedAt-a.startedAt||(a.id<b.id?-1:a.id>b.id?1:0));
 const scoped=allSessions.filter(session=>clauses.every(clause=>clause.field!=='session'||session.id.toLowerCase().includes(clause.value))),sessionRows=scoped.slice(0,HISTORICAL_CONTENT_SESSION_LIMIT),limitReached=new Set<HistoricalContentLimit>();if(!catalogComplete)limitReached.add('catalog');if(scoped.length>sessionRows.length)limitReached.add('sessions');let scannedEvents=0,scannedSequenceSlots=0,blobsRead=0,bytesRead=0,skippedBlobs=0,truncated=limitReached.size>0,matched=0,baselineBytes=0;
 const bounds=new Map<string,{first:number;last:number}>(),blobResults=new Map<string,BlobMatch>(),results:HistoricalContentSearchResult[]=[];
 const progress=():void=>options.onProgress?.({scannedSequenceSlots,scannedEvents,blobsRead,bytesRead});
 for(const session of sessionRows){checkCancelled(options);const first=await store.firstEvent(session.id);checkCancelled(options);const last=(await store.eventPage(session.id,Number.MAX_SAFE_INTEGER,1))[0];checkCancelled(options);if(first&&last)bounds.set(session.id,{first:Math.min(first.sequence,last.sequence),last:last.sequence});}
 let stopForBlobCap=false;
 for(let sessionIndex=0;sessionIndex<sessionRows.length;sessionIndex++){
  const session=sessionRows[sessionIndex]!,range=bounds.get(session.id);if(!range)continue;
  const available=range.last-range.first+1,allocation=Math.min(slotLimit-scannedSequenceSlots,available);if(allocation<=0){truncated=true;limitReached.add('sequence-slots');break;}
  const start=Math.max(range.first,range.last-allocation+1);let cursor=start===0?0:start-1,remaining=allocation;if(start>range.first){truncated=true;limitReached.add('sequence-slots');}
  const safePaths=new Set<string>(),hashes=new Map<string,string>(),blocked=new Set<string>(),strictProvenance=!!((options.excludePatterns?.length??0)||prefixes.length);
  let provenanceLost=start>range.first||range.first>1;
  const inspect=async(event:HistoryEvent,countEvent=true):Promise<void>=>{
   if(countEvent)scannedEvents++;if(event.workspaceId!==store.workspaceId||!event.path||blocked.has(event.path)||
    provenanceLost&&!safePaths.has(event.path)||!event.contentHash||!isVisible(event.path)||!validCandidate(event,session,clauses,prefixes))return;
   let blob=blobResults.get(event.contentHash);
   if(!blob){checkCancelled(options);if(blobResults.size>=blobLimit){truncated=true;limitReached.add('unique-blobs');stopForBlobCap=true;return;}if(bytesRead>=totalByteLimit){truncated=true;limitReached.add('total-bytes');stopForBlobCap=true;return;}const maxBytes=Math.min(perBlobLimit,totalByteLimit-bytesRead);let read:Awaited<ReturnType<HistoryStore['getContentBounded']>>|undefined;
    try{read=await store.getContentBounded(event.contentHash,maxBytes);}catch{read=undefined;}
    checkCancelled(options);blob={matches:false,skipped:read===undefined||!!read&&'tooLarge'in read};blobResults.set(event.contentHash,blob);if(read===undefined){skippedBlobs++;truncated=true;return;}if('tooLarge'in read){skippedBlobs++;truncated=true;limitReached.add(maxBytes===perBlobLimit?'blob-bytes':'total-bytes');return;}blobsRead++;bytesRead+=read.byteLength;const snippet=matchContent(read.text,terms);if(snippet!==undefined){blob={matches:true,snippet};blobResults.set(event.contentHash,blob);}
   }
   if(blob.matches){matched++;retain(results,{sessionId:event.sessionId,sequence:event.sequence,timestamp:event.timestamp,path:event.path,contentHash:event.contentHash,snippet:blob.snippet!},resultLimit);}
  };
  // The original baseline is the only snapshot that has not inherited a rename
  // from later history. Its exact sequence is also a valid inspection target.
  let baselineEvent:HistoryEvent|undefined,baselineFiles:Record<string,string>|undefined;
  if(range.first<=2&&range.last>=2){
   checkCancelled(options);const initial=await store.eventPage(session.id,3,3);checkCancelled(options);
   baselineEvent=initial.some(item=>item.sequence===1&&item.kind==='session-start'&&item.sessionId===session.id&&item.workspaceId===store.workspaceId)
    ?initial.find(item=>item.sequence===2&&item.kind==='workspace-baseline'&&item.sessionId===session.id&&item.workspaceId===store.workspaceId):undefined;
   if(baselineEvent){
    const allowance=Math.min(BASELINE_MANIFEST_BYTES,BASELINE_TOTAL_BYTES-baselineBytes);
    if(allowance<=0){truncated=true;limitReached.add('baseline');}
    else try{
     const read=await store.getSnapshotAt(session.id,2,allowance,BASELINE_FILE_LIMIT);checkCancelled(options);
     if(!read){truncated=true;limitReached.add('baseline');}
     else{
      baselineBytes+=read.byteLength;baselineFiles=read.snapshot.files;
      if(start<=2)for(const [name,hash] of Object.entries(baselineFiles))if(isVisible(name)){safePaths.add(name);hashes.set(name,hash);}
      for(const [name,hash] of Object.entries(baselineFiles)){
       if(stopForBlobCap)break;
       if(isVisible(name))await inspect({...baselineEvent,path:name,contentHash:hash},false);
      }
     }
    }catch(error){checkCancelled(options);baselineBytes+=allowance;truncated=true;limitReached.add('baseline');}
   }
  }else if(range.first>2){truncated=true;limitReached.add('baseline');}
  let lastTracked=start-1;
  const inspectTracked=async(event:HistoryEvent):Promise<void>=>{
   if(event.workspaceId!==store.workspaceId||event.sessionId!==session.id)throw new Error('Historical search encountered a mismatched event');
   if(event.sequence!==lastTracked+1){safePaths.clear();hashes.clear();provenanceLost=true;truncated=true;limitReached.add('provenance');}
   lastTracked=event.sequence;
   if(event.sequence===2&&event.kind==='workspace-baseline'){scannedEvents++;return;}
   const name=event.path;
   if(event.kind==='rename'){
    const origin=event.oldPath,allowed=!!origin&&isVisible(origin)&&!!name&&isVisible(name)&&safePaths.has(origin);
    const hash=allowed&&origin?hashes.get(origin):undefined;
    if(origin){safePaths.delete(origin);hashes.delete(origin);blocked.delete(origin);}if(name){safePaths.delete(name);hashes.delete(name);blocked.delete(name);}
    if(allowed&&name&&hash){safePaths.add(name);hashes.set(name,hash);await inspect({...event,path:name,contentHash:hash},false);}
    else if(name&&isVisible(name)){if(blocked.size<BASELINE_FILE_LIMIT)blocked.add(name);else{provenanceLost=true;truncated=true;limitReached.add('provenance');}}
    scannedEvents++;return;
   }
   if(name&&event.kind==='delete'){safePaths.delete(name);hashes.delete(name);blocked.delete(name);}
   if(name&&event.kind==='create'&&event.contentHash&&isVisible(name)&&!blocked.has(name)&&!provenanceLost)safePaths.add(name);
   if(name&&event.contentHash&&isVisible(name)&&(blocked.has(name)||provenanceLost&&!safePaths.has(name)||strictProvenance&&!safePaths.has(name))){
    scannedEvents++;if(validCandidate(event,session,clauses,prefixes)&&!(provenanceLost&&start>range.first&&!blocked.has(name))){truncated=true;limitReached.add('provenance');}return;
   }
   await inspect(event);
   if(name&&safePaths.has(name)&&event.contentHash&&['create','modify','save'].includes(event.kind))hashes.set(name,event.contentHash);
  };
  if(start===0&&!stopForBlobCap){checkCancelled(options);const zero=(await store.eventPage(session.id,1,1))[0];checkCancelled(options);if(zero?.sequence===0)await inspectTracked(zero);scannedSequenceSlots++;remaining--;progress();}
  while(cursor<range.last&&remaining>0&&!stopForBlobCap){checkCancelled(options);const width=Math.min(batchSize,remaining),through=Math.min(range.last,cursor+width),events=await store.eventsBetween(session.id,cursor,through,width);checkCancelled(options);for(const event of events){await inspectTracked(event);if(stopForBlobCap)break;}const consumed=through-cursor;cursor=through;remaining-=consumed;scannedSequenceSlots+=consumed;progress();}
  if(cursor<range.last&&!stopForBlobCap){truncated=true;limitReached.add('sequence-slots');}
  if(scannedSequenceSlots>=slotLimit){if(sessionRows.slice(sessionIndex+1).some(candidate=>bounds.has(candidate.id))){truncated=true;limitReached.add('sequence-slots');}break;}
  if(stopForBlobCap)break;
 }
 if(matched>resultLimit){truncated=true;limitReached.add('results');}
 checkCancelled(options);return{results,scannedSequenceSlots,scannedEvents,blobsRead,bytesRead,skippedBlobs,truncated,limitReached:[...limitReached]};
}

/** Opaque host-only continuation. No source text or cursor is persisted. */
export interface ContentSearchCursor { readonly kind:'content-search-cursor'; }
export interface ResumableContentPage extends HistoricalContentSearchPage { nextCursor?:ContentSearchCursor; }
export interface HistoricalContentPageOptions extends HistoricalContentSearchOptions {
 /** Restrict verified content to one exact recorded path in one session. */
 scope?:{sessionId:string;path:string};
}
interface ContentTraversal {
 store:HistoryStore; fingerprint:string; catalog?:HistoryCatalogCursor; catalogDone:boolean; incomplete:boolean;
 queue:Session[];
 active?:{
  session:Session; next:number; last:number; previous:number; started:boolean;
  safePaths:Set<string>; hashes:Map<string,string>; blocked:Set<string>; provenanceLost:boolean;
  baseline?:{event:HistoryEvent; entries:[string,string][]; index:number};
 };
}
const contentCursors=new WeakMap<ContentSearchCursor,ContentTraversal>();
function contentCursor(state:ContentTraversal):ContentSearchCursor{
 const cursor=Object.freeze({kind:'content-search-cursor' as const});contentCursors.set(cursor,state);return cursor;
}
function nextCatalogCursor(previous:HistoryCatalogCursor|undefined,next:HistoryCatalogCursor|undefined):boolean{
 return !!next&&Number.isFinite(next.timestamp)&&next.timestamp>=0&&/^[\w-]{1,128}$/.test(next.id)&&
  (!previous||next.timestamp<previous.timestamp||next.timestamp===previous.timestamp&&next.id>previous.id);
}

/** Scan forward within each session so visible-path provenance survives page
 * boundaries. Later snapshots never seed provenance. Catalog traversal is
 * ordered by session start and results are ordered within each returned slice.
 */
export async function searchHistoricalContentPage(store:HistoryStore,input:string,options:HistoricalContentPageOptions={},
 cursor?:ContentSearchCursor):Promise<ResumableContentPage>{
 const query=parseHistorySearchQuery(input),terms=query.clauses.filter(c=>c.field==='text').map(c=>c.value),clauses=query.clauses;
 if(!terms.length||clauses.some(c=>c.field==='checkpoint'))throw new Error('Invalid historical content query');
 const prefixes=searchRootPrefixes(options.multiRootPrefixes);
 const patterns=options.excludePatterns??[],visible=searchPathVisibility(patterns,prefixes,options.singleRoot===true),scope=options.scope;
 if(scope){
  if(typeof scope.sessionId!=='string'||!/^[\w-]{1,128}$/.test(scope.sessionId))throw new Error('Invalid content search session');
  assertSafeRestorePath(scope.path);
  if(!visible(scope.path))throw new Error('Content search path is excluded or unavailable');
 }
 const fingerprint=createHash('sha256').update(JSON.stringify([input,patterns,prefixes,options.singleRoot===true,scope?.sessionId,scope?.path])).digest('hex');
 const previous=cursor?contentCursors.get(cursor):undefined;
 if(cursor&&(!previous||previous.store!==store||previous.fingerprint!==fingerprint))throw new Error('Content search continuation is no longer valid');
 const state:ContentTraversal=previous?{...previous,queue:[...previous.queue],active:previous.active?{...previous.active,
  safePaths:new Set(previous.active.safePaths),hashes:new Map(previous.active.hashes),blocked:new Set(previous.active.blocked),baseline:previous.active.baseline?{...previous.active.baseline}:undefined}:undefined}:
  {store,fingerprint,catalogDone:false,incomplete:false,queue:[]};
 if(scope&&!previous){
  checkCancelled(options);
  const selected=await store.getSession(scope.sessionId);checkCancelled(options);
  state.catalogDone=true;if(selected?.id===scope.sessionId)state.queue.push(selected);
 }
 const slots=bounded(options.maxSequenceSlots,HISTORICAL_CONTENT_SEQUENCE_LIMIT,1,HISTORICAL_CONTENT_SEQUENCE_LIMIT);
 const blobLimit=bounded(options.maxBlobs,HISTORICAL_CONTENT_BLOB_LIMIT,1,HISTORICAL_CONTENT_BLOB_LIMIT);
 const perBlob=bounded(options.maxBlobBytes,HISTORICAL_CONTENT_PER_BLOB_BYTES,1,HISTORICAL_CONTENT_PER_BLOB_BYTES);
 const totalLimit=bounded(options.maxTotalBytes,HISTORICAL_CONTENT_TOTAL_BYTES,1,HISTORICAL_CONTENT_TOTAL_BYTES);
 const resultLimit=bounded(options.maxResults,HISTORICAL_CONTENT_RESULT_LIMIT,1,HISTORICAL_CONTENT_RESULT_LIMIT);
 const batch=bounded(options.batchSize,BATCH_SIZE,1,1000),strict=!!(patterns.length||prefixes.length||scope);
 const results:HistoricalContentSearchResult[]=[],cache=new Map<string,BlobMatch>(),limits=new Set<HistoricalContentLimit>();
 let scannedSequenceSlots=0,scannedEvents=0,blobsRead=0,bytesRead=0,chargedBytes=0,skippedBlobs=0,manifestBytes=0,catalogRows=0,paused=false;
 const progress=()=>options.onProgress?.({scannedSequenceSlots,scannedEvents,blobsRead,bytesRead});
 const inspect=async(event:HistoryEvent,session:Session,verifiedRename=false):Promise<boolean>=>{
  if(!event.path||scope&&event.path!==scope.path||!verifiedRename&&(state.active?.blocked.has(event.path)||
   state.active?.provenanceLost&&!state.active.safePaths.has(event.path))||!event.contentHash||!visible(event.path)||!validCandidate(event,session,clauses,prefixes))return true;
  let blob=cache.get(event.contentHash);
  if(!blob){
   if(cache.size>=blobLimit){limits.add('unique-blobs');return false;}
   if(chargedBytes>=totalLimit){limits.add('total-bytes');return false;}
   const allowance=Math.min(perBlob,totalLimit-chargedBytes);
   let read:Awaited<ReturnType<HistoryStore['getContentBounded']>>|undefined;
   try{read=await store.getContentBounded(event.contentHash,allowance);}catch{
    // A failed integrity check may have consumed the entire read allowance.
    chargedBytes+=allowance;read=undefined;
   }
   checkCancelled(options);
   if(read&&'tooLarge'in read&&allowance<Math.min(perBlob,totalLimit)){limits.add('total-bytes');return false;}
   blob={matches:false};
   if(!read||'tooLarge'in read){
    skippedBlobs++;state.incomplete=true;
    if(read&&'tooLarge'in read)limits.add('blob-bytes');
   }else{
    blobsRead++;bytesRead+=read.byteLength;chargedBytes+=read.byteLength;
    const snippet=matchContent(read.text,terms);if(snippet!==undefined)blob={matches:true,snippet};
   }
   cache.set(event.contentHash,blob);
  }
  if(blob.matches)results.push({sessionId:event.sessionId,sequence:event.sequence,timestamp:event.timestamp,
   path:event.path,contentHash:event.contentHash,snippet:blob.snippet!});
  return true;
 };
 const addPath=(paths:Set<string>,name:string)=>{
  if(paths.has(name))return;
  if(paths.size>=BASELINE_FILE_LIMIT){state.incomplete=true;limits.add('provenance');return;}
  paths.add(name);
 };
 while(results.length<resultLimit&&scannedSequenceSlots<slots&&catalogRows<100&&!paused){
  checkCancelled(options);
  const active=state.active;
  if(!active){
   if(!state.queue.length&&!state.catalogDone){
    const page=await store.sessionsPage(100,state.catalog,options.isCancelled);checkCancelled(options);
    if(!page.complete){state.incomplete=true;limits.add('catalog');}
    if(page.hasMore&&!nextCatalogCursor(state.catalog,page.nextCursor)){
     state.incomplete=true;limits.add('catalog');state.catalogDone=true;continue;
    }else{state.catalog=page.nextCursor;state.catalogDone=!page.hasMore;}
    state.queue.push(...page.items);
    if(!state.queue.length){if(!state.catalogDone){state.incomplete=true;limits.add('catalog');state.catalogDone=true;}continue;}
   }
   const session=state.queue.shift();if(!session)break;
   catalogRows++;
   if(!validSession(session,store.workspaceId)||!clauses.every(c=>c.field!=='session'||session.id.toLowerCase().includes(c.value)))continue;
   const first=await store.firstEvent(session.id);checkCancelled(options);
   const last=first?(await store.eventPage(session.id,Number.MAX_SAFE_INTEGER,1))[0]:undefined;checkCancelled(options);
   if(!first&&!last)continue;
   if(!first||!last||first.sessionId!==session.id||last.sessionId!==session.id||first.workspaceId!==store.workspaceId||
    last.workspaceId!==store.workspaceId||first.sequence<0||last.sequence<first.sequence){
    state.incomplete=true;limits.add('provenance');continue;
   }
   if(first.sequence>1){state.incomplete=true;limits.add('baseline');}
   state.active={session,next:first.sequence,last:last.sequence,previous:first.sequence-1,started:false,safePaths:new Set(),hashes:new Map(),blocked:new Set(),provenanceLost:first.sequence>1};
   continue;
  }
  if(active.baseline){
   const b=active.baseline;
   if(b.index>=b.entries.length){active.baseline=undefined;continue;}
   const [name,hash]=b.entries[b.index]!;
   if(!await inspect({...b.event,path:name,contentHash:hash},active.session)){paused=true;continue;}
   b.index++;continue;
  }
  if(active.next>active.last){state.active=undefined;continue;}
  const upper=Math.min(active.last,active.next+Math.min(batch,slots-scannedSequenceSlots)-1);
  const events=await store.eventsBetween(active.session.id,Math.max(0,active.next-1),upper,Math.max(1,upper-active.next+1));
  checkCancelled(options);
  if(active.next===0){const zero=(await store.eventPage(active.session.id,1,1))[0];checkCancelled(options);if(zero?.sequence===0)events.unshift(zero);}
  const bySequence=new Map(events.map(event=>[event.sequence,event]));
  while(active.next<=upper&&results.length<resultLimit&&!paused){
   const event=bySequence.get(active.next);
   if(!event||event.workspaceId!==store.workspaceId||event.sessionId!==active.session.id){
    active.safePaths.clear();active.hashes.clear();active.provenanceLost=true;state.incomplete=true;limits.add('provenance');
   }else{
    if(event.sequence===1&&event.kind==='session-start')active.started=true;
    if(event.sequence===2&&event.kind==='workspace-baseline'&&active.started){
     if(BASELINE_TOTAL_BYTES-manifestBytes<BASELINE_MANIFEST_BYTES){paused=true;limits.add('baseline');break;}
     try{
      const read=await store.getSnapshotAt(active.session.id,2,BASELINE_MANIFEST_BYTES,BASELINE_FILE_LIMIT);checkCancelled(options);
      if(!read){manifestBytes+=BASELINE_MANIFEST_BYTES;state.incomplete=true;limits.add('baseline');}
      else{
       manifestBytes+=read.byteLength;
       const entries=Object.entries(read.snapshot.files).filter(([name])=>visible(name));
       for(const [name,hash] of entries){addPath(active.safePaths,name);if(active.safePaths.has(name))active.hashes.set(name,hash);}
       active.baseline={event,entries,index:0};
      }
     }catch{checkCancelled(options);manifestBytes+=BASELINE_MANIFEST_BYTES;state.incomplete=true;limits.add('baseline');}
    }else if(event.kind==='rename'){
     const from=event.oldPath,to=event.path,allowed=!!from&&!!to&&visible(from)&&visible(to)&&active.safePaths.has(from);
     const hash=allowed&&from?active.hashes.get(from):undefined;
     // Rename notifications normally omit content. Search the verified source
     // reference at the destination sequence, following the same replay rule.
     if(hash&&to&&!await inspect({...event,path:to,contentHash:hash},active.session,true)){paused=true;break;}
     if(from){active.safePaths.delete(from);active.hashes.delete(from);active.blocked.delete(from);}
     if(to){active.safePaths.delete(to);active.hashes.delete(to);active.blocked.delete(to);}
     if(allowed&&to&&hash){addPath(active.safePaths,to);if(active.safePaths.has(to))active.hashes.set(to,hash);}
     else if(to&&visible(to)){
      if(active.blocked.size<BASELINE_FILE_LIMIT)active.blocked.add(to);
      else{active.provenanceLost=true;state.incomplete=true;limits.add('provenance');}
     }
    }else{
     const name=event.path;
     if(name&&event.kind==='delete'){active.safePaths.delete(name);active.hashes.delete(name);active.blocked.delete(name);}
     if(name&&event.kind==='create'&&event.contentHash&&visible(name)&&!active.blocked.has(name)&&!active.provenanceLost)addPath(active.safePaths,name);
     if(name&&event.contentHash&&visible(name)&&(active.blocked.has(name)||(strict||active.provenanceLost)&&!active.safePaths.has(name))){
      if(validCandidate(event,active.session,clauses,prefixes)){state.incomplete=true;limits.add('provenance');}
     }else if(!await inspect(event,active.session)){paused=true;break;}
     if(name&&active.safePaths.has(name)&&event.contentHash&&['create','modify','save'].includes(event.kind))active.hashes.set(name,event.contentHash);
    }
    scannedEvents++;
   }
   active.previous=active.next;active.next++;scannedSequenceSlots++;
   if(active.baseline)break;
  }
  progress();
 }
 checkCancelled(options);
 const more=!!state.active||state.queue.length>0||!state.catalogDone;
 if(state.incomplete&&!limits.size)limits.add('provenance');
 return{results:results.sort(compare),scannedSequenceSlots,scannedEvents,blobsRead,bytesRead,skippedBlobs,
  truncated:more||state.incomplete||limits.size>0,limitReached:[...limits],...(more?{nextCursor:contentCursor(state)}:{})};
}
