import { collectCatalogPages } from './catalogTraversal';
import * as fs from 'fs/promises';
import { createHistoricalPathVisibility } from './historicalPathAccess';
import { HistoryEvent, Session } from './model';
import { HistorySearchCancelledError, HistorySearchClause, parseHistorySearchQuery } from './historySearch';
import { HistoryStore } from './store';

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
export interface HistoricalContentSearchOptions { excludePatterns?:string[]; multiRootPrefixes?:string[]; maxSequenceSlots?:number; maxBlobs?:number; maxBlobBytes?:number; maxTotalBytes?:number; maxResults?:number; batchSize?:number; isCancelled?:()=>boolean; onProgress?:(state:HistoricalContentSearchProgress)=>void; }
export type HistoricalContentLimit='catalog'|'sessions'|'sequence-slots'|'unique-blobs'|'blob-bytes'|'total-bytes'|'results'|'baseline'|'provenance';
export interface HistoricalContentSearchPage { results:HistoricalContentSearchResult[]; scannedSequenceSlots:number; scannedEvents:number; blobsRead:number; bytesRead:number; skippedBlobs:number; truncated:boolean; limitReached:HistoricalContentLimit[]; }

interface BlobMatch { matches:boolean; snippet?:string; skipped?:boolean; }

function bounded(value:number|undefined,fallback:number,minimum:number,maximum:number):number{return value===undefined?fallback:Number.isSafeInteger(value)?Math.max(minimum,Math.min(maximum,value)):fallback;}
function checkCancelled(options:HistoricalContentSearchOptions):void{if(options.isCancelled?.())throw new HistorySearchCancelledError();}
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
 const prefixes=(options.multiRootPrefixes??[]).filter(value=>/^[0-9a-f]{12}$/i.test(value)).map(value=>value.toLowerCase()),slotLimit=bounded(options.maxSequenceSlots,HISTORICAL_CONTENT_SEQUENCE_LIMIT,1,HISTORICAL_CONTENT_SEQUENCE_LIMIT),blobLimit=bounded(options.maxBlobs,HISTORICAL_CONTENT_BLOB_LIMIT,1,HISTORICAL_CONTENT_BLOB_LIMIT),perBlobLimit=bounded(options.maxBlobBytes,HISTORICAL_CONTENT_PER_BLOB_BYTES,1,HISTORICAL_CONTENT_PER_BLOB_BYTES),totalByteLimit=bounded(options.maxTotalBytes,HISTORICAL_CONTENT_TOTAL_BYTES,1,HISTORICAL_CONTENT_TOTAL_BYTES),resultLimit=bounded(options.maxResults,HISTORICAL_CONTENT_RESULT_LIMIT,1,HISTORICAL_CONTENT_RESULT_LIMIT),batchSize=bounded(options.batchSize,BATCH_SIZE,1,1000);
 const isVisible=createHistoricalPathVisibility(options.excludePatterns??[],prefixes);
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
  const safePaths=new Set<string>(),strictProvenance=!!((options.excludePatterns?.length??0)||prefixes.length);
  const inspect=async(event:HistoryEvent,countEvent=true):Promise<void>=>{
   if(countEvent)scannedEvents++;if(event.workspaceId!==store.workspaceId||!event.path||!event.contentHash||!isVisible(event.path)||!validCandidate(event,session,clauses,prefixes))return;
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
      if(start<=2)for(const name of Object.keys(baselineFiles))if(isVisible(name))safePaths.add(name);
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
   if(strictProvenance&&event.sequence!==lastTracked+1){safePaths.clear();truncated=true;limitReached.add('provenance');}
   lastTracked=event.sequence;
   if(event.sequence===2&&event.kind==='workspace-baseline'){scannedEvents++;return;}
   const name=event.path;
   if(event.kind==='rename'){
    const origin=event.oldPath,allowed=!!origin&&isVisible(origin)&&!!name&&isVisible(name)&&(!strictProvenance||safePaths.has(origin));
    if(origin)safePaths.delete(origin);if(name)safePaths.delete(name);
    if(allowed&&name)safePaths.add(name);
    // Rename metadata can refer to the old path's bytes. It is not an
    // independent content observation at the destination.
    scannedEvents++;return;
   }
   if(name&&event.kind==='delete')safePaths.delete(name);
   if(name&&event.kind==='create'&&isVisible(name))safePaths.add(name);
   if(name&&event.contentHash&&isVisible(name)&&strictProvenance&&!safePaths.has(name)){
    scannedEvents++;if(validCandidate(event,session,clauses,prefixes)){truncated=true;limitReached.add('provenance');}return;
   }
   await inspect(event);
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
