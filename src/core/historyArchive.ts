import * as fs from 'fs/promises';
import { constants as fsConstants } from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';
import { hashContent } from './content';
import { createHistoricalPathVisibility } from './historicalPathAccess';
import { InspectionConfig } from './localInspection';
import { Checkpoint, HistoryEvent, Session, Snapshot } from './model';
import { assertSafeRestorePath } from './pathSafety';
import { containsLikelySecret } from './secretDetection';
import { HistoryStore, snapshotHash } from './store';
import { checkpointMatchesEvent } from './checkpointEvidence';

type Policy=Pick<InspectionConfig,'patterns'|'rootPrefixes'|'singleRoot'>;
interface ArchiveSession {session:Session;baseline:Snapshot;events:HistoryEvent[];checkpoints:Checkpoint[]}
interface HistoryArchive {schemaVersion:1;kind:'parallax-file-history';workspaceId:string;sessions:ArchiveSession[];contents:Record<string,string>}
const MAX_BYTES=32*1024*1024,MAX_CONTENT=16*1024*1024,MAX_BLOB=2*1024*1024;
const ID=/^[\w-]{1,128}$/,HASH=/^[a-f0-9]{64}$/;
const kinds=new Set(['create','modify','delete','rename','save','checkpoint','session-start','session-end',
 'workspace-baseline','git-commit','git-checkout','git-head','snapshot']);
