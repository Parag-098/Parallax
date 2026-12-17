import * as fs from 'fs/promises';
import { constants as fsConstants } from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { hashContent } from './content';
import { restoreTemporaryPath } from './restore';
import { assertSafeRestorePath, restorePathKey } from './pathSafety';

export const restoreJournalMaxBytes=16*1024*1024;
export const restoreJournalMaxEntries=10000;

export interface RestoreJournalEntry {
 folderUri:string;
 path:string;
 temporaryPath:string;
 beforeHash:string|null;
 targetHash:string|null;
}

export interface RestoreJournalDraft {
 transactionId:string;
 workspaceId:string;
 sessionId:string;
 createdAt:number;
 entries:RestoreJournalEntry[];
}

export interface RestoreJournal extends RestoreJournalDraft {
 schemaVersion:1;
 fingerprint:string;
}

function fingerprintPayload(draft:RestoreJournalDraft):string{return JSON.stringify({schemaVersion:1,transactionId:draft.transactionId,workspaceId:draft.workspaceId,sessionId:draft.sessionId,createdAt:draft.createdAt,entries:draft.entries.map(entry=>({folderUri:entry.folderUri,path:entry.path,temporaryPath:entry.temporaryPath,beforeHash:entry.beforeHash,targetHash:entry.targetHash}))});}

function validateDraft(value:unknown):RestoreJournalDraft{
 if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Restore journal is malformed');
 const row=value as Partial<RestoreJournal>;
 if(row.schemaVersion!==1||typeof row.transactionId!=='string'||!/^[0-9a-f-]{36}$/.test(row.transactionId)||typeof row.workspaceId!=='string'||row.workspaceId.length<1||row.workspaceId.length>256||/[\u0000-\u001f]/.test(row.workspaceId)||typeof row.sessionId!=='string'||!/^[\w-]{1,128}$/.test(row.sessionId)||!Number.isFinite(row.createdAt)||row.createdAt!<0||row.createdAt!>8_640_000_000_000_000||!Array.isArray(row.entries)||row.entries.length<1||row.entries.length>restoreJournalMaxEntries||typeof row.fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(row.fingerprint))throw new Error('Restore journal header is invalid');
 const unique=new Set<string>(),targetKeys=new Set<string>(),temporaryKeys=new Set<string>(),entries:RestoreJournalEntry[]=[];
 for(const item of row.entries){
  if(!item||typeof item!=='object'||Array.isArray(item))throw new Error('Restore journal entry is invalid');
  const entry=item as RestoreJournalEntry;
  if(typeof entry.folderUri!=='string'||entry.folderUri.length<1||entry.folderUri.length>4096||/[\u0000-\u001f]/.test(entry.folderUri)||typeof entry.path!=='string'||entry.path.length>4096||typeof entry.temporaryPath!=='string'||entry.temporaryPath.length>4096||!(entry.beforeHash===null||typeof entry.beforeHash==='string'&&/^[a-f0-9]{64}$/.test(entry.beforeHash))||!(entry.targetHash===null||typeof entry.targetHash==='string'&&/^[a-f0-9]{64}$/.test(entry.targetHash))||entry.beforeHash===entry.targetHash)throw new Error('Restore journal entry fields are invalid');
  let parsed:URL;try{parsed=new URL(entry.folderUri);}catch{throw new Error('Restore journal contains an invalid workspace folder URI');}
  if(parsed.protocol!=='file:')throw new Error('Restore journal contains a non-local workspace folder');
  assertSafeRestorePath(entry.path);assertSafeRestorePath(entry.temporaryPath);if(entry.temporaryPath!==restoreTemporaryPath(entry.path,row.transactionId))throw new Error(`Restore journal contains an invalid temporary path: ${entry.path}`);
  const rootKey=entry.folderUri+'\n',key=rootKey+restorePathKey(entry.path),temporaryKey=rootKey+restorePathKey(entry.temporaryPath);if(unique.has(key))throw new Error(`Restore journal contains a duplicate path: ${entry.path}`);unique.add(key);targetKeys.add(key);if(temporaryKeys.has(temporaryKey))throw new Error(`Restore journal contains duplicate temporary paths: ${entry.temporaryPath}`);temporaryKeys.add(temporaryKey);
  entries.push({folderUri:entry.folderUri,path:entry.path,temporaryPath:entry.temporaryPath,beforeHash:entry.beforeHash,targetHash:entry.targetHash});
 }
 for(const key of temporaryKeys)if(targetKeys.has(key))throw new Error('Restore journal temporary path collides with a restore target');
 return{transactionId:row.transactionId,workspaceId:row.workspaceId,sessionId:row.sessionId,createdAt:row.createdAt!,entries};
}

