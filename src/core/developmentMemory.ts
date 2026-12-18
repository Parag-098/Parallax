import * as fs from 'fs/promises';
import { assertStableStorageIdentity, sameStableStorageIdentity } from './storageIdentity';
import { constants as fsConstants } from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { containsLikelySecret } from './secretDetection';
import { isHistoricalPathVisible } from './historicalPathAccess';
import { assertHistoryImportComplete } from './store';

export type MemoryEvidence=
  |{kind:'event';sessionId:string;sequence:number;eventId:string;file?:{path:string;contentHash:string};checkpointId?:string}
  |{kind:'verification';runId:string}
  |{kind:'causal';reportId:string}
  |{kind:'terminal';runId:string;sessionId:string}
  |{kind:'debug';runId:string;sessionId:string;observationId:string}
  |{kind:'task';runId:string;sessionId:string};
export const MEMORY_CATEGORIES=['note','decision','architecture','attempt','reverted','configuration','failure','task','issue','checkpoint','experiment'] as const;
export type MemoryCategory=typeof MEMORY_CATEGORIES[number];
export interface DecisionDetails { rationale:string; alternatives:string; consequences:string; }
export interface DevelopmentMemoryNote {
  schemaVersion:1|2|3|4|5|6|7;id:string;workspaceId:string;createdAt:number;text:string;evidence:MemoryEvidence;category?:MemoryCategory;decision?:DecisionDetails;
}
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const ID=/^[\w-]{1,128}$/;
const MAX_NOTES=500,MAX_BYTES=16*1024;
const delay=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
function validEvidence(value:unknown):value is MemoryEvidence{
  if(!value||typeof value!=='object')return false;
  const e=value as Partial<{kind:string;sessionId:string;sequence:number;eventId:string;runId:string;reportId:string;observationId:string;file:{path:string;contentHash:string};checkpointId:string}>;
  const allowed=e.kind==='event'?['kind','sessionId','sequence','eventId','file','checkpointId']:e.kind==='debug'?['kind','runId','sessionId','observationId']:e.kind==='task'||e.kind==='terminal'?['kind','runId','sessionId']:e.kind==='causal'?['kind','reportId']:['kind','runId'];
  if(Object.keys(value).some(key=>!allowed.includes(key)))return false;
  if(e.file!==undefined&&(!e.file||typeof e.file!=='object'||Array.isArray(e.file)||
   Object.keys(e.file).some(key=>!['path','contentHash'].includes(key))||typeof e.file.path!=='string'||
   e.file.path.length>4096||!isHistoricalPathVisible(e.file.path,[])||containsLikelySecret(e.file.path)||
   typeof e.file.contentHash!=='string'||!/^[a-f0-9]{64}$/.test(e.file.contentHash)))return false;
  if(e.checkpointId!==undefined&&(typeof e.checkpointId!=='string'||!ID.test(e.checkpointId)||e.file!==undefined))return false;
  return e.kind==='event'&&typeof e.sessionId==='string'&&ID.test(e.sessionId)&&Number.isSafeInteger(e.sequence)&&
    Number(e.sequence)>=0&&Number(e.sequence)<Number.MAX_SAFE_INTEGER&&typeof e.eventId==='string'&&ID.test(e.eventId)||
    e.kind==='verification'&&typeof e.runId==='string'&&ID.test(e.runId)||
    e.kind==='causal'&&typeof e.reportId==='string'&&UUID.test(e.reportId)||
    (e.kind==='task'||e.kind==='terminal'||e.kind==='debug')&&typeof e.runId==='string'&&UUID.test(e.runId)&&typeof e.sessionId==='string'&&UUID.test(e.sessionId)&&
    (e.kind!=='debug'||typeof e.observationId==='string'&&UUID.test(e.observationId));
}
export function validateNote(value:unknown,workspaceId:string,id:string):DevelopmentMemoryNote{
  if(!value||typeof value!=='object')throw new Error('Invalid memory note');
  const n=value as DevelopmentMemoryNote;
  if(Object.keys(n).some(key=>!['schemaVersion','id','workspaceId','createdAt','text','evidence','category','decision'].includes(key)))throw new Error('Invalid memory note');
  if((n.schemaVersion!==1&&n.schemaVersion!==2&&n.schemaVersion!==3&&n.schemaVersion!==4&&n.schemaVersion!==5&&n.schemaVersion!==6&&n.schemaVersion!==7)||
    (n.schemaVersion===1?n.category!==undefined:n.schemaVersion>=4?n.category!==undefined&&!MEMORY_CATEGORIES.includes(n.category):!MEMORY_CATEGORIES.includes(n.category!))||n.id!==id||n.workspaceId!==workspaceId||!UUID.test(id)||
    !Number.isSafeInteger(n.createdAt)||n.createdAt<0||typeof n.text!=='string'||!n.text.trim()||
    n.text.length>1000||containsLikelySecret(n.text)||!validEvidence(n.evidence))throw new Error('Invalid memory note');
  const enriched=n.evidence.kind==='event'&&(n.evidence.file!==undefined||n.evidence.checkpointId!==undefined);
  if(enriched!==(n.schemaVersion===4))throw new Error('Invalid memory evidence version');
  if((n.evidence.kind==='task')!==(n.schemaVersion===5))throw new Error('Invalid task evidence version');
  if((n.evidence.kind==='causal')!==(n.schemaVersion===6))throw new Error('Invalid causal evidence version');
  if((n.evidence.kind==='terminal'||n.evidence.kind==='debug')!==(n.schemaVersion===7))throw new Error('Invalid activity evidence version');
  if(n.schemaVersion===3||(n.schemaVersion>=4&&n.decision!==undefined)){
   const d=n.decision;
   if(n.category!=='decision'||!d||typeof d!=='object'||Array.isArray(d)||
    Object.keys(d).some(key=>!['rationale','alternatives','consequences'].includes(key))||
    [d.rationale,d.alternatives,d.consequences].some(v=>typeof v!=='string'||v.length>1000||containsLikelySecret(v))||
    !d.rationale.trim()||!d.consequences.trim())throw new Error('Invalid decision details');
  }else if(n.decision!==undefined)throw new Error('Invalid memory note');
  if(Buffer.byteLength(JSON.stringify(n),'utf8')>MAX_BYTES)throw new Error('Memory note exceeds its size limit');
  return n;
}