const digest=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const same=(a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
function fields(value:Record<string,unknown>,allowed:string[]):void{
 if(Object.keys(value).some(key=>!allowed.includes(key)))throw new Error('Unsupported archive field');
}
function time(value:unknown):value is number{
 return Number.isSafeInteger(value)&&Number(value)>=0&&Number(value)<=8_640_000_000_000_000;
}
function label(value:unknown):value is string{
 return typeof value==='string'&&value.length<=4096&&!/[\u0000-\u001f\u007f\u2028\u2029]/.test(value)&&
  !containsLikelySecret(value)&&!/(?:[A-Za-z]:[\\/]|\\\\|(?:^|\s)\/(?:home|Users|tmp|etc|var)\/|https?:\/\/)/i.test(value);
}
function safeName(value:unknown):value is string{
 return label(value)&&value.length<=256&&!/[\\/:]/.test(value);
}
export function createHistoryArchivePathVisibility(policy:Policy):(name:string)=>boolean{
 const win=createHistoricalPathVisibility(policy.patterns,policy.rootPrefixes,'win32');
 const mac=createHistoricalPathVisibility(policy.patterns,policy.rootPrefixes,'darwin');
 return name=>{
  try{assertSafeRestorePath(name,'win32');assertSafeRestorePath(name,'posix');
   return (policy.rootPrefixes.length>0||policy.singleRoot===true||!/^@[a-f0-9]{12}\//i.test(name))&&win(name)&&mac(name);
  }catch{return false;}
 };
}

// Require every historical reference to have a visible, continuous file lineage.
function validateLineage(item:ArchiveSession):void{
 const state=new Map<string,string>(Object.entries(item.baseline.files));
 for(const event of item.events.slice(2)){
  const name=event.path,old=event.kind==='rename'?event.oldPath:name,prior=old?state.get(old):undefined;
  if(event.previousHash!==undefined&&event.previousHash!==prior)throw new Error('Unverified previous content reference');
  if(event.kind==='rename'){
   if(!old||!name||!prior||event.contentHash!==undefined&&event.contentHash!==prior)throw new Error('Incomplete rename lineage');
   state.delete(old);state.set(name,prior);
  }else if(event.kind==='delete'){
   if(!name||!prior||event.contentHash!==undefined)throw new Error('Incomplete deletion lineage');
   state.delete(name);
  }else if(event.kind==='create'||event.kind==='modify'||event.kind==='save'){
   if(!name||!event.contentHash||event.kind!=='create'&&!prior)throw new Error('Incomplete file lineage');
   if(event.kind==='create'&&prior)throw new Error('Conflicting file creation');
   state.set(name,event.contentHash);
  }else if(event.contentHash!==undefined||event.previousHash!==undefined||name!==undefined||event.oldPath!==undefined){
   throw new Error('Unexpected non-file content reference');
  }
 }
}

/** Validate all content and references before any import writes. */
export function inspectHistoryArchive(bytes:Buffer,policy:Policy,workspaceId:string){
 if(bytes.length>MAX_BYTES||!HASH.test(workspaceId))throw new Error('Invalid history archive');
 const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes),raw:unknown=JSON.parse(text);
 if(!object(raw)||JSON.stringify(raw)!==text)throw new Error('Noncanonical history archive');
 fields(raw,['schemaVersion','kind','workspaceId','sessions','contents']);
 if(raw.schemaVersion!==1||raw.kind!=='parallax-file-history'||raw.workspaceId!==workspaceId||
  !Array.isArray(raw.sessions)||!raw.sessions.length||raw.sessions.length>100||!object(raw.contents))
  throw new Error('Invalid history archive');
 const labelWin=createHistoricalPathVisibility(policy.patterns,[],'win32');
 const labelMac=createHistoricalPathVisibility(policy.patterns,[],'darwin');
 const visibleName=(value:unknown):value is string=>{
  if(!safeName(value))return false;
  const parts=value.match(/[\p{L}\p{N}._-]+/gu)??[];
  const tokens=[value,...parts,...parts.map(part=>part.replace(/\.+$/,''))];
  return tokens.every(token=>!token||labelWin(token)&&labelMac(token));
 };
 const visible=createHistoryArchivePathVisibility(policy),refs=new Set<string>(),sessionIds=new Set<string>(),eventIds=new Set<string>(),checkpointIds=new Set<string>();
 const previewPaths=new Set<string>(),previewNames=new Set<string>(),previewMetadata=new Set<string>();
 const remember=(set:Set<string>,value:string,max:number)=>{set.add(value);if(set.size>max)throw new Error('Archive preview limit exceeded');};
 const validPath=(name:unknown):name is string=>typeof name==='string'&&name.length<=4096&&visible(name);
 const reference=(hash:unknown)=>{if(typeof hash!=='string'||!HASH.test(hash))throw new Error('Invalid content reference');
  refs.add(hash);if(refs.size>5000)throw new Error('History content limit exceeded');};
 let eventCount=0,checkpointCount=0;
 for(const item of raw.sessions){
  if(!object(item)||!object(item.session)||!object(item.baseline)||!Array.isArray(item.events)||!Array.isArray(item.checkpoints))
   throw new Error('Invalid archived session');
  fields(item,['session','baseline','events','checkpoints']);
  const session=item.session,base=item.baseline;
  fields(session,['id','workspaceId','startedAt','endedAt']);
  if(typeof session.id!=='string'||!ID.test(session.id)||sessionIds.has(session.id)||session.workspaceId!==workspaceId||
   !time(session.startedAt)||!time(session.endedAt)||session.endedAt<session.startedAt)throw new Error('Invalid or open session');
  sessionIds.add(session.id);
  fields(base,['schemaVersion','sessionId','sequence','timestamp','files','inventoryComplete','omittedPaths','omissionsTruncated','fingerprint']);
  if(base.schemaVersion!==1||base.sessionId!==session.id||base.sequence!==2||!time(base.timestamp)||!object(base.files)||
   Object.keys(base.files).length>5000||base.inventoryComplete!==undefined&&typeof base.inventoryComplete!=='boolean'||
   base.omittedPaths!==undefined&&(!Array.isArray(base.omittedPaths)||base.omittedPaths.length>500||base.omittedPaths.some(name=>!validPath(name)))||
   base.omissionsTruncated!==undefined&&typeof base.omissionsTruncated!=='boolean')throw new Error('Invalid or private baseline');
  for(const name of (base.omittedPaths as string[]|undefined)??[])remember(previewPaths,name,5000);
  for(const [name,hash] of Object.entries(base.files)){if(!validPath(name))throw new Error('Excluded baseline path');remember(previewPaths,name,5000);reference(hash);}
  const files=base.files as Record<string,string>;
  if(typeof base.fingerprint!=='string'||base.fingerprint!==snapshotHash(files,base.inventoryComplete===true,
   (base.omittedPaths as string[]|undefined)??[],base.omissionsTruncated===true))throw new Error('Baseline integrity mismatch');
  if(item.events.length<3||item.events.length>5000||(eventCount+=item.events.length)>20000)throw new Error('History event limit exceeded');
  for(let index=0;index<item.events.length;index++){
   const event=item.events[index];if(!object(event))throw new Error('Invalid event');
   if(Buffer.byteLength(JSON.stringify(event),'utf8')>16384)throw new Error('Event metadata limit exceeded');
   fields(event,['schemaVersion','id','workspaceId','sessionId','sequence','timestamp','kind','path','oldPath','contentHash','previousHash','name','metadata']);
   if(event.schemaVersion!==1||typeof event.id!=='string'||!ID.test(event.id)||eventIds.has(event.id)||event.workspaceId!==workspaceId||
    event.sessionId!==session.id||event.sequence!==index+1||!time(event.timestamp)||typeof event.kind!=='string'||!kinds.has(event.kind)||
    index===0&&event.kind!=='session-start'||index===1&&event.kind!=='workspace-baseline'||
    index===item.events.length-1&&event.kind!=='session-end'||
    index>0&&event.kind==='session-start'||index!==1&&event.kind==='workspace-baseline'||
    index!==item.events.length-1&&event.kind==='session-end')throw new Error('Incomplete or invalid event history');
   eventIds.add(event.id);
   if(event.path!==undefined&&!validPath(event.path)||event.oldPath!==undefined&&!validPath(event.oldPath)||
    ['create','modify','delete','rename','save'].includes(event.kind)&&!validPath(event.path)||
    event.kind==='rename'&&!validPath(event.oldPath)||event.name!==undefined&&!visibleName(event.name)||
    index<2&&(event.path!==undefined||event.oldPath!==undefined||event.contentHash!==undefined||event.previousHash!==undefined))
    throw new Error('Excluded or invalid event fields');
   if(typeof event.path==='string')remember(previewPaths,event.path,5000);
   if(typeof event.oldPath==='string')remember(previewPaths,event.oldPath,5000);
   if(typeof event.name==='string')remember(previewNames,event.name,1000);
   if(event.contentHash!==undefined)reference(event.contentHash);
   if(event.previousHash!==undefined)reference(event.previousHash);
   if(event.metadata!==undefined){
    if(!object(event.metadata)||Object.keys(event.metadata).length>8)throw new Error('Unsupported event metadata');
    for(const [key,value] of Object.entries(event.metadata)){
     if(!['files','complete','repository','previousCommit','commit','previousRef','ref','checkpointId','operation'].includes(key)||
      key==='operation'&&(!['create','modify','delete'].includes(event.kind)||value!=='parallax-recovery')||
      key==='checkpointId'&&(event.kind!=='checkpoint'||typeof value!=='string'||!ID.test(value))||!label(value)||
      !/^[\w./@-]{0,256}$/.test(value)||value.split('/').includes('..')||value.startsWith('/')||
      (key==='repository'||value.includes('/'))&&value!==''&&!validPath(value))throw new Error('Unsupported or private event metadata');
     remember(previewMetadata,key+'='+value,1000);
    }
   }
  }
  validateLineage(item as unknown as ArchiveSession);
  if((checkpointCount+=item.checkpoints.length)>1000)throw new Error('Checkpoint limit exceeded');
  for(const checkpoint of item.checkpoints){
   if(!object(checkpoint))throw new Error('Invalid checkpoint');
   fields(checkpoint,['id','sessionId','workspaceId','timestamp','sequence','name']);
   if(typeof checkpoint.id!=='string'||!ID.test(checkpoint.id)||checkpointIds.has(checkpoint.id)||
    checkpoint.sessionId!==session.id||checkpoint.workspaceId!==workspaceId||!time(checkpoint.timestamp)||
    !Number.isSafeInteger(checkpoint.sequence)||Number(checkpoint.sequence)<1||Number(checkpoint.sequence)>item.events.length||
    !visibleName(checkpoint.name))throw new Error('Invalid checkpoint');
   remember(previewNames,checkpoint.name,1000);
   checkpointIds.add(checkpoint.id);
  }
  const archived=item as unknown as ArchiveSession;
  const byCheckpointId=new Map(archived.checkpoints.map(c=>[c.id,c]));
  for(const event of archived.events){
   const id=event.metadata?.checkpointId;if(id===undefined)continue;
   const checkpoint=byCheckpointId.get(id);
   if(!checkpoint||!checkpointMatchesEvent(checkpoint,event))throw new Error('Unlinked checkpoint event');
  }
 }
 if(refs.size>5000||Object.keys(raw.contents).length!==refs.size)throw new Error('Invalid content inventory');
 let totalBytes=0,encodedBytes=0;
 for(const [hash,base64] of Object.entries(raw.contents)){
  if(!HASH.test(hash)||!refs.has(hash)||typeof base64!=='string'||base64.length>Math.ceil(MAX_BLOB/3)*4)
   throw new Error('Invalid archived content');
  encodedBytes+=base64.length;
  const data=Buffer.from(base64,'base64');
  if(data.toString('base64')!==base64||data.length>MAX_BLOB||(totalBytes+=data.length)>MAX_CONTENT||digest(data)!==hash)
   throw new Error('Archived content integrity or size mismatch');
  const decoded=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(data);
  if(hashContent(decoded)!==hash||containsLikelySecret(decoded))throw new Error('Unsafe archived content');
 }
 if(bytes.length-encodedBytes>8*1024*1024)throw new Error('Archive metadata limit exceeded');
 return {archive:raw as unknown as HistoryArchive,summary:{schemaVersion:1,workspaceId,digest:digest(bytes),
  sessions:raw.sessions.length,events:eventCount,checkpoints:checkpointCount,blobs:refs.size,contentBytes:totalBytes,
  paths:[...previewPaths].sort(),names:[...previewNames].sort(),metadata:[...previewMetadata].sort()}};
}

/** Export only complete closed file-history sessions while holding the recorder lease. */
export async function prepareHistoryArchive(config:InspectionConfig,isCancelled:()=>boolean=()=>false,heldWriter?:HistoryStore,
 readOnlyPreview=false,selectedSessionIds?:readonly string[]):Promise<{bytes:Buffer;summary:ReturnType<typeof inspectHistoryArchive>['summary']}>{
 if(selectedSessionIds!==undefined&&(!Array.isArray(selectedSessionIds)||!selectedSessionIds.length||selectedSessionIds.length>100||
  new Set(selectedSessionIds).size!==selectedSessionIds.length||selectedSessionIds.some(id=>typeof id!=='string'||!ID.test(id))))
  throw new Error('Invalid session selection');
 const selection=selectedSessionIds?new Set(selectedSessionIds):undefined;
 if(!HASH.test(config.workspaceId)||!path.isAbsolute(config.directory))throw new Error('Invalid history source');
 const rootInfo=await fs.lstat(config.directory);
 if(!rootInfo.isDirectory()||rootInfo.isSymbolicLink()||!same(await fs.realpath(config.directory),config.directory))
  throw new Error('Unsafe history source');
 const writer=heldWriter??new HistoryStore(config.directory,config.workspaceId),reader=new HistoryStore(config.directory,config.workspaceId,true);
 const checkUnlocked=async()=>{
  for(const name of ['recorder.lock','recorder.lock.reclaim','.parallax-history-merge-pending','.parallax-history-import-incomplete']){
   try{await fs.lstat(path.join(config.directory,name));throw new Error('Stop recording or recover pending history before previewing');}
   catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
  }
 };
 if(readOnlyPreview){
  if(heldWriter)throw new Error('Invalid read-only preview');
  await checkUnlocked();
 }else if(heldWriter){
  if(writer.storageDirectory!==config.directory||writer.workspaceId!==config.workspaceId)throw new Error('History lease belongs to another store');
  await writer.assertWriterLease();
 }else await writer.acquireWriterLease();
 try{
  const sessions:Session[]=[],checkpoints:Checkpoint[]=[];
  const dir=await fs.opendir(config.directory);let count=0;
  for await(const entry of dir){
   if(isCancelled())throw new Error('History archive cancelled');
   if(++count>100000)throw new Error('History directory exceeds the scan limit');
   const sessionMatch=/^session-([\w-]{1,128})\.json$/.exec(entry.name);
   const checkpointMatch=/^checkpoint-([\w-]{1,128})\.json$/.exec(entry.name);
   if(sessionMatch&&(!selection||selection.has(sessionMatch[1]!))){const value=await reader.getSession(sessionMatch[1]!);if(!value||sessions.length>=100)throw new Error('Invalid or excessive sessions');sessions.push(value);}
   if(checkpointMatch){const value=await reader.getCheckpoint(checkpointMatch[1]!);if(!value)throw new Error('Invalid checkpoint');if(selection&&!selection.has(value.sessionId))continue;if(checkpoints.length>=1000)throw new Error('Invalid or excessive checkpoints');checkpoints.push(value);}
  }
  if(!sessions.length||selection&&sessions.length!==selection.size||checkpoints.some(c=>!sessions.some(s=>s.id===c.sessionId)))throw new Error('Incomplete session catalog');
  sessions.sort((a,b)=>a.startedAt-b.startedAt||a.id.localeCompare(b.id));
  const items:ArchiveSession[]=[],hashes=new Set<string>();let eventCount=0,metadataBytes=0;
  const contentDir=await fs.lstat(path.join(config.directory,'content'));
  if(!contentDir.isDirectory()||contentDir.isSymbolicLink())throw new Error('Unsafe content directory');
  for(const session of sessions){
   if(isCancelled())throw new Error('History archive cancelled');
   if(session.endedAt===undefined)throw new Error('Stop recording before exporting history');
   const baseline=await reader.getSnapshotAt(session.id,2,8*1024*1024,5000);
   if(!baseline)throw new Error('Original baseline is unavailable');
   const eventFile=path.join(config.directory,'events-'+session.id+'.jsonl'),eventInfo=await fs.lstat(eventFile);
   if(!eventInfo.isFile()||eventInfo.isSymbolicLink()||eventInfo.size+metadataBytes>8*1024*1024)throw new Error('Unsafe event history');
   const events=await reader.eventsBetween(session.id,0,Number.MAX_SAFE_INTEGER,5000);
   const after=await fs.lstat(eventFile);
   if(after.dev!==eventInfo.dev||after.ino!==eventInfo.ino||after.size!==eventInfo.size||after.mtimeMs!==eventInfo.mtimeMs)
    throw new Error('Event history changed during export');
   if((eventCount+=events.length)>20000)throw new Error('History event limit exceeded');
   for(const hash of Object.values(baseline.snapshot.files))hashes.add(hash);
   for(const event of events){if(event.contentHash)hashes.add(event.contentHash);if(event.previousHash)hashes.add(event.previousHash);}
   const item={session,baseline:baseline.snapshot,events,checkpoints:checkpoints.filter(c=>c.sessionId===session.id)};
   metadataBytes+=Buffer.byteLength(JSON.stringify(item),'utf8');
   if(metadataBytes>8*1024*1024||hashes.size>5000)throw new Error('History metadata or content limit exceeded');
   items.push(item);
  }
  for(const item of items)validateLineage(item);
  if(hashes.size>5000)throw new Error('History content limit exceeded');
  // Validate path visibility before reading any content.
  const visible=createHistoryArchivePathVisibility(config);
  for(const item of items){
   const names=[...Object.keys(item.baseline.files),...(item.baseline.omittedPaths??[]),
    ...item.events.flatMap(e=>[e.path,e.oldPath].filter((v):v is string=>typeof v==='string'))];
   if(names.some(name=>!visible(name)))throw new Error('History contains excluded paths');
  }
  const contents:Record<string,string>={};let total=0;
  for(const hash of [...hashes].sort()){
   if(isCancelled())throw new Error('History archive cancelled');
   const blob=await reader.getContentBounded(hash,Math.min(MAX_BLOB,Math.max(1,MAX_CONTENT-total)));
   if('tooLarge' in blob||(total+=blob.byteLength)>MAX_CONTENT)throw new Error('History content limit exceeded');
   contents[hash]=Buffer.from(blob.text,'utf8').toString('base64');
  }
  const bytes=Buffer.from(JSON.stringify({schemaVersion:1,kind:'parallax-file-history',workspaceId:config.workspaceId,sessions:items,contents}),'utf8');
  const summary=inspectHistoryArchive(bytes,config,config.workspaceId).summary;
  if(readOnlyPreview)await checkUnlocked();
  return {bytes,summary};
 }finally{if(!heldWriter&&!readOnlyPreview)await writer.releaseWriterLease();}
}

/** Advisory preview without locks or migrations. Applying always rechecks under a lease. */
export function previewHistoryArchiveSource(config:InspectionConfig,isCancelled:()=>boolean=()=>false){
 return prepareHistoryArchive(config,isCancelled,undefined,true);
}

/** Preview a new isolated history directory. Active history is never overwritten. */
export async function previewHistoryArchiveImport(bytes:Buffer,policy:Policy,workspaceId:string,output:string,protectedStore:string){
 const {summary}=inspectHistoryArchive(bytes,policy,workspaceId);
 if(!path.isAbsolute(output)||!same(path.resolve(output),output)||!path.isAbsolute(protectedStore))throw new Error('Invalid archive destination');
 const protectedInfo=await fs.lstat(protectedStore),parent=path.dirname(output),parentInfo=await fs.lstat(parent);
 const protectedRoot=await fs.realpath(protectedStore),realParent=await fs.realpath(parent);
 const relative=path.relative(protectedRoot,output);
 if(!protectedInfo.isDirectory()||protectedInfo.isSymbolicLink()||!parentInfo.isDirectory()||parentInfo.isSymbolicLink()||
  !same(realParent,parent)||!relative||!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep))
  throw new Error('Unsafe archive destination');
 try{await fs.lstat(output);throw new Error('Archive destination already exists');}
 catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
 const confirmation=hashContent(JSON.stringify(['history-archive-import-v1',summary.digest,output,protectedRoot,parentInfo.dev,parentInfo.ino]));
 return {...summary,output,confirmation,limitations:['Use a private parent directory. Concurrent pathname changes can race file operations.']};
}

