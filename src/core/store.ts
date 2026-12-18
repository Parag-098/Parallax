import * as fs from 'fs/promises';
import { constants as fsConstants } from 'fs';
import * as path from 'path';
import { createHash, randomUUID } from 'crypto';
import * as os from 'os';
import { Checkpoint, HistoryEvent, Session, Snapshot } from './model';
import { hashContent } from './content';
import { assertStableStorageIdentity, sameStableStorageIdentity } from './storageIdentity';
import { projectSnapshotFiles, SnapshotFileProjection, UnsupportedSnapshotProjection, UnsortedSnapshotProjection } from './snapshotFileProjection';

/** Zero disables the quota. Invalid values fail closed instead of disabling it. */
export function contentQuotaBytes(value:unknown):number{
 if(typeof value!=='number'||!Number.isFinite(value)||value<0)throw new Error('Invalid content storage quota setting');
 if(value===0)return 0;
 return Math.min(16384,Math.max(16,Math.floor(value)))*1024*1024;
}

export interface HistoryCatalogCursor { timestamp:number; id:string; }
export interface HistoryCatalogPage<T> { items:T[]; hasMore:boolean; complete:boolean; nextCursor?:HistoryCatalogCursor; }
interface CatalogRow { timestamp:number; id:string; }
interface CatalogBucket { cursor?:string; complete:boolean; overflow:boolean; rows:CatalogRow[]; sourceStamp?:string; }
interface CatalogState { schemaVersion:1; fingerprint:string; sessions:CatalogBucket; checkpoints:CatalogBucket; }
interface CatalogRequest { subscribers:Set<()=>boolean>; result:Promise<unknown>; }

const eventKinds=new Set(['create','modify','delete','rename','save','checkpoint','session-start','session-end','workspace-baseline','git-commit','git-checkout','git-head','snapshot']);
const maxSnapshotBytes=256*1024*1024;
const maxSnapshotReadBytes=256*1024*1024;
// Non-streamable legacy JSON may use the full parser only within this smaller
// bound and through the same identity-checked handle as the streaming reader.
const maxLegacyProjectionBytes=8*1024*1024;
const maxValidatedContentCache=10_000;
// Publication only. Existing history remains readable under its existing limits.
// The recorder accepts text files up to 10 MiB; this generous ceiling bounds
// work on a corrupt or sparse blob supplied through a direct storage caller.
const maxPublishedBlobBytes=1024n*1024n*1024n;
function* snapshotContentHashes(files:Record<string,string>):Generator<string>{
 for(const name in files)if(Object.prototype.hasOwnProperty.call(files,name))yield files[name]!;
}
const maxSnapshotCandidates=128;
// A migration call advances a bounded batch. Legacy discovery already scans the
// directory, so larger batches avoid repeating that scan for every 32 records.
const catalogMigrationBatchSize=512;
const catalogMigrationReadConcurrency=16;
function validRelativePath(value:unknown):value is string{return typeof value==='string'&&value.length>0&&!value.includes('\\')&&!value.startsWith('/')&&!value.split('/').some(part=>part==='..'||part==='');}
function parseEvent(line:string):HistoryEvent{const value=JSON.parse(line) as Partial<HistoryEvent>;if(value.schemaVersion!==1||typeof value.id!=='string'||typeof value.workspaceId!=='string'||typeof value.sessionId!=='string'||!Number.isSafeInteger(value.sequence)||!Number.isFinite(value.timestamp)||typeof value.kind!=='string'||!eventKinds.has(value.kind))throw new Error('Invalid persisted event record');if(value.path!==undefined&&!validRelativePath(value.path)||value.oldPath!==undefined&&!validRelativePath(value.oldPath))throw new Error('Invalid persisted event path');if(value.contentHash!==undefined&&!/^[a-f0-9]{64}$/.test(value.contentHash)||value.previousHash!==undefined&&!/^[a-f0-9]{64}$/.test(value.previousHash))throw new Error('Invalid persisted content reference');return value as HistoryEvent;}