function makeRecord(draft:RestoreJournalDraft):RestoreJournal{return{schemaVersion:1,...draft,fingerprint:hashContent(fingerprintPayload(draft))};}

export class RestoreJournalStore {
 private readonly journalPath:string;
 constructor(private readonly root:string,private readonly workspaceId:string){this.journalPath=path.join(root,'restore-journal-v1.json');}

 async write(draft:RestoreJournalDraft):Promise<RestoreJournal>{
  const validated=validateDraft({schemaVersion:1,...draft,fingerprint:hashContent(fingerprintPayload(draft))});
  if(validated.workspaceId!==this.workspaceId)throw new Error('Restore journal workspace identity does not match its storage');
  const record=makeRecord(validated),serialized=JSON.stringify(record);
  if(Buffer.byteLength(serialized,'utf8')>restoreJournalMaxBytes)throw new Error('Restore journal exceeds the 16 MiB safety limit');
  await fs.mkdir(this.root,{recursive:true});
  if(await fs.access(this.journalPath).then(()=>true,()=>false))throw new Error('An interrupted workspace restore already needs attention');
  const temporary=`${this.journalPath}.${randomUUID()}.tmp`,handle=await fs.open(temporary,'wx',0o600);
  try{await handle.writeFile(serialized,'utf8');await handle.sync();}finally{await handle.close();}
  try{if(await fs.access(this.journalPath).then(()=>true,()=>false))throw new Error('An interrupted workspace restore already needs attention');await fs.rename(temporary,this.journalPath);}catch(error){await fs.unlink(temporary).catch(()=>undefined);throw error;}
  return record;
 }

 async read():Promise<RestoreJournal|undefined>{
  let info;try{info=await fs.lstat(this.journalPath);}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw error;}
  if(!info.isFile()||info.isSymbolicLink()||info.size>restoreJournalMaxBytes)throw new Error('Restore journal is not a bounded regular file');
  const flags=fsConstants.O_RDONLY|(process.platform!=='win32'&&typeof fsConstants.O_NOFOLLOW==='number'?fsConstants.O_NOFOLLOW:0),handle=await fs.open(this.journalPath,flags);
  let value:unknown;
  try{const current=await handle.stat();if(!current.isFile()||current.size>restoreJournalMaxBytes)throw new Error('Restore journal exceeds the 16 MiB safety limit');const bytes=Buffer.alloc(current.size);let offset=0;while(offset<bytes.length){const result=await handle.read(bytes,offset,bytes.length-offset,offset);if(result.bytesRead===0)throw new Error('Restore journal changed during read');offset+=result.bytesRead;}const extra=Buffer.alloc(1),tail=await handle.read(extra,0,1,bytes.length);if(tail.bytesRead)throw new Error('Restore journal grew beyond its read bound');value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}finally{await handle.close();}
  const draft=validateDraft(value),record=value as RestoreJournal;if(draft.workspaceId!==this.workspaceId||record.fingerprint!==hashContent(fingerprintPayload(draft)))throw new Error('Restore journal integrity or workspace identity check failed');return{schemaVersion:1,...draft,fingerprint:record.fingerprint};
 }

 async clear(transactionId:string):Promise<boolean>{const record=await this.read();if(!record)return false;if(record.transactionId!==transactionId)throw new Error('Refusing to clear a different restore transaction');await fs.unlink(this.journalPath);return true;}
}