/** Stage a validated archive into a newly created directory. */
export async function importHistoryArchive(bytes:Buffer,policy:Policy,workspaceId:string,output:string,protectedStore:string,confirmation:string,isCancelled:()=>boolean=()=>false,
 beforeComplete?:(output:string)=>Promise<void>){
 const preview=await previewHistoryArchiveImport(bytes,policy,workspaceId,output,protectedStore);
 if(confirmation!==preview.confirmation||isCancelled())throw new Error('Archive import confirmation does not match or context changed');
 const {archive}=inspectHistoryArchive(bytes,policy,workspaceId);
 await fs.mkdir(output,{mode:0o700});const root=await fs.lstat(output);
 const check=async(directory:string)=>{
  const current=await fs.lstat(output),dir=await fs.lstat(directory);
  if(!current.isDirectory()||current.isSymbolicLink()||current.dev!==root.dev||current.ino!==root.ino||
   !dir.isDirectory()||dir.isSymbolicLink()||!same(await fs.realpath(directory),directory))throw new Error('Archive destination changed');
 };
 const write=async(directory:string,name:string,data:Buffer)=>{
  if(isCancelled())throw new Error('Archive import context changed');
  await check(directory);const file=path.join(directory,name);
  const handle=await fs.open(file,fsConstants.O_WRONLY|fsConstants.O_CREAT|fsConstants.O_EXCL|(fsConstants.O_NOFOLLOW??0),0o600);
  try{
   const opened=await handle.stat(),located=await fs.lstat(file);await check(directory);
   if(!opened.isFile()||!located.isFile()||located.isSymbolicLink()||opened.dev!==located.dev||opened.ino!==located.ino||
    opened.nlink!==1||!same(await fs.realpath(file),file)||
    process.platform==='linux'&&!same(await fs.realpath('/proc/self/fd/'+handle.fd),file))throw new Error('Archive file changed');
   await handle.writeFile(data);await handle.sync();
  }finally{await handle.close();}
 };
 const marker='.parallax-history-import-incomplete';
 await write(output,marker,Buffer.from(preview.digest));const markerInfo=await fs.lstat(path.join(output,marker));
 await check(output);await fs.mkdir(path.join(output,'content'),{mode:0o700});
 const content=path.join(output,'content');
 for(const [hash,encoded] of Object.entries(archive.contents))await write(content,hash,Buffer.from(encoded,'base64'));
 for(const item of archive.sessions){
  const id=item.session.id;
  await write(output,'session-'+id+'.json',Buffer.from(JSON.stringify(item.session)));
  await write(output,'snapshot-'+id+'-2.json',Buffer.from(JSON.stringify(item.baseline)));
  await write(output,'events-'+id+'.jsonl',Buffer.from(item.events.map(event=>JSON.stringify(event)+'\n').join('')));
  for(const checkpoint of item.checkpoints)await write(output,'checkpoint-'+checkpoint.id+'.json',Buffer.from(JSON.stringify(checkpoint)));
 }
 await check(content);
 const reader=HistoryStore.forImportValidation(output,workspaceId);
 for(const [hash,encoded] of Object.entries(archive.contents)){
  const blob=await reader.getContentBounded(hash,MAX_BLOB);
  if('tooLarge' in blob||Buffer.from(blob.text,'utf8').toString('base64')!==encoded)throw new Error('Staged content validation failed');
 }
 for(const item of archive.sessions){
  const session=await reader.getSession(item.session.id),snapshot=await reader.getSnapshotAt(item.session.id,2,8*1024*1024,5000);
  if(JSON.stringify(session)!==JSON.stringify(item.session)||JSON.stringify(snapshot?.snapshot)!==JSON.stringify(item.baseline))
   throw new Error('Staged history validation failed');
  const events=await reader.eventsBetween(item.session.id,0,Number.MAX_SAFE_INTEGER,5000);
  if(JSON.stringify(events)!==JSON.stringify(item.events))throw new Error('Staged event validation failed');
  for(const checkpoint of item.checkpoints)
   if(JSON.stringify(await reader.getCheckpoint(checkpoint.id))!==JSON.stringify(checkpoint))throw new Error('Staged checkpoint validation failed');
 }
 if(beforeComplete){await check(output);if(isCancelled())throw new Error('Archive import context changed');await beforeComplete(output);}
 if(isCancelled())throw new Error('Archive import context changed');
 await check(output);const current=await fs.lstat(path.join(output,marker));
 if(current.dev!==markerInfo.dev||current.ino!==markerInfo.ino||!current.isFile()||current.isSymbolicLink())throw new Error('Archive marker changed');
 await fs.unlink(path.join(output,marker));return preview;
}