/** Separate, bounded user notes. History and verification records are never modified. */
export class DevelopmentMemoryStore{
  private readonly directory:string;
  constructor(root:string,private readonly workspaceId:string){
    if(!path.isAbsolute(root)||!/^[a-f0-9]{64}$/.test(workspaceId))throw new Error('Invalid memory workspace');
    this.directory=path.join(root,'memory-v1');
  }
  private async ensureDirectory(create:boolean):Promise<boolean>{
    if(create)await fs.mkdir(this.directory,{mode:0o700}).catch(error=>{if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;});
    try{
      const info=await fs.lstat(this.directory,{bigint:true});assertStableStorageIdentity(info);
      if(!info.isDirectory()||info.isSymbolicLink())throw new Error('Invalid memory directory');
      if(create&&process.platform!=='win32'){
       const handle=await fs.open(this.directory,fsConstants.O_RDONLY|(fsConstants.O_DIRECTORY??0)|(fsConstants.O_NOFOLLOW??0));
       try{
        const opened=await handle.stat({bigint:true});
        if(!opened.isDirectory()||!sameStableStorageIdentity(opened,info)||process.getuid&&opened.uid!==BigInt(process.getuid()))
         throw new Error('Memory directory changed or has an unexpected owner');
        await handle.chmod(0o700);
       }finally{await handle.close();}
      }
      return true;
    }catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return false;throw error;}
  }
  private async read(id:string):Promise<DevelopmentMemoryNote>{
    if(!UUID.test(id))throw new Error('Invalid memory ID');
    const directory=await fs.lstat(this.directory,{bigint:true});assertStableStorageIdentity(directory);
    if(!directory.isDirectory()||directory.isSymbolicLink())throw new Error('Invalid memory directory');
    const file=path.join(this.directory,`${id}.json`),before=await fs.lstat(file,{bigint:true});assertStableStorageIdentity(before);
    if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1n||before.size>BigInt(MAX_BYTES))throw new Error('Invalid memory file');
    const handle=await fs.open(file,fsConstants.O_RDONLY|(process.platform!=='win32'?(fsConstants.O_NOFOLLOW??0):0));
    try{
      const info=await handle.stat({bigint:true}),parent=await fs.lstat(this.directory,{bigint:true});
      if(!info.isFile()||info.nlink!==1n||!sameStableStorageIdentity(info,before)||info.size>BigInt(MAX_BYTES)||
       !parent.isDirectory()||parent.isSymbolicLink()||!sameStableStorageIdentity(parent,directory))throw new Error('Invalid memory file');
      const bytes=Buffer.alloc(Number(info.size));let offset=0;
      while(offset<bytes.length){const read=await handle.read(bytes,offset,bytes.length-offset,offset);if(!read.bytesRead)throw new Error('Memory file changed');offset+=read.bytesRead;}
      if((await handle.read(Buffer.alloc(1),0,1,bytes.length)).bytesRead)throw new Error('Memory file changed');
      const after=await handle.stat({bigint:true}),located=await fs.lstat(file,{bigint:true}),finalParent=await fs.lstat(this.directory,{bigint:true});
      if(after.nlink!==1n||after.size!==info.size||after.mtimeNs!==info.mtimeNs||after.ctimeNs!==info.ctimeNs||
       !located.isFile()||located.isSymbolicLink()||!sameStableStorageIdentity(located,info)||
       !finalParent.isDirectory()||finalParent.isSymbolicLink()||!sameStableStorageIdentity(finalParent,directory))throw new Error('Memory file changed');
      return validateNote(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)) as unknown,this.workspaceId,id);
    }finally{await handle.close();}
  }
  async list():Promise<{notes:DevelopmentMemoryNote[];unavailable:number}>{
    if(!await this.ensureDirectory(false))return{notes:[],unavailable:0};
    const notes:DevelopmentMemoryNote[]=[];let unavailable=0,count=0;
    const dir=await fs.opendir(this.directory);
    for await(const entry of dir){
      if(++count>MAX_NOTES+32)throw new Error('Memory directory exceeds its limit');
      if(!entry.name.endsWith('.json'))continue;
      const id=entry.name.slice(0,-5);
      try{notes.push(await this.read(id));}catch{unavailable++;}
      if(notes.length+unavailable>MAX_NOTES)throw new Error('Memory directory exceeds its limit');
    }
    notes.sort((a,b)=>b.createdAt-a.createdAt||(a.id<b.id?-1:1));
    return{notes,unavailable};
  }
  private async locked<T>(action:()=>Promise<T>):Promise<T>{
    await this.ensureDirectory(true);
    const lock=path.join(this.directory,'.write-lock');let acquired=false;
    for(let i=0;i<20;i++){
      try{await fs.mkdir(lock);acquired=true;break;}
      catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;await delay(50);}
    }
    if(!acquired)throw new Error('Memory write lock is busy or abandoned; see the recovery instructions');
    try{
      // Check under the writer lock so an interrupted history operation cannot
      // race a queued memory mutation or cleanup of its staged files.
      await assertHistoryImportComplete(path.dirname(this.directory));
      const directory=await fs.opendir(this.directory);let count=0;
      for await(const entry of directory){
        if(++count>MAX_NOTES+32)throw new Error('Memory directory exceeds its limit');
        const id=entry.name.endsWith('.tmp')?entry.name.slice(0,-4):'';
        if(!UUID.test(id))continue;
        const file=path.join(this.directory,entry.name),info=await fs.lstat(file);
        if(info.isFile()&&!info.isSymbolicLink())await fs.unlink(file);
      }
      return await action();
    }finally{await fs.rmdir(lock);}
  }
  async add(text:string,evidence:MemoryEvidence,resolve:(e:MemoryEvidence)=>Promise<boolean>,category?:MemoryCategory,decision?:DecisionDetails):Promise<DevelopmentMemoryNote>{
    const note:DevelopmentMemoryNote={schemaVersion:memorySchemaVersion(evidence,category,decision),id:randomUUID(),workspaceId:this.workspaceId,createdAt:Date.now(),text:text.trim(),evidence,...(category?{category}:{}),...(decision?{decision:{...decision}}:{})};
    validateNote(note,this.workspaceId,note.id);
    if(!await resolve(evidence))throw new Error('Memory evidence is unavailable or excluded');
    return this.locked(async()=>{
      const current=await this.list();if(current.notes.length+current.unavailable>=MAX_NOTES)throw new Error('Memory note limit reached');
      if(!await resolve(evidence))throw new Error('Memory evidence is unavailable or excluded');
      const temp=path.join(this.directory,`${note.id}.tmp`),file=path.join(this.directory,`${note.id}.json`);
      const handle=await fs.open(temp,'wx',0o600);
      let published=false;
      try{
       await handle.writeFile(JSON.stringify(note),'utf8');await handle.sync();await handle.close();
       if(!await resolve(evidence))throw new Error('Memory evidence is unavailable or excluded');
       await fs.link(temp,file);published=true;
       if(!await resolve(evidence))throw new Error('Memory evidence is unavailable or excluded');
      }
      catch(error){if(published)await fs.unlink(file);throw error;}
      finally{await handle.close().catch(()=>undefined);await fs.unlink(temp).catch(()=>undefined);}
      return note;
    });
  }
  async remove(id:string,verify?:(note:DevelopmentMemoryNote)=>void|Promise<void>):Promise<void>{
    if(!UUID.test(id))throw new Error('Invalid memory ID');
    await this.locked(async()=>{const note=await this.read(id);await verify?.(note);await fs.unlink(path.join(this.directory,`${id}.json`));});
  }
  /** Hold the memory lock before acquiring a causal writer lock, matching maintenance lock order. */
  async withUnreferencedCausalReport<T>(reportId:string,action:()=>Promise<T>):Promise<T>{
    if(!UUID.test(reportId))throw new Error('Invalid causal result ID');
    return this.locked(async()=>{
      const {notes,unavailable}=await this.list();
      if(unavailable)throw new Error('Unreadable memory notes prevent safe causal report deletion');
      if(notes.some(note=>note.evidence.kind==='causal'&&note.evidence.reportId===reportId))
        throw new Error('Causal report is referenced by a development memory note; remove the linked note first');
      return action();
    });
  }
}