function isJsonIndexKey(key:string):boolean{const numeric=Number(key);return String(numeric)===key&&Number.isInteger(numeric)&&numeric>=0&&numeric<=0xffff_fffe;}
function snapshotJsonKeys(files:Record<string,string>):string[]{
 const localeSorted=Object.keys(files).sort((left,right)=>left.localeCompare(right)),indices=localeSorted.filter(isJsonIndexKey);if(!indices.length)return localeSorted;
 indices.sort((left,right)=>Number(left)-Number(right));const indexSet=new Set(indices);return[...indices,...localeSorted.filter(key=>!indexSet.has(key))];
}
function updateSnapshotFilesHash(hash:ReturnType<typeof createHash>,files:Record<string,string>,keys:readonly string[]):void{
 hash.update('{');for(let index=0;index<keys.length;index++){const key=keys[index]!;if(index)hash.update(',');hash.update(JSON.stringify(key));hash.update(':');hash.update(JSON.stringify(files[key]!));}hash.update('}');
}
export function snapshotHash(files:Record<string,string>,complete:boolean,omittedPaths:string[]=[],omissionsTruncated=false,keys=snapshotJsonKeys(files)):string{
 const omissions=[...new Set(omittedPaths)].sort(),hash=createHash('sha256'),wrapped=complete||omissions.length>0||omissionsTruncated;
 if(wrapped){hash.update('{"inventoryComplete":');hash.update(JSON.stringify(complete));hash.update(',"files":');}
 updateSnapshotFilesHash(hash,files,keys);
 if(omissions.length){hash.update(',"omittedPaths":');hash.update(JSON.stringify(omissions));}
 if(omissionsTruncated)hash.update(',"omissionsTruncated":true');if(wrapped)hash.update('}');return hash.digest('hex');
}
export async function assertHistoryImportComplete(root:string,allowPendingMerge=false,allowPendingDeletion=false):Promise<void>{
 try{await fs.lstat(path.join(root,'.parallax-history-import-incomplete'));throw new Error('History import is incomplete; inspect the staged directory before using it');}
 catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
 if(!allowPendingDeletion){
  try{await fs.lstat(path.join(root,'.parallax-history-deletion-pending'));throw new Error('History deletion is pending; recover it before using this store');}
  catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
 }
 if(!allowPendingMerge){
  try{await fs.lstat(path.join(root,'.parallax-history-merge-pending'));throw new Error('History merge is pending; recover it before using this store');}
  catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
 }
}
export class HistoryStore {
 private readonly catalogRequests=new Map<string,CatalogRequest>();
 private catalogMigrationTail:Promise<void>=Promise.resolve();
 private activeCatalogReads=0;
 private readonly catalogReadWaiters:Array<()=>void>=[];
 private queue: Promise<unknown> = Promise.resolve();
 private contentBytes?:number;
 private validatingImport=false;
 private recoveringMerge=false;
 private recoveringDeletion=false;
 private quotaWarningSent=false;
 private leaseRelease?:Promise<void>;
 private lease?:{token:string};
 constructor(private readonly root: string, readonly workspaceId: string, private readonly readOnly = false,
  private readonly contentQuota?:()=>number, private readonly onContentQuotaExceeded?:(limit:number)=>void) {}
 /** Read-only validation of a newly staged directory before its marker is removed. */
 static forImportValidation(root:string,workspaceId:string):HistoryStore{
  const store=new HistoryStore(root,workspaceId,true);store.validatingImport=true;return store;
 }
 /** Only the exclusive merge recovery workflow may open a pending store for writing. */
 static forMergeRecovery(root:string,workspaceId:string):HistoryStore{
  const store=new HistoryStore(root,workspaceId);store.recoveringMerge=true;return store;
 }
 /** Only the exclusive deletion recovery workflow may open a pending deletion. */
 static forDeletionRecovery(root:string,workspaceId:string):HistoryStore{
  const store=new HistoryStore(root,workspaceId);store.recoveringDeletion=true;return store;
 }
 private async assertCompleteImport():Promise<void>{
  if(!this.validatingImport)await assertHistoryImportComplete(this.root,this.recoveringMerge,this.recoveringDeletion);
 }
 /** Location supplied by the extension, never by a webview message. */
 get storageDirectory(): string { return this.root; }
 private async ensure(): Promise<void> { await this.assertCompleteImport();if(!this.readOnly)await fs.mkdir(path.join(this.root, 'content'), { recursive: true }); await this.ensureSchema(); }
 private schemaTask?:Promise<void>;
 private async ensureSchema():Promise<void>{if(this.schemaTask)return this.schemaTask;this.schemaTask=(async()=>{const file=path.join(this.root,'schema.json');let version=1;try{const parsed=JSON.parse(await fs.readFile(file,'utf8')) as {version?:unknown};if(typeof parsed.version!=='number'||!Number.isSafeInteger(parsed.version)||parsed.version<1||parsed.version>2)throw new Error('Unsupported Parallax storage schema');version=parsed.version;}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
  if(version===1&&!this.readOnly){ // Version 1 already uses the current content/event encoding; v2 adds an explicit, recoverable schema marker.
   try{await this.atomic(file,JSON.stringify({version:2,migratedAt:Date.now(),from:1}));}
   catch(error){try{const current=JSON.parse(await fs.readFile(file,'utf8')) as {version?:unknown};if(current.version!==2)throw error;}catch{throw error;}}
  }
 })();try{await this.schemaTask;}catch(error){this.schemaTask=undefined;throw error;}}
 private assertWritable():void { if(this.readOnly)throw new Error('History store is read only'); }
 private async atomic(file: string, data: string, canPublish?:()=>boolean): Promise<void> {
  this.assertWritable();await this.assertCompleteImport();
  if(canPublish&&!canPublish())throw new Error('Snapshot publication cancelled');
  const temp=`${file}.${randomUUID()}.tmp`;
  await fs.writeFile(temp,data,{encoding:'utf8',flag:'wx'});
  try{if(canPublish&&!canPublish())throw new Error('Snapshot publication cancelled');await fs.rename(temp,file);}
  catch(error){await fs.unlink(temp).catch(()=>undefined);throw error;}
 }
 private async readBoundedJson(file:string,maxBytes=64*1024):Promise<unknown>{const before=await fs.lstat(file);if(!before.isFile()||before.isSymbolicLink()||before.size>maxBytes)throw new Error('History metadata record is not a bounded regular file');const flags=fsConstants.O_RDONLY|(process.platform!=='win32'&&typeof fsConstants.O_NOFOLLOW==='number'?fsConstants.O_NOFOLLOW:0),handle=await fs.open(file,flags);try{const info=await handle.stat();if(!info.isFile()||info.size>maxBytes)throw new Error('History metadata record is not a bounded regular file');const bytes=Buffer.alloc(info.size);let offset=0;while(offset<bytes.length){const read=await handle.read(bytes,offset,bytes.length-offset,offset);if(!read.bytesRead)throw new Error('History metadata changed during read');offset+=read.bytesRead;}const extra=Buffer.alloc(1),tail=await handle.read(extra,0,1,bytes.length);if(tail.bytesRead)throw new Error('History metadata grew beyond its read bound');return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}finally{await handle.close();}}
 private async readSnapshotJson(file:string,maxBytes:number,onBytesRead:(size:number)=>void):Promise<unknown>{
  const before=await fs.lstat(file);
  if(!before.isFile()||before.isSymbolicLink()||before.size>maxSnapshotBytes||before.size>maxBytes)throw new Error('Snapshot is not a bounded regular file');
  const flags=fsConstants.O_RDONLY|(process.platform!=='win32'&&typeof fsConstants.O_NOFOLLOW==='number'?fsConstants.O_NOFOLLOW:0),handle=await fs.open(file,flags);
  try{
   const info=await handle.stat();if(!info.isFile()||info.size>maxSnapshotBytes||info.size>maxBytes)throw new Error('Snapshot is not a bounded regular file');onBytesRead(info.size);
   const bytes=Buffer.alloc(info.size);let offset=0;
   while(offset<bytes.length){const read=await handle.read(bytes,offset,bytes.length-offset,offset);if(!read.bytesRead)throw new Error('Snapshot changed during read');offset+=read.bytesRead;}
   const extra=Buffer.alloc(1),tail=await handle.read(extra,0,1,bytes.length);if(tail.bytesRead)throw new Error('Snapshot grew beyond its read bound');
   return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  }finally{await handle.close();}
 }
 private validSnapshot(value:unknown,sessionId:string,throughSequence:number):value is Snapshot{
  if(!value||typeof value!=='object')return false;const snapshot=value as Partial<Snapshot>;
  if(snapshot.schemaVersion!==1||snapshot.sessionId!==sessionId||!Number.isSafeInteger(snapshot.sequence)||snapshot.sequence!<0||snapshot.sequence!>throughSequence||!Number.isFinite(snapshot.timestamp)||snapshot.timestamp!<0||!snapshot.files||typeof snapshot.files!=='object'||Array.isArray(snapshot.files))return false;
  const files=snapshot.files as Record<string,string>,keys=snapshotJsonKeys(files);
  return keys.every(file=>validRelativePath(file)&&typeof files[file]==='string'&&/^[a-f0-9]{64}$/.test(files[file]!))&&
   (snapshot.inventoryComplete===undefined||typeof snapshot.inventoryComplete==='boolean')&&
   (snapshot.omittedPaths===undefined||Array.isArray(snapshot.omittedPaths)&&snapshot.omittedPaths.length<=500&&snapshot.omittedPaths.every(file=>validRelativePath(file)))&&
   (snapshot.omissionsTruncated===undefined||typeof snapshot.omissionsTruncated==='boolean')&&
   snapshot.fingerprint===snapshotHash(files,snapshot.inventoryComplete===true,snapshot.omittedPaths,snapshot.omissionsTruncated===true,keys);
 }
 /** Read one exact, fingerprint-validated snapshot without scanning the storage directory. */
 async getSnapshotAt(sessionId:string,sequence:number,maxBytes:number,maxFiles:number):Promise<{snapshot:Snapshot;byteLength:number}|undefined>{
  if(!/^[\w-]{1,128}$/.test(sessionId)||!Number.isSafeInteger(sequence)||sequence<0||
   !Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>maxSnapshotReadBytes||!Number.isSafeInteger(maxFiles)||maxFiles<0)
   throw new Error('Invalid exact snapshot request');
  await this.ensure();let byteLength=0;
  try{
   const value=await this.readSnapshotJson(path.join(this.root,`snapshot-${sessionId}-${sequence}.json`),maxBytes,size=>{byteLength=size;});
   if(!this.validSnapshot(value,sessionId,sequence)||value.sequence!==sequence||Object.keys(value.files).length>maxFiles)
    throw new Error('Invalid or oversized exact snapshot');
   return{snapshot:value,byteLength};
  }catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw error;}
 }
 private async snapshotCandidateNames(sessionId:string,throughSequence:number,maxTotalBytes:number,maxCandidates:number,maxFiles:number):Promise<{name:string;sequence:number}[]>{
  if(!/^[\w-]{1,128}$/.test(sessionId)||!Number.isSafeInteger(throughSequence)||throughSequence<0||!Number.isSafeInteger(maxTotalBytes)||maxTotalBytes<1||maxTotalBytes>maxSnapshotReadBytes||!Number.isSafeInteger(maxCandidates)||maxCandidates<1||maxCandidates>maxSnapshotCandidates||!Number.isSafeInteger(maxFiles)||maxFiles<0)throw new Error('Invalid snapshot candidate request');
  await this.ensure();const prefix='snapshot-'+sessionId+'-',candidates:{name:string;sequence:number}[]=[],directory=await fs.opendir(this.root);
  try{for await(const entry of directory){if(!entry.isFile()||!entry.name.startsWith(prefix)||!entry.name.endsWith('.json'))continue;const sequenceText=entry.name.slice(prefix.length,-'.json'.length),sequence=Number(sequenceText);if(String(sequence)!==sequenceText||!Number.isSafeInteger(sequence)||sequence<0||sequence>throughSequence)continue;const candidate={name:entry.name,sequence},insert=candidates.findIndex(item=>sequence>item.sequence);if(insert<0){if(candidates.length<maxCandidates)candidates.push(candidate);}else{candidates.splice(insert,0,candidate);if(candidates.length>maxCandidates)candidates.pop();}}}finally{await directory.close().catch(()=>undefined);}
  return candidates;
 }
 async *snapshotCandidates(sessionId:string,throughSequence=Number.MAX_SAFE_INTEGER,maxTotalBytes=maxSnapshotReadBytes,maxCandidates=maxSnapshotCandidates,maxFiles=Number.MAX_SAFE_INTEGER):AsyncGenerator<Snapshot>{
  const candidates=await this.snapshotCandidateNames(sessionId,throughSequence,maxTotalBytes,maxCandidates,maxFiles);let bytesRead=0;
  for(const candidate of candidates){const remaining=maxTotalBytes-bytesRead;if(remaining<=0)break;try{const value=await this.readSnapshotJson(path.join(this.root,candidate.name),remaining,size=>{bytesRead+=size;});const files=value&&typeof value==='object'&&!Array.isArray(value)?(value as {files?:unknown}).files:undefined;if(files&&typeof files==='object'&&!Array.isArray(files)&&Object.keys(files).length<=maxFiles&&this.validSnapshot(value,sessionId,throughSequence)&&value.sequence===candidate.sequence)yield value;}catch{/* Ignore corrupt accelerators; continue with an older candidate. */}}
 }
 /** Only the selected references are retained for canonical snapshots. */
 async *projectedSnapshotCandidates(sessionId:string,throughSequence:number,requestedPath:string,select:(sequence:number)=>Promise<ReadonlySet<string>>,
  maxTotalBytes=maxSnapshotReadBytes,maxCandidates=maxSnapshotCandidates,maxFiles=Number.MAX_SAFE_INTEGER):AsyncGenerator<SnapshotFileProjection>{
  yield* this.snapshotFileProjections(sessionId,throughSequence,requestedPath,select,maxTotalBytes,maxCandidates,maxFiles);
 }
 /** Project a complete manifest without materializing its JSON text or object. */
 async *workspaceSnapshotCandidates(sessionId:string,throughSequence:number,maxTotalBytes:number|undefined,maxFiles:number,maxPathBytes:number):AsyncGenerator<SnapshotFileProjection>{
  yield* this.snapshotFileProjections(sessionId,throughSequence,undefined,async()=>undefined,maxTotalBytes,maxSnapshotCandidates,maxFiles,maxPathBytes);
 }
 private async *snapshotFileProjections(sessionId:string,throughSequence:number,requestedPath:string|undefined,select:(sequence:number)=>Promise<ReadonlySet<string>|undefined>,
  maxTotalBytes=maxSnapshotReadBytes,maxCandidates=maxSnapshotCandidates,maxFiles=Number.MAX_SAFE_INTEGER,maxPathBytes=Number.MAX_SAFE_INTEGER):AsyncGenerator<SnapshotFileProjection>{
  const candidates=await this.snapshotCandidateNames(sessionId,throughSequence,maxTotalBytes,maxCandidates,maxFiles);let bytesRead=0;
  for(const candidate of candidates){
   const remaining=maxTotalBytes-bytesRead;if(remaining<=0)break;
   let selecting=false;
   const selectValidated=async():Promise<ReadonlySet<string>|undefined>=>{
    selecting=true;const wanted=await select(candidate.sequence);selecting=false;return wanted;
   };
   try{
    const file=path.join(this.root,candidate.name);
     const before=await fs.lstat(file,{bigint:true});
     if(!before.isFile()||before.isSymbolicLink()||before.size>BigInt(remaining))throw new Error('Snapshot is not a bounded regular file');
     assertStableStorageIdentity(before);
     const flags=fsConstants.O_RDONLY|(process.platform==='win32'?0:fsConstants.O_NOFOLLOW??0);
     const handle=await fs.open(file,flags);
     let projected:SnapshotFileProjection;
     try{
      const opened=await handle.stat({bigint:true});
      if(!opened.isFile()||!sameStableStorageIdentity(before,opened)||opened.size!==before.size)throw new Error('Snapshot changed during read');
      const size=Number(opened.size);bytesRead+=size;
      const chunks=async function*():AsyncGenerator<Uint8Array>{
       let offset=0;
       while(offset<size){const buffer=Buffer.allocUnsafe(Math.min(64*1024,size-offset)),read=await handle.read(buffer,0,buffer.length,offset);
        if(!read.bytesRead)throw new Error('Snapshot changed during read');offset+=read.bytesRead;yield buffer.subarray(0,read.bytesRead);}
      };
      let legacyUnsorted=false,legacySnapshot:Snapshot|undefined;
      const project=async(wanted:ReadonlySet<string>|undefined):Promise<SnapshotFileProjection>=>{
       if(!legacySnapshot){
        try{
         if(legacyUnsorted)return await projectSnapshotFiles(chunks(),sessionId,candidate.sequence,wanted,maxFiles,true,maxPathBytes);
         try{return await projectSnapshotFiles(chunks(),sessionId,candidate.sequence,wanted,maxFiles,false,maxPathBytes);}
         catch(error){
          if(!(error instanceof UnsortedSnapshotProjection))throw error;
          legacyUnsorted=true;
          return await projectSnapshotFiles(chunks(),sessionId,candidate.sequence,wanted,maxFiles,true,maxPathBytes);
         }
        }catch(error){
         if(!(error instanceof UnsupportedSnapshotProjection)||size>maxLegacyProjectionBytes)throw error;
         const bytes=Buffer.alloc(size);let offset=0;
         for await(const chunk of chunks()){bytes.set(chunk,offset);offset+=chunk.length;}
         const value:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
         const files=value&&typeof value==='object'&&!Array.isArray(value)?(value as {files?:unknown}).files:undefined;
         if(!files||typeof files!=='object'||Array.isArray(files)||Object.keys(files).length>maxFiles||
          !this.validSnapshot(value,sessionId,candidate.sequence)||value.sequence!==candidate.sequence)
          throw new Error('Invalid legacy snapshot');
         legacySnapshot=value;
        }
       }
       const files=new Map<string,string>();
       let pathBytes=0;
       for(const name in legacySnapshot!.files)if(Object.prototype.hasOwnProperty.call(legacySnapshot!.files,name)&&(!wanted||wanted.has(name))){
        if(!wanted&&(pathBytes+=Buffer.byteLength(name,'utf8'))>maxPathBytes)throw new Error('Snapshot exceeds the path byte limit');
        files.set(name,legacySnapshot!.files[name]!);
       }
       return{sequence:candidate.sequence,files,inventoryComplete:legacySnapshot!.inventoryComplete,
        omittedPaths:legacySnapshot!.omittedPaths,omissionsTruncated:legacySnapshot!.omissionsTruncated};
      };
      projected=await project(requestedPath===undefined?undefined:new Set([requestedPath]));
      // Validate the snapshot before scanning the event tail. Rename endpoints
      // may require a second pass through the same validated file.
      const wanted=await selectValidated();
      if(wanted&&[...wanted].some(name=>name!==requestedPath))
       projected=await project(wanted);
      const after=await handle.stat({bigint:true}),located=await fs.lstat(file,{bigint:true});
      if(!sameStableStorageIdentity(opened,after)||!sameStableStorageIdentity(opened,located)||located.isSymbolicLink()||
       after.size!==opened.size||after.mtimeNs!==opened.mtimeNs||after.ctimeNs!==opened.ctimeNs)throw new Error('Snapshot changed during read');
     }finally{await handle.close();}
     yield projected;
   }catch(error){
    // A failed event-tail scan cannot be repaired by retrying every older anchor.
    if(selecting)throw error;
    // Invalid snapshots cannot seed reconstruction.
   }
  }
 }
 private catalogRoot():string{return path.join(this.root,'catalog-v1');}
 /** Share identical work while keeping cancellation independent for each caller. */
 private async catalogRequest<T>(key:string,action:(cancelled:()=>boolean)=>Promise<T>,isCancelled?:()=>boolean):Promise<T|undefined>{
  if(isCancelled?.())return undefined;
  let request=this.catalogRequests.get(key);
  if(!request){
   const subscribers=new Set<()=>boolean>();
   const cancelled=()=>subscribers.size===0||[...subscribers].every(check=>check());
   const result=Promise.resolve().then(()=>cancelled()?undefined:action(cancelled));
   request={subscribers,result};this.catalogRequests.set(key,request);
   const current=request;
   const remove=()=>{if(this.catalogRequests.get(key)===current)this.catalogRequests.delete(key);};
   void result.then(remove,remove);
  }
  const subscriber=()=>isCancelled?.()===true;request.subscribers.add(subscriber);
  let timer:NodeJS.Timeout|undefined;
  try{
   if(!isCancelled)return await request.result as T|undefined;
   return await new Promise<T|undefined>((resolve,reject)=>{
    timer=setInterval(()=>{if(subscriber())resolve(undefined);},25);
    request!.result.then(value=>resolve(subscriber()?undefined:value as T|undefined),reject);
   });
  }finally{
   if(timer)clearInterval(timer);
   request.subscribers.delete(subscriber);
   // A new caller should start fresh after all previous callers cancel.
   if(request.subscribers.size===0&&this.catalogRequests.get(key)===request)this.catalogRequests.delete(key);
  }
 }
 /** Bound source metadata reads across overlapping catalog requests for this store. */
 private async readCatalogMetadata(file:string):Promise<unknown>{
  if(this.activeCatalogReads>=catalogMigrationReadConcurrency)
   await new Promise<void>(resolve=>this.catalogReadWaiters.push(resolve));
  else this.activeCatalogReads++;
  try{return await this.readBoundedJson(file);}
  finally{const next=this.catalogReadWaiters.shift();if(next)next();else this.activeCatalogReads--;}
 }
 private async catalogPageRequest<T extends object>(key:string,action:(cancelled:()=>boolean)=>Promise<HistoryCatalogPage<T>>,
  isCancelled?:()=>boolean):Promise<HistoryCatalogPage<T>>{
  const page=await this.catalogRequest(key,action,isCancelled);
  if(!page)return{items:[],hasMore:true,complete:false};
  return{...page,items:page.items.map(item=>({...item})),...(page.nextCursor?{nextCursor:{...page.nextCursor}}:{})};
 }
 private validateCatalogPage(kind:'session'|'checkpoint',limit:number,before?:HistoryCatalogCursor):void{
  if(!Number.isSafeInteger(limit)||limit<1||limit>1000||before&&
   (!Number.isFinite(before.timestamp)||before.timestamp<0||typeof before.id!=='string'||!/^[-\w]{1,128}$/.test(before.id)))
   throw new Error(`Invalid ${kind} catalog page`);
 }
 async sessionsPage(limit=100,before?:HistoryCatalogCursor,isCancelled?:()=>boolean):Promise<HistoryCatalogPage<Session>>{
  this.validateCatalogPage('session',limit,before);
  const cursor=before?{...before}:undefined;
  return this.catalogPageRequest(JSON.stringify(['sessions',limit,cursor?.timestamp,cursor?.id]),
   cancelled=>this.sessionsPageUnshared(limit,cursor,cancelled),isCancelled);
 }
 async checkpointsPage(limit=200,before?:HistoryCatalogCursor,isCancelled?:()=>boolean):Promise<HistoryCatalogPage<Checkpoint>>{
  this.validateCatalogPage('checkpoint',limit,before);
  const cursor=before?{...before}:undefined;
  return this.catalogPageRequest(JSON.stringify(['checkpoints',limit,cursor?.timestamp,cursor?.id]),
   cancelled=>this.checkpointsPageUnshared(limit,cursor,cancelled),isCancelled);
 }
 async sessionCheckpointsPage(sessionId:string,limit=100,before?:HistoryCatalogCursor,isCancelled?:()=>boolean):Promise<HistoryCatalogPage<Checkpoint>>{
  if(typeof sessionId!=='string'||!/^[\w-]{1,128}$/.test(sessionId))throw new Error('Invalid session checkpoint catalog page');
  this.validateCatalogPage('checkpoint',limit,before);
  const cursor=before?{...before}:undefined;
  return this.catalogPageRequest(JSON.stringify(['session-checkpoints',sessionId,limit,cursor?.timestamp,cursor?.id]),
   cancelled=>this.sessionCheckpointsPageUnshared(sessionId,limit,cursor,cancelled),isCancelled);
 }
 private catalogStatePath():string{return path.join(this.catalogRoot(),'state.json');}
 private emptyCatalogState():CatalogState{const state:CatalogState={schemaVersion:1,fingerprint:'',sessions:{complete:false,overflow:false,rows:[]},checkpoints:{complete:false,overflow:false,rows:[]}};state.fingerprint=this.catalogFingerprint(state);return state;}
 private async catalogSourceStamp(maxEntries=100_000,isCancelled?:()=>boolean):Promise<string>{
  // Directory timestamps can repeat on some filesystems. Stream authoritative
  // names so legacy additions are detected without retaining the directory.
  let scanned=0,count=0,aggregate=0n;const mask=(1n<<256n)-1n,directory=await fs.opendir(this.root);
  try{for await(const entry of directory){
   if(isCancelled?.()||++scanned>Math.min(maxEntries,100_000))return '';
   if(!entry.isFile()||!/^(?:session|checkpoint)-[\w-]{1,128}\.json$/.test(entry.name))continue;
   const digest=createHash('sha256').update(entry.name,'utf8').digest('hex');
   aggregate=(aggregate+BigInt(`0x${digest}`))&mask;count++;
  }}finally{await directory.close().catch(()=>undefined);}
  return`names-v1:${count}:${aggregate.toString(16).padStart(64,'0')}`;
 }
 private async reclaimOrphanedCatalogClaim(file:string,host:string):Promise<boolean>{
  // A claim can be empty while its creator is suspended after exclusive open.
  // Recover only a complete, local owner record whose process is known dead.
  const deadOwner=async()=>{
   try{
    const stat=await fs.lstat(file,{bigint:true});assertStableStorageIdentity(stat);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>1024n||BigInt(Date.now()-30_000)*1_000_000n<=stat.mtimeNs)return undefined;
    const owner=await this.readBoundedJson(file,1024) as {token?:unknown;pid?:unknown;host?:unknown};
    if(!owner||typeof owner.token!=='string'||!owner.token||owner.host!==host||!Number.isSafeInteger(owner.pid)||(owner.pid as number)<=0)return undefined;
    try{process.kill(owner.pid as number,0);return undefined;}catch(error){if((error as NodeJS.ErrnoException).code!=='ESRCH')return undefined;}
    return stat;
   }catch{return undefined;}
  };
  const observed=await deadOwner();if(!observed)return false;
  // Serialize removals so two recoverers cannot remove a newly created claim.
  // An abandoned recovery guard requires manual inspection after hosts stop.
  const guard=`${file}.recover`;let identity:{dev:bigint;ino:bigint};
  try{identity=await this.createLeaseFile(guard,{token:randomUUID(),pid:process.pid,host});}
  catch(error){if((error as NodeJS.ErrnoException).code==='EEXIST')return false;throw error;}
  try{
   const current=await deadOwner();
   if(!current||!sameStableStorageIdentity(current,observed)||current.size!==observed.size||current.mtimeNs!==observed.mtimeNs)return false;
   await fs.unlink(file);return true;
  }finally{await this.removeOwnedLeaseFile(guard,identity);}
 }
 private catalogFingerprint(state:CatalogState):string{return hashContent(JSON.stringify({schemaVersion:state.schemaVersion,sessions:state.sessions,checkpoints:state.checkpoints}));}
 private async saveCatalogState(state:CatalogState):Promise<void>{state.fingerprint=this.catalogFingerprint(state);await this.atomic(this.catalogStatePath(),JSON.stringify(state));}
 private async readCatalogState():Promise<CatalogState>{const fallback=this.emptyCatalogState();try{const value=await this.readBoundedJson(this.catalogStatePath(),512*1024) as CatalogState;const validBucket=(bucket:CatalogBucket):boolean=>!!bucket&&typeof bucket.complete==='boolean'&&typeof bucket.overflow==='boolean'&&(bucket.cursor===undefined||typeof bucket.cursor==='string')&&(bucket.sourceStamp===undefined||typeof bucket.sourceStamp==='string')&&Array.isArray(bucket.rows)&&bucket.rows.length<=1000&&bucket.rows.every((row,index)=>!!row&&typeof row==='object'&&typeof row.id==='string'&&/^[\w-]{1,128}$/.test(row.id)&&Number.isFinite(row.timestamp)&&row.timestamp>=0&&row.timestamp<=8_640_000_000_000_000&&(index===0||bucket.rows[index-1]!.timestamp>row.timestamp||bucket.rows[index-1]!.timestamp===row.timestamp&&bucket.rows[index-1]!.id<row.id))&&new Set(bucket.rows.map(row=>row.id)).size===bucket.rows.length;if(value.schemaVersion!==1||typeof value.fingerprint!=='string'||!validBucket(value.sessions)||!validBucket(value.checkpoints)||value.fingerprint!==this.catalogFingerprint(value))return fallback;return value;}catch{return fallback;}}
 private insertCatalogRow(state:CatalogState,kind:'sessions'|'checkpoints',timestamp:number,id:string):void{if(!Number.isFinite(timestamp)||timestamp<0||timestamp>8_640_000_000_000_000||!/^[\w-]{1,128}$/.test(id))return;const rows=state[kind].rows,existing=rows.findIndex(row=>row.id===id);if(existing>=0){if(rows[existing]!.timestamp===timestamp)return;rows.splice(existing,1);}rows.push({timestamp,id});rows.sort((a,b)=>b.timestamp-a.timestamp||(a.id<b.id?-1:a.id>b.id?1:0));if(rows.length>1000){rows.length=1000;state[kind].overflow=true;}}
 private insertMigratedCatalogRows(state:CatalogState,kind:'sessions'|'checkpoints',incoming:CatalogRow[]):void{
  const bucket=state[kind],byId=new Map(bucket.rows.map(row=>[row.id,row]));
  for(const row of incoming)if(Number.isFinite(row.timestamp)&&row.timestamp>=0&&row.timestamp<=8_640_000_000_000_000&&/^[\w-]{1,128}$/.test(row.id))byId.set(row.id,row);
  const rows=[...byId.values()].sort((a,b)=>b.timestamp-a.timestamp||(a.id<b.id?-1:a.id>b.id?1:0));
  if(rows.length>1000)bucket.overflow=true;
  bucket.rows=rows.slice(0,1000);
 }
 private async withCatalogLock<T>(wait:boolean,action:()=>Promise<T>,isCancelled?:()=>boolean):Promise<T|undefined>{
  this.assertWritable();
  await fs.mkdir(this.catalogRoot(),{recursive:true});
  const lockPath=path.join(this.catalogRoot(),'catalog.lock'),reclaimPath=`${lockPath}.reclaim`,token=randomUUID(),host=os.hostname(),attempts=wait?500:1,delay=()=>new Promise<void>(resolve=>setTimeout(resolve,10));
  const provenDead=(owner:{token?:unknown;pid?:unknown;host?:unknown}|undefined):boolean=>{
   if(!owner||typeof owner.token!=='string'||!owner.token||owner.host!==host||!Number.isSafeInteger(owner.pid)||(owner.pid as number)<=0)return false;
   try{process.kill(owner.pid as number,0);return false;}catch(error){return(error as NodeJS.ErrnoException).code==='ESRCH';}
  };
  const removeOwnedFile=async(file:string,expectedToken:string):Promise<void>=>{try{const current=JSON.parse(await fs.readFile(file,'utf8')) as {token?:string};if(current.token===expectedToken)await fs.unlink(file);}catch{/* A competing process already recovered the claim. */}};
  let acquired=false;
  for(let attempt=0;attempt<attempts;attempt++){
   if(isCancelled?.())return undefined;
   if(await fs.access(reclaimPath).then(()=>true,()=>false)){const recovered=await this.reclaimOrphanedCatalogClaim(reclaimPath,host);if(!recovered&&attempt+1<attempts)await delay();continue;}
   let lockHandle:Awaited<ReturnType<typeof fs.open>>|undefined;
   try{
    lockHandle=await fs.open(lockPath,'wx');
    await lockHandle.writeFile(JSON.stringify({token,pid:process.pid,host,createdAt:Date.now()}));
    await lockHandle.close();lockHandle=undefined;
    if(await fs.access(reclaimPath).then(()=>true,()=>false)){await removeOwnedFile(lockPath,token);if(attempt+1<attempts)await delay();continue;}
    acquired=true;break;
   }catch(error){
    if(lockHandle){await lockHandle.close().catch(()=>undefined);await removeOwnedFile(lockPath,token);}
    if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;
    const observed=await fs.lstat(lockPath,{bigint:true}).catch(()=>undefined);let owner:{token?:string;pid?:number;host?:string}|undefined;
    try{owner=await this.readBoundedJson(lockPath,1024) as typeof owner;}catch{/* An incomplete owner may still be initializing. */}
    if(observed?.isFile()&&!observed.isSymbolicLink()&&sameStableStorageIdentity(observed,observed)&&BigInt(Date.now()-30_000)*1_000_000n>observed.mtimeNs&&provenDead(owner)){
     const reclaimToken=randomUUID();let reclaimHandle:Awaited<ReturnType<typeof fs.open>>|undefined;
     try{reclaimHandle=await fs.open(reclaimPath,'wx');await reclaimHandle.writeFile(JSON.stringify({token:reclaimToken,pid:process.pid,host,createdAt:Date.now()}));await reclaimHandle.close();reclaimHandle=undefined;}
     catch(error){if(reclaimHandle)await reclaimHandle.close().catch(()=>undefined);if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;if(attempt+1<attempts)await delay();continue;}
     try{
      const currentStat=await fs.lstat(lockPath,{bigint:true}).catch(()=>undefined);let currentOwner:{token?:string;pid?:number;host?:string}|undefined;
      try{currentOwner=await this.readBoundedJson(lockPath,1024) as typeof currentOwner;}catch{/* Incomplete ownership cannot be reclaimed. */}
      const sameFile=!!observed&&!!currentStat&&sameStableStorageIdentity(observed,currentStat)&&observed.size===currentStat.size&&observed.mtimeNs===currentStat.mtimeNs;
      const sameOwner=!!owner&&currentOwner?.token===owner.token&&currentOwner?.pid===owner.pid&&currentOwner?.host===owner.host;
      const stillExpired=currentStat!==undefined&&BigInt(Date.now()-30_000)*1_000_000n>currentStat.mtimeNs&&provenDead(currentOwner);
      if(sameFile&&sameOwner&&stillExpired)await fs.unlink(lockPath).catch(()=>undefined);
     }finally{await removeOwnedFile(reclaimPath,reclaimToken);}
    }else if(attempt+1<attempts)await delay();
   }
  }
  if(!acquired)return undefined;
  try{return await action();}finally{await removeOwnedFile(lockPath,token);}
 }
 private async writeCatalogEntry(kind:'sessions'|'checkpoints',timestamp:number,id:string):Promise<void>{const saved=await this.withCatalogLock(true,async()=>{const state=await this.readCatalogState();this.insertCatalogRow(state,kind,timestamp,id);await this.saveCatalogState(state);return true;});if(!saved)throw new Error('Could not update Parallax catalog index');}
 private async invalidateCatalog(kind:'sessions'|'checkpoints',stale?:CatalogRow):Promise<void>{await this.withCatalogLock(true,async()=>{const state=await this.readCatalogState();state[kind].cursor=undefined;state[kind].complete=false;state[kind].sourceStamp=undefined;if(stale)state[kind].rows=state[kind].rows.filter(row=>row.id!==stale.id);await this.saveCatalogState(state);});}
 private async nextLegacyCatalogNames(kind:'sessions'|'checkpoints',cursor:string|undefined,limit:number,isCancelled?:()=>boolean):Promise<string[]|undefined>{const prefix=kind==='sessions'?'session-':'checkpoint-',suffix='.json',keep:string[]=[];let scanned=0,directory;try{directory=await fs.opendir(this.root);}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return[];throw error;}try{for await(const entry of directory){if(isCancelled?.()||++scanned>100_000)return undefined;const name=entry.name;if(!entry.isFile()||!name.startsWith(prefix)||!name.endsWith(suffix)||cursor!==undefined&&name<=cursor)continue;let low=0,high=keep.length;while(low<high){const middle=(low+high)>>1;if(keep[middle]!<name)low=middle+1;else high=middle;}keep.splice(low,0,name);if(keep.length>limit+1)keep.pop();}}finally{await directory.close().catch(()=>undefined);}return keep;}
 private async migrateCatalogBatch(kind:'sessions'|'checkpoints',limit=catalogMigrationBatchSize,isCancelled?:()=>boolean):Promise<boolean>{
  return await this.catalogRequest('migration:'+kind,cancelled=>{
   const result=this.catalogMigrationTail.then(()=>cancelled()?false:this.performCatalogMigrationBatch(kind,limit,cancelled));
   this.catalogMigrationTail=result.then(()=>undefined,()=>undefined);
   return result;
  },isCancelled)??false;
 }
 private async performCatalogMigrationBatch(kind:'sessions'|'checkpoints',limit:number,isCancelled:()=>boolean):Promise<boolean>{
  await fs.mkdir(this.catalogRoot(),{recursive:true});
  let initial=await this.readCatalogState(),initialBucket=initial[kind];const sourceStamp=await this.catalogSourceStamp(100_000,isCancelled);
  if(!sourceStamp)return false;
  if(initialBucket.complete&&initialBucket.sourceStamp===sourceStamp)return true;
  const sourceChangedSinceCursor=initialBucket.sourceStamp!==undefined&&initialBucket.sourceStamp!==sourceStamp;
  if(sourceChangedSinceCursor||initialBucket.complete){
   await this.withCatalogLock(true,async()=>{
    if(isCancelled?.())return;
    const state=await this.readCatalogState(),current=state[kind];
    if((current.complete||current.sourceStamp!==undefined)&&current.sourceStamp!==sourceStamp){
     current.cursor=undefined;current.complete=false;current.sourceStamp=undefined;
     if(!isCancelled())await this.saveCatalogState(state);
    }
   },isCancelled);
   if(isCancelled?.())return false;
   initial=await this.readCatalogState();initialBucket=initial[kind];
  }
  const scanStamp=sourceStamp,names=await this.nextLegacyCatalogNames(kind,initialBucket.cursor,limit,isCancelled);
  if(!names||isCancelled?.())return false;
  const migrated:CatalogRow[]=[];
  // Read only a small number of metadata files at a time. Cancellation never
  // publishes a partially read batch.
  for(let offset=0;offset<Math.min(names.length,limit);offset+=catalogMigrationReadConcurrency){
   if(isCancelled?.())return false;
   const batch=await Promise.all(names.slice(offset,Math.min(offset+catalogMigrationReadConcurrency,limit)).map(async name=>{
    try{
     const value=await this.readCatalogMetadata(path.join(this.root,name)) as Session|Checkpoint;
     if(kind==='sessions'){
      const session=value as Session;
      if(session.id===name.slice('session-'.length,-'.json'.length)&&session.workspaceId===this.workspaceId&&Number.isFinite(session.startedAt))
       return{timestamp:session.startedAt,id:session.id};
     }else{
      const checkpoint=value as Checkpoint;
      if(checkpoint.id===name.slice('checkpoint-'.length,-'.json'.length)&&checkpoint.workspaceId===this.workspaceId&&
       typeof checkpoint.sessionId==='string'&&Number.isFinite(checkpoint.timestamp)&&Number.isSafeInteger(checkpoint.sequence)&&checkpoint.sequence>=0)
       return{timestamp:checkpoint.timestamp,id:checkpoint.id};
     }
    }catch{/* Corrupt source rows remain unavailable as before. */}
    return undefined;
   }));
   for(const row of batch)if(row)migrated.push(row);
  }
  if(isCancelled?.())return false;
  const endStamp=await this.catalogSourceStamp(100_000,isCancelled);if(!endStamp)return false;
  const committed=await this.withCatalogLock(true,async()=>{
   if(isCancelled?.())return false;
   const state=await this.readCatalogState(),current=state[kind];
   if(current.complete&&current.sourceStamp===endStamp)return true;
   // Another host may have advanced or reset the same cursor while we read.
   if(current.cursor!==initialBucket.cursor||current.sourceStamp!==initialBucket.sourceStamp||current.complete!==initialBucket.complete)
    return current.complete;
   this.insertMigratedCatalogRows(state,kind,migrated);
   if(scanStamp!==endStamp){current.cursor=undefined;current.complete=false;current.sourceStamp=endStamp;}
   else{
    if(names.length>0)current.cursor=names[Math.min(limit,names.length)-1];
    current.complete=names.length<=limit;current.sourceStamp=endStamp;
   }
     if(isCancelled())return false;
     await this.saveCatalogState(state);return current.complete;
  },isCancelled);
  return committed??false;
 }
 private async catalogCandidates(kind:'sessions'|'checkpoints',limit:number,before?:{timestamp:number;id:string},isCancelled?:()=>boolean):Promise<{rows:CatalogRow[];complete:boolean;hasMore:boolean;sourceStamp:string;values?:(Session|Checkpoint)[]}>{
  const state=await this.readCatalogState(),catalog=state[kind];
  if(isCancelled?.())return{rows:[],complete:false,hasMore:true,sourceStamp:''};
  const sourceStamp=await this.catalogSourceStamp(100_000,isCancelled),candidates=catalog.rows.filter(row=>!before||row.timestamp<before.timestamp||row.timestamp===before.timestamp&&row.id>before.id);
  if(!sourceStamp)return{rows:[],complete:false,hasMore:true,sourceStamp};
  // Incomplete or stale indexes cannot establish ordering or the end of a page.
  // Scan authoritative metadata during migration and beyond the 1,000-row head.
  if(!catalog.complete||catalog.sourceStamp!==sourceStamp||catalog.overflow&&candidates.length<limit){
   const page=kind==='sessions'?await this.readOnlySessionsPage(limit,before,isCancelled):await this.readOnlyCheckpointsPage(limit,before,isCancelled);
   const stable=!isCancelled?.()&&sourceStamp===await this.catalogSourceStamp(100_000,isCancelled);
   const rows=page.items.map(item=>({id:item.id,timestamp:'startedAt' in item?item.startedAt:item.timestamp}));
   // The authoritative scan has already read and validated these records.
   // Reuse them instead of opening each returned file a second time.
   return{rows,values:page.items,complete:page.complete&&stable,hasMore:page.hasMore||!stable,sourceStamp};
  }
  return{rows:candidates.slice(0,limit),complete:catalog.complete&&catalog.sourceStamp===sourceStamp,
   hasMore:candidates.length>limit||catalog.overflow&&candidates.length===limit,sourceStamp};
 }
 private indexPath(sessionId:string):string{return path.join(this.root,`events-${sessionId}.idx`);}
 private async scanEventIndex(handle:fs.FileHandle):Promise<Array<{sequence:number;offset:number}>>{
  const entries:Array<{sequence:number;offset:number}>=[];let position=0,carry=Buffer.alloc(0),carryOffset=0;
  const stat=await handle.stat();while(position<stat.size){const size=Math.min(64*1024,stat.size-position),chunk=Buffer.alloc(size),read=await handle.read(chunk,0,size,position);if(!read.bytesRead)break;const data=Buffer.concat([carry,chunk.subarray(0,read.bytesRead)]),dataOffset=carry.length?carryOffset:position;position+=read.bytesRead;let start=0;for(let i=0;i<data.length;i++)if(data[i]===10){if(i>start){const event=parseEvent(data.subarray(start,i).toString('utf8'));if(event.sequence%64===0)entries.push({sequence:event.sequence,offset:dataOffset+start});}start=i+1;}carry=Buffer.from(data.subarray(start));carryOffset=dataOffset+start;}
  if(carry.length){try{const event=parseEvent(carry.toString('utf8'));if(event.sequence%64===0)entries.push({sequence:event.sequence,offset:carryOffset});}catch{/* An incomplete final JSONL write is not part of the durable history. */}}
  return entries;
 }
 private async rebuildEventIndex(sessionId:string,publish=false):Promise<Array<{sequence:number;offset:number}>>{
  const file=path.join(this.root,`events-${sessionId}.jsonl`);let handle;
  try{handle=await fs.open(file,'r');}catch(error){
   if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;
   if(publish){await this.assertWriterLease();await this.atomic(this.indexPath(sessionId),'');}
   return [];
  }
  let entries:Array<{sequence:number;offset:number}>;
  try{entries=await this.scanEventIndex(handle);}finally{await handle.close();}
  if(publish){await this.assertWriterLease();await this.atomic(this.indexPath(sessionId),entries.map(e=>`${e.sequence} ${e.offset}`).join(String.fromCharCode(10))+String.fromCharCode(10));}
  return entries;
 }
 private async eventIndex(sessionId:string):Promise<Array<{sequence:number;offset:number}>>{
  const corrupt=():Error=>new Error('Corrupt event index');
  try{
   const file=this.indexPath(sessionId),before=await fs.lstat(file);
   if(!before.isFile()||before.isSymbolicLink()||before.size>8*1024*1024)throw corrupt();
   const flags=fsConstants.O_RDONLY|(process.platform!=='win32'?(fsConstants.O_NOFOLLOW??0):0),handle=await fs.open(file,flags);
   let text:string;
   try{
    const info=await handle.stat();if(!info.isFile()||info.size>8*1024*1024)throw corrupt();
    const bytes=Buffer.alloc(info.size);let offset=0;
    while(offset<bytes.length){const read=await handle.read(bytes,offset,bytes.length-offset,offset);if(!read.bytesRead)throw corrupt();offset+=read.bytesRead;}
    if((await handle.read(Buffer.alloc(1),0,1,bytes.length)).bytesRead)throw corrupt();
    text=bytes.toString('utf8');
   }finally{await handle.close();}
   const entries=text.split('\n').filter(Boolean).map(row=>{
    const match=/^(\d+) (\d+)$/.exec(row);if(!match)throw corrupt();
    const sequence=Number(match[1]),offset=Number(match[2]);
    if(!Number.isSafeInteger(sequence)||!Number.isSafeInteger(offset))throw corrupt();
    return{sequence,offset};
   });
   if(entries.some((entry,i)=>i>0&&(entry.sequence<=entries[i-1]!.sequence||entry.offset<=entries[i-1]!.offset)))throw corrupt();
   return entries;
  }catch(error){
   if((error as NodeJS.ErrnoException).code!=='ENOENT'&&!(error instanceof Error&&error.message==='Corrupt event index'))throw error;
   return this.rebuildEventIndex(sessionId);
  }
 }
 private enqueue<T>(task: () => Promise<T>): Promise<T> { this.assertWritable();
  if(this.leaseRelease)return Promise.reject(new Error('Recorder writer lease is being released'));
  const result = this.queue.then(task, task); this.queue = result.catch(() => undefined); return result; }
 /** All serialized mutations hold the same cross-process lease, including legacy callers. */
 private serialize<T>(task: () => Promise<T>): Promise<T> {
  return this.enqueue(async()=>{
   const temporary=!this.lease;
   if(temporary&&this.contentQuota)throw new Error('A recorder writer lease is required');
   if(temporary)await this.acquireLeaseInternal(true);
   try{await this.assertRecorderOwnership();return await task();}finally{if(temporary)await this.releaseLeaseInternal();}
  });
 }
 private async assertRecorderOwnership():Promise<void>{
  if(!this.lease){if(this.contentQuota)throw new Error('A recorder writer lease is required');return;}
  let owner:{token?:string};
  try{owner=JSON.parse(await fs.readFile(path.join(this.root,'recorder.lock'),'utf8')) as typeof owner;}
  catch{throw new Error('Recording lock disappeared; refusing history write');}
  if(owner.token!==this.lease.token)throw new Error('Recording lock ownership changed; refusing history write');
 }
 async startSession():Promise<Session>{
  return this.serialize(async()=>{await this.ensure();await this.assertRecorderOwnership();
   const session:Session={id:randomUUID(),workspaceId:this.workspaceId,startedAt:Date.now()};
   await this.atomic(path.join(this.root,`session-${session.id}.json`),JSON.stringify(session));
   await this.writeCatalogEntry('sessions',session.startedAt,session.id).catch(()=>undefined);return session;
  });
 }
 private async hasRecorderReclaimClaim(file:string):Promise<boolean>{
  try{const info=await fs.lstat(file);
   if(!info.isFile()||info.isSymbolicLink())throw new Error('Unsupported recorder reclaim claim; close all Parallax hosts and inspect the claim manually');
   return true;
  }catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return false;throw error;}
 }
 private async waitForRecorderReclaimClaim(file:string,host:string):Promise<void>{
  let claimant:{pid?:number;host?:string}|undefined;
  try{claimant=JSON.parse(await fs.readFile(file,'utf8')) as typeof claimant;}
  catch{
   const stat=await fs.stat(file).catch(()=>undefined);
   if(stat&&Date.now()-stat.mtimeMs>30000)
    throw new Error('Abandoned recorder reclaim claim. Close all Parallax hosts before removing recorder.lock.reclaim manually.');
  }
  if(claimant?.host===host&&Number.isSafeInteger(claimant.pid)&&claimant.pid!>0){
   try{process.kill(claimant.pid!,0);}
   catch(error){if((error as NodeJS.ErrnoException).code==='ESRCH')
    throw new Error('Abandoned recorder reclaim claim. Close all Parallax hosts before removing recorder.lock.reclaim manually.');
   }
  }
  await new Promise<void>(resolve=>setTimeout(resolve,50));
 }
 async acquireWriterLease():Promise<void>{
  if(this.leaseRelease){await this.leaseRelease;return this.acquireWriterLease();}
  return this.enqueue(()=>this.acquireLeaseInternal());
 }
 private async removeOwnedLeaseFile(file:string,identity:{dev:bigint;ino:bigint}):Promise<void>{
  const info=await fs.lstat(file,{bigint:true}).catch(()=>undefined);
  if(info?.isFile()&&!info.isSymbolicLink()&&info.dev===identity.dev&&info.ino===identity.ino)
   await fs.unlink(file).catch(()=>undefined);
 }
 private async createLeaseFile(file:string,value:object):Promise<{dev:bigint;ino:bigint}>{
  const handle=await fs.open(file,'wx');
  let identity:{dev:bigint;ino:bigint}|undefined;
  try{
   const stat=await handle.stat({bigint:true});assertStableStorageIdentity(stat);identity={dev:stat.dev,ino:stat.ino};
   await handle.writeFile(JSON.stringify(value));await handle.close();return identity;
  }catch(error){
   await handle.close().catch(()=>undefined);
   if(identity)await this.removeOwnedLeaseFile(file,identity);
   throw error;
  }
 }
 private async acquireLeaseInternal(temporary=false):Promise<void>{
  await this.assertCompleteImport();if(this.lease)return;
  // The lock must be owned before schema migration or content initialization.
  await fs.mkdir(this.root,{recursive:true});
  const file=path.join(this.root,'recorder.lock'),claim=`${file}.reclaim`,token=randomUUID(),host=os.hostname();
  const value=()=>({token,pid:process.pid,host,heartbeat:Date.now(),...(temporary?{temporary:true}:{})});
  for(let attempt=0;attempt<40;attempt++){
   if(await this.hasRecorderReclaimClaim(claim)){
    await this.waitForRecorderReclaimClaim(claim,host);continue;
   }
   let created:{dev:bigint;ino:bigint}|undefined;
   try{created=await this.createLeaseFile(file,value());}
   catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;}
   if(created){
    try{
     if(await this.hasRecorderReclaimClaim(claim)){await this.removeOwnedLeaseFile(file,created);continue;}
     this.lease={token};return;
    }catch(error){await this.removeOwnedLeaseFile(file,created);throw error;}
   }
   let owner:{token?:string;pid?:number;host?:string;heartbeat?:number;temporary?:boolean}|undefined;
   try{owner=await this.readBoundedJson(file,1024) as typeof owner;}
   catch{
    const stat=await fs.lstat(file).catch(()=>undefined);
    if(stat&&Date.now()-stat.mtimeMs>30_000)throw new Error('Unrecognized recorder lock. Close all Parallax hosts and inspect recorder.lock before removing it manually.');
   }
   if(!owner||typeof owner.token!=='string'||!owner.token||owner.host!==host||!Number.isSafeInteger(owner.pid)||owner.pid!<=0){
    await new Promise<void>(resolve=>setTimeout(resolve,250));continue;
   }
   let alive=false;
   try{process.kill(owner.pid!,0);alive=true;}catch(error){alive=(error as NodeJS.ErrnoException).code!=='ESRCH';}
   if(alive&&owner.temporary===true){await new Promise<void>(resolve=>setTimeout(resolve,25));continue;}
   if(alive)throw new Error('Another Parallax window is recording this workspace. Stop recording there before starting in this window.');
   let claimIdentity:{dev:bigint;ino:bigint};
   try{claimIdentity=await this.createLeaseFile(claim,{pid:process.pid,host});}
   catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;await new Promise<void>(resolve=>setTimeout(resolve,50));continue;}
   try{
    let reclaimed=false;
    try{
     const current=await this.readBoundedJson(file,1024) as typeof owner;
     if(current&&current.token===owner.token&&current.pid===owner.pid&&current.host===owner.host&&current.heartbeat===owner.heartbeat){
      const stale=`${file}.${randomUUID()}.stale`;await fs.rename(file,stale);await fs.unlink(stale).catch(()=>undefined);reclaimed=true;
     }
    }catch(error){
     if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;
    }
    if(reclaimed)for(let retry=0;retry<40;retry++){
     try{await this.createLeaseFile(file,value());this.lease={token};return;}
     catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;await new Promise<void>(resolve=>setTimeout(resolve,50));}
    }
   }finally{await this.removeOwnedLeaseFile(claim,claimIdentity);}
  }
  throw new Error('Another Parallax window is recording this workspace. Stop recording there before starting in this window.');
 }
 private async releaseLeaseInternal(strictCleanup=false):Promise<void>{
  this.contentBytes=undefined;this.quotaWarningSent=false;
  const lease=this.lease;if(!lease)return;
  this.lease=undefined;
  const file=path.join(this.root,'recorder.lock');
  try{const owner=JSON.parse(await fs.readFile(file,'utf8')) as {token?:string};
   if(owner.token!==lease.token){if(strictCleanup)throw new Error('Recorder lock ownership changed');return;}
   await fs.unlink(file);
  }catch(error){
   if(strictCleanup)throw new Error('Recorder lock cleanup failed; the operation may have completed. Stop writers and inspect recorder.lock. '+String(error));
   /* already released or recovered */
  }
 }
 /** Verify a held lease before or after an exclusive maintenance operation. */
 async assertWriterLease():Promise<void>{
  if(!this.lease)throw new Error('A recorder writer lease is required');
  await this.assertRecorderOwnership();
 }
 async releaseWriterLease(strictCleanup=false):Promise<void>{
  if(this.leaseRelease)return this.leaseRelease;
  // Fence new writes immediately and retain the lock until queued writes have settled.
  const release=()=>this.releaseLeaseInternal(strictCleanup);
  const result=this.queue.then(release,release);
  this.leaseRelease=result;this.queue=result.catch(()=>undefined);
  try{await result;}finally{if(this.leaseRelease===result)this.leaseRelease=undefined;}
 }
 async endSession(session:Session):Promise<void>{
  return this.serialize(async()=>{await this.assertRecorderOwnership();session.endedAt=Date.now();
   await this.atomic(path.join(this.root,`session-${session.id}.json`),JSON.stringify(session));});
 }
 /** Limit logical content bytes only. The recorder lease serializes writers across hosts. */
 async storeContent(text:string):Promise<string>{
  return this.serialize(async()=>{
   await this.ensure();await this.assertRecorderOwnership();
   const hash=hashContent(text),directory=path.join(this.root,'content'),file=path.join(directory,hash);
   try{const info=await fs.lstat(file);if(!info.isFile()||info.isSymbolicLink())throw new Error('Content reference is not a regular file');return hash;}
   catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
   const limit=this.contentQuota?.()??0;
   if(!Number.isSafeInteger(limit)||limit<0)throw new Error('Invalid content storage quota');
   const bytes=Buffer.byteLength(text,'utf8');
   if(limit>0){
    if(this.contentBytes===undefined){
     let total=0,count=0;
     const dir=await fs.opendir(directory);
     for await(const entry of dir){
      if(++count>1000000)throw new Error('Content quota inventory exceeds its safety bound');
      const info=await fs.lstat(path.join(directory,entry.name));
      if(!info.isFile()||info.isSymbolicLink())throw new Error('Content quota inventory contains an unsupported entry');
      total+=info.size;
      if(!Number.isSafeInteger(total))throw new Error('Content quota inventory exceeds its safety bound');
     }
     this.contentBytes=total;
    }
    if(this.contentBytes+bytes>limit){
     if(!this.quotaWarningSent){this.quotaWarningSent=true;this.onContentQuotaExceeded?.(limit);}
     throw new Error('Parallax content storage quota reached; increase the quota to record new content');
    }
    this.quotaWarningSent=false;
   }else this.contentBytes=undefined;
   try{await this.atomic(file,text);}catch(error){this.contentBytes=undefined;
    try{const existing=await fs.readFile(file,'utf8');if(hashContent(existing)!==hash)throw new Error('Content integrity check failed after concurrent write');}
    catch{throw error;}
    return hash;
   }
   if(this.contentBytes!==undefined)this.contentBytes+=bytes;
   return hash;
  });
 }
 async getContent(hash: string): Promise<string> { await this.assertCompleteImport();if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error('Invalid content reference'); const text = await fs.readFile(path.join(this.root, 'content', hash), 'utf8'); if (hashContent(text) !== hash) throw new Error('Content integrity check failed'); return text; }
 async getContentBounded(hash:string,maxBytes:number):Promise<{text:string;byteLength:number}|{tooLarge:true;byteLength:number}>{
  if(!/^[a-f0-9]{64}$/.test(hash))throw new Error('Invalid content reference');if(!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>10*1024*1024)throw new Error('Invalid bounded content read limit');await this.ensure();const directory=path.join(this.root,'content'),file=path.join(directory,hash),realDirectory=await fs.realpath(directory),realParent=await fs.realpath(path.dirname(file)),samePath=process.platform==='win32'?realDirectory.toLowerCase()===realParent.toLowerCase():realDirectory===realParent;if(!samePath)throw new Error('Content reference escaped its storage directory');
  const linkInfo=await fs.lstat(file);if(!linkInfo.isFile()||linkInfo.isSymbolicLink())throw new Error('Content reference is not a regular file');const flags=fsConstants.O_RDONLY|(process.platform!=='win32'&&typeof fsConstants.O_NOFOLLOW==='number'?fsConstants.O_NOFOLLOW:0),handle=await fs.open(file,flags);
  try{const info=await handle.stat();if(!info.isFile())throw new Error('Content reference is not a regular file');if(info.size>maxBytes)return{tooLarge:true,byteLength:info.size};const bytes=Buffer.alloc(info.size);let offset=0;while(offset<bytes.length){const read=await handle.read(bytes,offset,bytes.length-offset,offset);if(!read.bytesRead)throw new Error('Content blob changed during bounded read');offset+=read.bytesRead;}const extra=Buffer.alloc(1),tail=await handle.read(extra,0,1,bytes.length);if(tail.bytesRead)return{tooLarge:true,byteLength:bytes.length+tail.bytesRead};const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);if(hashContent(text)!==hash)throw new Error('Content integrity check failed');return{text,byteLength:bytes.length};}finally{await handle.close();}
 }
 /** Validate references while the same writer lease excludes content collection.
  * A bounded cache is local to this publication only. Files are rehashed for
  * every later publication because filesystem timestamps can have low resolution. */
 private async validatePublishedContent(hashes:Iterable<string>,canContinue?:()=>boolean):Promise<void>{
  const check=()=>{if(canContinue&&!canContinue())throw new Error('Snapshot publication cancelled');};
  check();
  if(!this.lease)throw new Error('A recorder writer lease is required');
  const iterator=hashes[Symbol.iterator](),first=iterator.next();
  if(first.done)return;
  const directory=path.join(this.root,'content'),root=await fs.realpath(this.root),canonical=await fs.realpath(directory);
  const samePath=(a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
  const dirInfo=await fs.lstat(directory,{bigint:true});assertStableStorageIdentity(dirInfo);
  if(!dirInfo.isDirectory()||dirInfo.isSymbolicLink()||!samePath(canonical,path.join(root,'content')))
   throw new Error('Unsafe content directory');
  const sameStamp=(a:{dev:bigint;ino:bigint;size:bigint;mtimeNs:bigint;ctimeNs:bigint},
   b:{dev:bigint;ino:bigint;size:bigint;mtimeNs:bigint;ctimeNs:bigint})=>
   sameStableStorageIdentity(a,b)&&a.size===b.size&&a.mtimeNs===b.mtimeNs&&a.ctimeNs===b.ctimeNs;
  const validatedContent=new Map<string,{dev:bigint;ino:bigint;size:bigint;mtimeNs:bigint;ctimeNs:bigint}>();
  for(let next:IteratorResult<string>=first;!next.done;next=iterator.next()){
   check();
   const hash=next.value;
   if(typeof hash!=='string'||!/^[a-f0-9]{64}$/.test(hash))throw new Error('Invalid content reference');
   const file=path.join(directory,hash);
   let before;
   try{before=await fs.lstat(file,{bigint:true});}
   catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')throw new Error(`Referenced content is missing: ${hash}`);throw error;}
   assertStableStorageIdentity(before);
   if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1n)throw new Error('Content reference is not a regular file');
   const cached=validatedContent.get(hash);
   if(cached&&sameStamp(before,cached))continue;
   if(before.size<0n||before.size>maxPublishedBlobBytes)throw new Error('Content reference exceeds the publication size limit');
   const handle=await fs.open(file,fsConstants.O_RDONLY|(process.platform==='win32'?0:fsConstants.O_NOFOLLOW??0));
   try{
    check();
    const opened=await handle.stat({bigint:true});
    if(!opened.isFile()||opened.nlink!==1n||!sameStamp(opened,before))throw new Error('Content reference changed during validation');
    const digest=createHash('sha256'),decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
    const buffer=Buffer.alloc(64*1024);let offset=0;
    while(offset<Number(opened.size)){
     check();
     const read=await handle.read(buffer,0,Math.min(buffer.length,Number(opened.size)-offset),offset);
     if(!read.bytesRead)throw new Error('Content reference changed during validation');
     const chunk=buffer.subarray(0,read.bytesRead);decoder.decode(chunk,{stream:true});digest.update(chunk);offset+=read.bytesRead;
    }
    decoder.decode();
    const after=await handle.stat({bigint:true}),located=await fs.lstat(file,{bigint:true});
    if(!sameStamp(opened,after)||!sameStamp(opened,located)||!located.isFile()||located.isSymbolicLink()||located.nlink!==1n)
     throw new Error('Content reference changed during validation');
    if(digest.digest('hex')!==hash)throw new Error('Content integrity check failed');
    if(opened.mtimeNs>0n&&opened.ctimeNs>0n){
     if(validatedContent.size>=maxValidatedContentCache)validatedContent.delete(validatedContent.keys().next().value!);
     validatedContent.set(hash,opened);
    }
   }finally{await handle.close();}
  }
  const finalDirectory=await fs.lstat(directory,{bigint:true});
  if(!finalDirectory.isDirectory()||finalDirectory.isSymbolicLink()||!sameStableStorageIdentity(dirInfo,finalDirectory)||
   !samePath(await fs.realpath(directory),canonical))throw new Error('Content directory changed during validation');
 }
 async append(event: HistoryEvent, maxEvents: number): Promise<void> {
  const serialized=JSON.stringify(event),checked=parseEvent(serialized);
  if(!/^[\w-]{1,128}$/.test(checked.sessionId))throw new Error('Invalid session id');
  await this.serialize(async()=>{
   await this.ensure();await this.assertRecorderOwnership();
   await this.validatePublishedContent([checked.contentHash,checked.previousHash].filter((hash):hash is string=>hash!==undefined));
   const file=path.join(this.root,`events-${checked.sessionId}.jsonl`);
   await this.repairTail(file);const offset=await fs.stat(file).then(s=>s.size,()=>0);
   await this.assertRecorderOwnership();
   await fs.appendFile(file,serialized+'\n','utf8');
   if(checked.sequence%64===0)await fs.appendFile(this.indexPath(checked.sessionId),`${checked.sequence} ${offset}\n`,'utf8').catch(async error=>{
    if((error as NodeJS.ErrnoException).code==='ENOENT'){await this.rebuildEventIndex(checked.sessionId,true);return;}throw error;
   });
   await this.trim(checked.sessionId,file,Math.max(100,maxEvents));
  });
 }
 private async repairTail(file:string):Promise<void>{let data:string;try{data=await fs.readFile(file,'utf8');}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return;throw error;}if(!data||data.endsWith('\n'))return;const newline=data.lastIndexOf('\n'),tail=data.slice(newline+1);try{parseEvent(tail);await fs.appendFile(file,'\n','utf8');}catch{const validPrefix=newline<0?'':data.slice(0,newline+1);await this.atomic(file,validPrefix);}}
 private async trim(sessionId:string,file: string, limit: number): Promise<void> { const rows = (await fs.readFile(file, 'utf8')).split('\n').filter(Boolean);if(rows.length<=limit+128)return;const cutoff=rows.length-limit,removed=rows.slice(0,cutoff).map(row=>JSON.parse(row) as HistoryEvent),anchor=removed.at(-1)?.sequence;if(anchor===undefined)return;let base:Snapshot|undefined;for await(const candidate of this.snapshotCandidates(sessionId,anchor)){base=candidate;break;}const state=new Map<string,string>(Object.entries(base?.files??{}));let expected=(base?.sequence??0)+1;if(!base&&removed[0]?.sequence!==1)return;for(const event of removed){if(event.sequence<= (base?.sequence??0))continue;if(event.sequence!==expected)return;expected++;if(event.kind==='rename'&&event.oldPath&&event.path){const hash=state.get(event.oldPath);if(hash){state.delete(event.oldPath);state.set(event.path,hash);}continue;}if(!event.path)continue;if(event.kind==='delete')state.delete(event.path);else if(event.contentHash)state.set(event.path,event.contentHash);}if(expected!==anchor+1)return;await this.snapshotInternal(sessionId,anchor,Object.fromEntries(state),base?.inventoryComplete===true,base?.omittedPaths,base?.omissionsTruncated);await this.atomic(file,`${rows.slice(cutoff).join('\n')}\n`);await this.rebuildEventIndex(sessionId,true); }
 async events(sessionId?: string): Promise<HistoryEvent[]> { await this.ensure(); const names = (await fs.readdir(this.root)).filter(n => n.startsWith('events-') && n.endsWith('.jsonl') && (!sessionId || n === `events-${sessionId}.jsonl`)); const all: HistoryEvent[] = []; for (const name of names) { const data = await fs.readFile(path.join(this.root, name), 'utf8'); const lines=data.split('\n'); for(let i=0;i<lines.length;i++){const line=lines[i];if(!line)continue;try{all.push(parseEvent(line));}catch{if(i!==lines.length-1||data.endsWith('\n'))throw new Error(`Corrupt event history in ${name} at record ${i+1}`);} } } const filtered=all.sort((a,b)=>a.timestamp-b.timestamp||a.sequence-b.sequence);return sessionId?filtered.filter(e=>e.sessionId===sessionId).sort((a,b)=>a.sequence-b.sequence):filtered; }
 async eventPage(sessionId:string,beforeSequence=Number.MAX_SAFE_INTEGER,limit=100):Promise<HistoryEvent[]>{
  await this.ensure();if(!/^[\w-]+$/.test(sessionId)||!Number.isSafeInteger(beforeSequence)||beforeSequence<1||!Number.isSafeInteger(limit)||limit<1||limit>1000)throw new Error('Invalid event page request');const file=path.join(this.root,`events-${sessionId}.jsonl`);let handle;try{handle=await fs.open(file,'r');}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return[];throw error;}
  const stat=await handle.stat();let position=stat.size,carry=Buffer.alloc(0),found:HistoryEvent[]=[];const chunkSize=64*1024;
  let previousSequence=Infinity;
  const accept=(line:Buffer):void=>{
   if(!line.length)return;const event=parseEvent(line.toString('utf8'));
   if(event.sessionId!==sessionId||event.workspaceId!==this.workspaceId||event.sequence<0||event.sequence>=previousSequence)throw new Error('Session event order or identity mismatch');
   previousSequence=event.sequence;if(event.sequence<beforeSequence)found.push(event);
  };
  try{while(position>0&&found.length<limit){const size=Math.min(chunkSize,position);position-=size;const chunk=Buffer.alloc(size);await handle.read(chunk,0,size,position);const hasCarry=carry.length>0,data=Buffer.concat([chunk,carry]);let end=data.length;
   if((position+size===stat.size||hasCarry)&&end>0&&data[end-1]!==0x0a){const lastNewline=data.lastIndexOf(0x0a,end-1),start=lastNewline+1;accept(data.subarray(start,end));end=start>0?start-1:0;}
   for(let index=end-1;index>=0&&found.length<limit;index--){if(data[index]!==0x0a)continue;if(index+1<end)accept(data.subarray(index+1,end));end=index;}
   carry=found.length<limit?Buffer.from(data.subarray(0,end)):Buffer.alloc(0);
  }
   if(found.length<limit&&carry.length)accept(carry);
  }finally{await handle.close();}return found.sort((a,b)=>a.sequence-b.sequence);
 }
 async hasEvent(sessionId:string,sequence:number,id:string):Promise<boolean>{
  if(!/^[\w-]+$/.test(sessionId)||!Number.isSafeInteger(sequence)||sequence<1||typeof id!=='string'||!id)return false;
  // A lost lease forbids repair writes. Reconcile the persisted event read-only.
  if(this.lease){try{await this.assertRecorderOwnership();}catch{
   const reader=new HistoryStore(this.root,this.workspaceId,true);
   const events=sequence<Number.MAX_SAFE_INTEGER?await reader.eventPage(sessionId,sequence+1,1):await reader.eventsBetween(sessionId,sequence-1,sequence,1);
   return events.some(event=>event.sequence===sequence&&event.id===id);
  }}
  return this.serialize(async()=>{await this.ensure();const file=path.join(this.root,`events-${sessionId}.jsonl`);await this.repairTail(file);const events=sequence<Number.MAX_SAFE_INTEGER?await this.eventPage(sessionId,sequence+1,1):await this.eventsBetween(sessionId,sequence-1,sequence,1);return events.some(event=>event.sequence===sequence&&event.id===id);});
 }
 /** Read a bounded sequence interval, seeking from the sparse offset index instead of loading the session. */
 async eventsBetween(sessionId:string,afterSequence:number,throughSequence:number,maxEvents=100000):Promise<HistoryEvent[]>{
  await this.ensure();if(!/^[\w-]+$/.test(sessionId)||!Number.isSafeInteger(afterSequence)||afterSequence<0||!Number.isSafeInteger(throughSequence)||throughSequence<afterSequence||!Number.isSafeInteger(maxEvents)||maxEvents<1)throw new Error('Invalid event range');
  const file=path.join(this.root,`events-${sessionId}.jsonl`);let handle;try{handle=await fs.open(file,'r');}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return[];throw error;}
  try{const stat=await handle.stat();let index=await this.eventIndex(sessionId);const candidate=[...index].reverse().find(entry=>entry.sequence<=afterSequence);let position=candidate?.offset??0;
   if(candidate){const check=Buffer.alloc(64*1024);const read=await handle.read(check,0,check.length,position);const line=check.subarray(0,read.bytesRead).toString('utf8').split('\n',1)[0]!;try{if(parseEvent(line).sequence!==candidate.sequence)throw new Error('Invalid event index offset');}catch{index=await this.scanEventIndex(handle);const repaired=[...index].reverse().find(entry=>entry.sequence<=afterSequence);position=repaired?.offset??0;}}
   const result:HistoryEvent[]=[];let carry=Buffer.alloc(0),bytesRead=0;const chunkSize=64*1024;
   while(position<stat.size){if(bytesRead>64*1024*1024)throw new Error('Historical reconstruction range exceeds the 64 MiB safety limit');const size=Math.min(chunkSize,stat.size-position),buffer=Buffer.alloc(size);const read=await handle.read(buffer,0,size,position);if(!read.bytesRead)break;position+=read.bytesRead;bytesRead+=read.bytesRead;const data=Buffer.concat([carry,buffer.subarray(0,read.bytesRead)]);let start=0;for(let i=0;i<data.length;i++)if(data[i]===10){if(i>start){const event=parseEvent(data.subarray(start,i).toString('utf8'));if(event.sessionId!==sessionId||event.workspaceId!==this.workspaceId)throw new Error('Historical event belongs to another workspace or session');if(event.sequence>throughSequence)return result;if(event.sequence>afterSequence)result.push(event);if(result.length>maxEvents)throw new Error(`Historical reconstruction exceeds ${maxEvents} events; create or use a snapshot`);}start=i+1;}carry=Buffer.from(data.subarray(start));if(result.length&&result.at(-1)!.sequence>=throughSequence)break;}
   if(carry.length){let event:HistoryEvent|undefined;try{event=parseEvent(carry.toString('utf8'));}catch{/* Ignore only an incomplete trailing record. */}if(event){if(event.sessionId!==sessionId||event.workspaceId!==this.workspaceId)throw new Error('Historical event belongs to another workspace or session');if(event.sequence>afterSequence&&event.sequence<=throughSequence){result.push(event);if(result.length>maxEvents)throw new Error(`Historical reconstruction exceeds ${maxEvents} events; create or use a snapshot`);}}}
   return result;
  }finally{await handle.close();}
 }
 async firstEvent(sessionId:string):Promise<HistoryEvent|undefined>{await this.ensure();if(!/^[\w-]+$/.test(sessionId))throw new Error('Invalid session id');const file=path.join(this.root,`events-${sessionId}.jsonl`);let handle;try{handle=await fs.open(file,'r');}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw error;}try{const stat=await handle.stat();let position=0,parts:Buffer[]=[];while(position<stat.size&&position<16*1024*1024){const size=Math.min(64*1024,stat.size-position),buffer=Buffer.alloc(size),read=await handle.read(buffer,0,size,position);if(!read.bytesRead)break;position+=read.bytesRead;const chunk=buffer.subarray(0,read.bytesRead),newline=chunk.indexOf(10);if(newline>=0){parts.push(chunk.subarray(0,newline));const line=Buffer.concat(parts);return line.length?parseEvent(line.toString('utf8')):undefined;}parts.push(chunk);}if(parts.length){try{return parseEvent(Buffer.concat(parts).toString('utf8'));}catch{return undefined;}}return undefined;}finally{await handle.close();}}
 private async readOnlySessionsPage(limit:number,before?:HistoryCatalogCursor,isCancelled?:()=>boolean):Promise<HistoryCatalogPage<Session>>{
  const items:Session[]=[],pending:string[]=[];let complete=true,count=0;
  const compare=(a:Session,b:Session):number=>b.startedAt-a.startedAt||(a.id<b.id?-1:a.id>b.id?1:0);
  const flush=async():Promise<void>=>{
   const values=await Promise.all(pending.splice(0).map(id=>this.getSession(id)));
   for(const value of values){
    if(!value){complete=false;continue;}
    if(before&&(value.startedAt>before.timestamp||value.startedAt===before.timestamp&&value.id<=before.id))continue;
    let low=0,high=items.length;while(low<high){const middle=(low+high)>>1;if(compare(items[middle]!,value)<=0)low=middle+1;else high=middle;}
    if(low<=limit){items.splice(low,0,value);if(items.length>limit+1)items.pop();}
   }
  };
  const directory=await fs.opendir(this.root);
  for await(const entry of directory){
   if(isCancelled?.())return{items:[],hasMore:true,complete:false};
   if(++count>100_000)throw new Error('Read-only session catalog exceeds its directory limit');
   const match=/^session-([\w-]{1,128})\.json$/.exec(entry.name);if(!match)continue;
   pending.push(match[1]!);if(pending.length===16)await flush();
  }
  if(pending.length&&!isCancelled?.())await flush();
  if(isCancelled?.())return{items:[],hasMore:true,complete:false};
  const hasMore=items.length>limit;if(hasMore)items.pop();
  const last=items.at(-1);return{items,hasMore,complete,...(last?{nextCursor:{timestamp:last.startedAt,id:last.id}}:{})};
 }
 async getSession(id:string):Promise<Session|undefined>{if(!/^[\w-]{1,128}$/.test(id))return undefined;await this.ensure();try{const value=await this.readCatalogMetadata(path.join(this.root,`session-${id}.json`)) as Session;return value.id===id&&value.workspaceId===this.workspaceId&&Number.isFinite(value.startedAt)&&value.startedAt>=0&&value.startedAt<=8_640_000_000_000_000&&(value.endedAt===undefined||Number.isFinite(value.endedAt))?value:undefined;}catch{return undefined;}}
 private async sessionsPageUnshared(limit=100,before?:HistoryCatalogCursor,isCancelled?:()=>boolean):Promise<HistoryCatalogPage<Session>>{if(!Number.isSafeInteger(limit)||limit<1||limit>1000||before&&(!Number.isFinite(before.timestamp)||before.timestamp<0||!/^[-\w]{1,128}$/.test(before.id)))throw new Error('Invalid session catalog page');await this.ensure();if(this.readOnly)return this.readOnlySessionsPage(limit,before,isCancelled);if(isCancelled?.())return{items:[],hasMore:true,complete:false};await this.migrateCatalogBatch('sessions',catalogMigrationBatchSize,isCancelled);if(isCancelled?.())return{items:[],hasMore:true,complete:false};const found=await this.catalogCandidates('sessions',limit,before,isCancelled);if(isCancelled?.())return{items:[],hasMore:true,complete:false};if(found.values){const items=found.values as Session[];const last=items.at(-1);return{items,hasMore:found.hasMore,complete:found.complete,...(last?{nextCursor:{timestamp:last.startedAt,id:last.id}}:{})};}const items:Session[]=[];let complete=found.complete;for(const row of found.rows){if(isCancelled?.())return{items:[],hasMore:true,complete:false};const session=await this.getSession(row.id);if(!session||session.startedAt!==row.timestamp){complete=false;await this.invalidateCatalog('sessions',row);continue;}items.push(session);}if(complete&&found.sourceStamp!==await this.catalogSourceStamp(100_000,isCancelled))complete=false;items.sort((a,b)=>b.startedAt-a.startedAt||(a.id<b.id?-1:a.id>b.id?1:0));const hasMore=found.hasMore||found.rows.length>items.length;const last=items.at(-1);return{items,hasMore,complete,nextCursor:last?{timestamp:last.startedAt,id:last.id}:undefined};}
 /** Read a bounded search window with at most one full authoritative fallback scan. */
 private async catalogWindow<T>(maximum:number,first:(limit:number)=>Promise<HistoryCatalogPage<T>>,
  scan:(limit:number)=>Promise<HistoryCatalogPage<T>>,isCancelled?:()=>boolean):Promise<HistoryCatalogPage<T>>{
  if(!Number.isSafeInteger(maximum)||maximum<1||maximum>5000)throw new Error('Invalid catalog window');
  if(maximum<=1000)return first(maximum);
  await this.ensure();
  if(isCancelled?.())return{items:[],hasMore:true,complete:false};
  const stamp=await this.catalogSourceStamp(100_000,isCancelled);
  if(!stamp)return{items:[],hasMore:true,complete:false};
  const all=await scan(maximum);
  if(isCancelled?.())return{items:[],hasMore:true,complete:false};
  return {...all,complete:all.complete&&stamp===await this.catalogSourceStamp(100_000,isCancelled)};
 }
 async sessionCatalogWindow(maximum=5000,isCancelled?:()=>boolean):Promise<HistoryCatalogPage<Session>>{
  return this.catalogWindow(maximum,limit=>this.sessionsPage(limit,undefined,isCancelled),
   limit=>this.readOnlySessionsPage(limit,undefined,isCancelled),isCancelled);
 }
 async checkpointCatalogWindow(maximum=5000,isCancelled?:()=>boolean):Promise<HistoryCatalogPage<Checkpoint>>{
  return this.catalogWindow(maximum,limit=>this.checkpointsPage(limit,undefined,isCancelled),
   limit=>this.readOnlyCheckpointsPage(limit,undefined,isCancelled),isCancelled);
 }
 async checkpoint(sessionId: string, name: string, sequence: number): Promise<Checkpoint> { return this.serialize(async()=>{await this.assertRecorderOwnership(); if(!/^[\w-]{1,128}$/.test(sessionId)||typeof name!=='string'||name.length>4096||!Number.isSafeInteger(sequence)||sequence<0)throw new Error('Invalid checkpoint metadata');const c: Checkpoint={ id: randomUUID(), sessionId, workspaceId:this.workspaceId, timestamp:Date.now(), sequence, name };await this.atomic(path.join(this.root,`checkpoint-${c.id}.json`),JSON.stringify(c));await this.writeCatalogEntry('checkpoints',c.timestamp,c.id).catch(()=>undefined);return c; }); }
 async getCheckpoint(id:string):Promise<Checkpoint|undefined>{if(!/^[\w-]{1,128}$/.test(id))return undefined;await this.ensure();try{const value=await this.readCatalogMetadata(path.join(this.root,`checkpoint-${id}.json`)) as Checkpoint;return value.id===id&&value.workspaceId===this.workspaceId&&Number.isFinite(value.timestamp)&&value.timestamp>=0&&Number.isSafeInteger(value.sequence)&&value.sequence>=0&&typeof value.name==='string'&&/^[\w-]{1,128}$/.test(value.sessionId)?value:undefined;}catch{return undefined;}}
 private async readOnlyCheckpointsPage(limit:number,before?:HistoryCatalogCursor,isCancelled?:()=>boolean,sessionId?:string):Promise<HistoryCatalogPage<Checkpoint>>{
  const items:Checkpoint[]=[],pending:string[]=[];let complete=true,count=0;
  const compare=(a:Checkpoint,b:Checkpoint):number=>b.timestamp-a.timestamp||(a.id<b.id?-1:a.id>b.id?1:0);
  const flush=async():Promise<void>=>{
   const values=await Promise.all(pending.splice(0).map(id=>this.getCheckpoint(id)));
   for(const value of values){
    if(!value){complete=false;continue;}if(sessionId&&value.sessionId!==sessionId)continue;
    if(before&&(value.timestamp>before.timestamp||value.timestamp===before.timestamp&&value.id<=before.id))continue;
    let low=0,high=items.length;while(low<high){const middle=(low+high)>>1;if(compare(items[middle]!,value)<=0)low=middle+1;else high=middle;}
    if(low<=limit){items.splice(low,0,value);if(items.length>limit+1)items.pop();}
   }
  };
  const directory=await fs.opendir(this.root);
  for await(const entry of directory){
   if(isCancelled?.())return{items:[],hasMore:true,complete:false};
   if(++count>100_000)throw new Error('Read-only checkpoint catalog exceeds its directory limit');
   const match=/^checkpoint-([\w-]{1,128})\.json$/.exec(entry.name);if(!match)continue;
   pending.push(match[1]!);if(pending.length===16)await flush();
  }
  if(pending.length&&!isCancelled?.())await flush();
  if(isCancelled?.())return{items:[],hasMore:true,complete:false};
  const hasMore=items.length>limit;if(hasMore)items.pop();
  const last=items.at(-1);return{items,hasMore,complete,...(last?{nextCursor:{timestamp:last.timestamp,id:last.id}}:{})};
 }
 private async sessionCheckpointsPageUnshared(sessionId:string,limit=100,before?:HistoryCatalogCursor,isCancelled?:()=>boolean):Promise<HistoryCatalogPage<Checkpoint>>{
  if(!/^[\w-]{1,128}$/.test(sessionId)||!Number.isSafeInteger(limit)||limit<1||limit>1000||
   before&&(!Number.isFinite(before.timestamp)||before.timestamp<0||!/^[-\w]{1,128}$/.test(before.id)))
   throw new Error('Invalid session checkpoint catalog page');
  await this.ensure();if(isCancelled?.())return{items:[],hasMore:true,complete:false};
  if(!this.readOnly)await this.migrateCatalogBatch('checkpoints',catalogMigrationBatchSize,isCancelled);
  if(isCancelled?.())return{items:[],hasMore:true,complete:false};
  const stamp=await this.catalogSourceStamp(100_000,isCancelled),bucket=(await this.readCatalogState()).checkpoints;
  if(!stamp)return{items:[],hasMore:true,complete:false};
  if(bucket.complete&&!bucket.overflow&&bucket.sourceStamp===stamp){
   const items:Checkpoint[]=[];let valid=true;
   for(const row of bucket.rows){
    if(isCancelled?.())return{items:[],hasMore:true,complete:false};
    if(before&&(row.timestamp>before.timestamp||row.timestamp===before.timestamp&&row.id<=before.id))continue;
    const value=await this.getCheckpoint(row.id);
    if(!value||value.timestamp!==row.timestamp){valid=false;break;}
    if(value.sessionId!==sessionId)continue;
    items.push(value);if(items.length>limit)break;
   }
   if(valid&&stamp===await this.catalogSourceStamp(100_000,isCancelled)){
    const hasMore=items.length>limit;if(hasMore)items.pop();const last=items.at(-1);
    return{items,hasMore,complete:true,...(last?{nextCursor:{timestamp:last.timestamp,id:last.id}}:{})};
   }
  }
  const page=await this.readOnlyCheckpointsPage(limit,before,isCancelled,sessionId);
  if(isCancelled?.())return{items:[],hasMore:true,complete:false};
  if(stamp!==await this.catalogSourceStamp(100_000,isCancelled))return{...page,complete:false};
  return page;
 }
 private async checkpointsPageUnshared(limit=200,before?:HistoryCatalogCursor,isCancelled?:()=>boolean):Promise<HistoryCatalogPage<Checkpoint>>{if(!Number.isSafeInteger(limit)||limit<1||limit>1000||before&&(!Number.isFinite(before.timestamp)||before.timestamp<0||!/^[-\w]{1,128}$/.test(before.id)))throw new Error('Invalid checkpoint catalog page');await this.ensure();if(this.readOnly)return this.readOnlyCheckpointsPage(limit,before,isCancelled);if(isCancelled?.())return{items:[],hasMore:true,complete:false};await this.migrateCatalogBatch('checkpoints',catalogMigrationBatchSize,isCancelled);if(isCancelled?.())return{items:[],hasMore:true,complete:false};const found=await this.catalogCandidates('checkpoints',limit,before,isCancelled);if(isCancelled?.())return{items:[],hasMore:true,complete:false};if(found.values){const items=found.values as Checkpoint[];const last=items.at(-1);return{items,hasMore:found.hasMore,complete:found.complete,...(last?{nextCursor:{timestamp:last.timestamp,id:last.id}}:{})};}const items:Checkpoint[]=[];let complete=found.complete;for(const row of found.rows){if(isCancelled?.())return{items:[],hasMore:true,complete:false};const checkpoint=await this.getCheckpoint(row.id);if(!checkpoint||checkpoint.timestamp!==row.timestamp){complete=false;await this.invalidateCatalog('checkpoints',row);continue;}items.push(checkpoint);}if(complete&&found.sourceStamp!==await this.catalogSourceStamp(100_000,isCancelled))complete=false;items.sort((a,b)=>b.timestamp-a.timestamp||(a.id<b.id?-1:a.id>b.id?1:0));const hasMore=found.hasMore||found.rows.length>items.length;const last=items.at(-1);return{items,hasMore,complete,nextCursor:last?{timestamp:last.timestamp,id:last.id}:undefined};}
 private async checkpointSnapshotSequencesForRetention(sessionId:string,recentNames:Set<string>,eventAnchorName:string|undefined):Promise<Set<number>>{
  const prefix=`snapshot-${sessionId}-`,sequences=new Set<number>(),directory=await fs.opendir(this.root);
  try{
   for await(const entry of directory){
    if(!entry.name.startsWith('checkpoint-')||!entry.name.endsWith('.json'))continue;
    const id=entry.name.slice('checkpoint-'.length,-'.json'.length);
    try{
     const value=await this.readBoundedJson(path.join(this.root,entry.name)) as Checkpoint;
     if(value.id!==id||value.workspaceId!==this.workspaceId||!Number.isFinite(value.timestamp)||!Number.isSafeInteger(value.sequence)||value.sessionId!==sessionId||sequences.has(value.sequence))continue;
     const snapshotName=`${prefix}${value.sequence}.json`;
     if(recentNames.has(snapshotName)||snapshotName===eventAnchorName){sequences.add(value.sequence);continue;}
     try{await fs.lstat(path.join(this.root,snapshotName));sequences.add(value.sequence);}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')sequences.add(value.sequence);}
    }catch{/* A corrupt checkpoint cannot anchor a snapshot. */}
   }
  }finally{await directory.close().catch(()=>undefined);}
  return sequences;
 }
 private async firstSnapshotRetentionAnchor(sessionId:string):Promise<{name?:string;complete:boolean}>{
  const file=path.join(this.root,`events-${sessionId}.jsonl`),maxPrefixBytes=16*1024*1024,chunkSize=64*1024;
  let handle;
  try{handle=await fs.open(file,'r');}catch(error){return(error as NodeJS.ErrnoException).code==='ENOENT'?{complete:true}:{complete:false};}
  try{
   const stat=await handle.stat();let position=0,bytesRead=0,parts:Buffer[]=[];
   const readSequence=(line:Buffer):{name?:string;complete:boolean}=>{
    try{const event=parseEvent(line.toString('utf8'));if(event.sessionId!==sessionId||event.sequence<=0)return{complete:false};return{name:`snapshot-${sessionId}-${event.sequence-1}.json`,complete:true};}
    catch{return{complete:false};}
   };
   while(position<stat.size&&bytesRead<maxPrefixBytes){
    const size=Math.min(chunkSize,stat.size-position,maxPrefixBytes-bytesRead),buffer=Buffer.alloc(size),read=await handle.read(buffer,0,size,position);
    if(!read.bytesRead)break;
    position+=read.bytesRead;bytesRead+=read.bytesRead;const chunk=buffer.subarray(0,read.bytesRead);let start=0;
    for(let index=0;index<chunk.length;index++)if(chunk[index]===10){const segment=chunk.subarray(start,index),lineParts=segment.length?[...parts,segment]:parts;
     if(lineParts.length){const result=readSequence(lineParts.length===1?lineParts[0]!:Buffer.concat(lineParts));return result;}
     parts=[];start=index+1;
    }
    if(start<chunk.length)parts.push(chunk.subarray(start));
   }
   if(position>=stat.size&&parts.length){const line=parts.length===1?parts[0]!:Buffer.concat(parts);return readSequence(line);}
   return{complete:position>=stat.size};
  }catch{return{complete:false};}finally{await handle.close();}
 }
 async snapshot(sessionId:string,sequence:number,files:Record<string,string>,inventoryComplete=false,omittedPaths:string[]=[],omissionsTruncated=false,canPublish?:()=>boolean):Promise<void>{
  return this.serialize(async()=>{await this.assertRecorderOwnership();
   await this.snapshotInternal(sessionId,sequence,files,inventoryComplete,omittedPaths,omissionsTruncated,canPublish);});
 }
 private async snapshotInternal(sessionId: string, sequence: number, files: Record<string,string>,inventoryComplete=false,omittedPaths:string[]=[],omissionsTruncated=false,canPublish?:()=>boolean): Promise<void> {
  if(!/^[\w-]{1,128}$/.test(sessionId)||!Number.isSafeInteger(sequence)||sequence<0||!files||typeof files!=='object'||Array.isArray(files)||Object.entries(files).some(([file,hash])=>!validRelativePath(file)||typeof hash!=='string'||!/^[a-f0-9]{64}$/.test(hash))||!Array.isArray(omittedPaths)||omittedPaths.length>500||omittedPaths.some(file=>!validRelativePath(file))||typeof inventoryComplete!=='boolean'||typeof omissionsTruncated!=='boolean')throw new Error('Invalid snapshot target or content reference');
  const name=`snapshot-${sessionId}-${sequence}.json`,prefix=`snapshot-${sessionId}-`;
  const sorted=Object.fromEntries(Object.entries(files).sort(([a],[b])=>a.localeCompare(b))),omissions=[...new Set(omittedPaths)].sort();
  const value:Snapshot={schemaVersion:1,sessionId,sequence,timestamp:Date.now(),files:sorted,...(inventoryComplete?{inventoryComplete:true}:{}),...(omissions.length?{omittedPaths:omissions}:{}),...(omissionsTruncated?{omissionsTruncated:true}:{}),fingerprint:snapshotHash(sorted,inventoryComplete,omissions,omissionsTruncated)};
  const serialized=JSON.stringify(value);if(Buffer.byteLength(serialized,'utf8')>maxSnapshotBytes)throw new Error('Snapshot exceeds the 256 MiB storage compatibility bound');
  await this.validatePublishedContent(snapshotContentHashes(sorted),canPublish);
  await this.assertRecorderOwnership();
  await this.atomic(path.join(this.root,name),serialized,canPublish);

  const recent:{name:string;sequence:number}[]=[],snapshotDirectory=await fs.opendir(this.root);
  try{
   for await(const entry of snapshotDirectory){
    if(!entry.isFile()||!entry.name.startsWith(prefix)||!entry.name.endsWith('.json'))continue;
    const sequenceText=entry.name.slice(prefix.length,-'.json'.length),snapshotSequence=Number(sequenceText);
    if(String(snapshotSequence)!==sequenceText||!Number.isSafeInteger(snapshotSequence)||snapshotSequence<0)continue;
    recent.push({name:entry.name,sequence:snapshotSequence});recent.sort((a,b)=>a.sequence-b.sequence);if(recent.length>20)recent.shift();
   }
  }finally{await snapshotDirectory.close().catch(()=>undefined);}
  const recentNames=new Set(recent.map(candidate=>candidate.name));
  const eventAnchor=await this.firstSnapshotRetentionAnchor(sessionId);if(!eventAnchor.complete)return;
  const eventAnchorName=eventAnchor.name;
  const checkpointSequences=await this.checkpointSnapshotSequencesForRetention(sessionId,recentNames,eventAnchorName);
  const keep=new Set(recentNames);keep.add(name);if(eventAnchorName)keep.add(eventAnchorName);
  const cleanupDirectory=await fs.opendir(this.root);
  try{
   for await(const entry of cleanupDirectory){
    if(!entry.isFile()||!entry.name.startsWith(prefix)||!entry.name.endsWith('.json')||keep.has(entry.name))continue;
    const sequenceText=entry.name.slice(prefix.length,-'.json'.length),snapshotSequence=Number(sequenceText);
    if(String(snapshotSequence)!==sequenceText||!Number.isSafeInteger(snapshotSequence)||snapshotSequence<0)continue;
    if(checkpointSequences.has(snapshotSequence))continue;
    await fs.unlink(path.join(this.root,entry.name)).catch(()=>undefined);
   }
  }finally{await cleanupDirectory.close().catch(()=>undefined);}
 }
}