/** Validate a user-authored draft using the same schema as persisted notes. */
export function validateMemoryDraft(workspaceId:string,value:unknown):{
 text:string;evidence:MemoryEvidence;category?:MemoryCategory;decision?:DecisionDetails
}{
 if(!value||typeof value!=='object'||Array.isArray(value)||
  Object.keys(value).some(key=>!['text','evidence','category','decision'].includes(key)))throw new Error('Invalid memory draft');
 const draft=value as {text:string;evidence:MemoryEvidence;category?:MemoryCategory;decision?:DecisionDetails};
 if(typeof draft.text!=='string'||draft.text.length>1000||
  Object.hasOwn(draft,'category')&&!MEMORY_CATEGORIES.includes(draft.category!)||
  Object.hasOwn(draft,'decision')&&(!draft.decision||typeof draft.decision!=='object'||Array.isArray(draft.decision)))
  throw new Error('Invalid memory draft');
 const id='00000000-0000-0000-0000-000000000000';
 validateNote({schemaVersion:memorySchemaVersion(draft.evidence,draft.category,draft.decision),id,workspaceId,createdAt:0,text:draft.text.trim(),
  evidence:draft.evidence,...(draft.category?{category:draft.category}:{}),...(draft.decision?{decision:draft.decision}:{})},workspaceId,id);
 return {text:draft.text.trim(),evidence:draft.evidence,...(draft.category?{category:draft.category}:{}),
  ...(draft.decision?{decision:draft.decision}:{})};
}

function memorySchemaVersion(evidence:MemoryEvidence,category?:MemoryCategory,decision?:DecisionDetails):1|2|3|4|5|6|7{
 return evidence?.kind==='terminal'||evidence?.kind==='debug'?7:evidence?.kind==='causal'?6:evidence?.kind==='task'?5:evidence?.kind==='event'&&(evidence.file!==undefined||evidence.checkpointId!==undefined)?4:decision?3:category?2:1;
}

/** Literal, case-insensitive search over user-authored notes. Evidence must still be resolved by the caller. */
export function searchMemoryNotes(notes:readonly DevelopmentMemoryNote[],query='',category?:MemoryCategory):DevelopmentMemoryNote[]{
 const term=query.trim().toLowerCase();
 return notes.filter(note=>(!category||(note.category??'note')===category)&&(!term||[note.text,note.decision?.rationale??'',note.decision?.alternatives??'',note.decision?.consequences??''].some(text=>text.toLowerCase().includes(term))));
}

/** Export only notes whose evidence is currently visible. The caller obtains user consent. */
export async function exportMemoryNotes(notes:readonly DevelopmentMemoryNote[],resolve:(e:MemoryEvidence)=>Promise<boolean>,
 cancelled:()=>boolean=()=>false):Promise<{schemaVersion:1;kind:'parallax-development-memory';exportedAt:number;notes:DevelopmentMemoryNote[];omitted:number}>{
 if(notes.length>MAX_NOTES)throw new Error('Memory export exceeds its limit');
 const included:DevelopmentMemoryNote[]=[];let omitted=0;
 for(const note of notes){
  if(cancelled())throw new Error('Memory export cancelled');
  if(await resolve(note.evidence))included.push(note);else omitted++;
 }
 if(cancelled())throw new Error('Memory export cancelled');
 return {schemaVersion:1,kind:'parallax-development-memory',exportedAt:Date.now(),notes:included,omitted};
}
