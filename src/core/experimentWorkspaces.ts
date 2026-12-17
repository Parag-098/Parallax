import { createHash, randomUUID } from 'crypto';
import { constants } from 'fs';
import * as fs from 'fs/promises';
import * as path from 'path';
import { materializeVerificationEndpoint } from './causalRewind';
import { readCausalManifest, readVerifiedCausalBytes } from './causalExperiment';
import { assertSafeRestorePath, restorePathKey } from './pathSafety';
import { HistoryStore } from './store';
import { canonicalManifestFingerprint, VerificationStore } from './verification';
import { readWorkspaceSelectiveCurrent } from './workspaceSelectiveRecovery';
import { hashContent } from './content';

export const EXPERIMENT_WORKSPACE_MARKER='.parallax-experiment-workspace.json';
const DIRECTORY='experiment-workspaces-v1', RECORD='record.json';
const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const HASH=/^[a-f0-9]{64}$/;
const MAX_WORKSPACES=8, MAX_FILES=10000, MAX_DIRS=10000, MAX_BYTES=128*1024*1024;
const MAX_RECORD_BYTES=8*1024*1024;
export interface ExperimentWorkspaceBudget {maxCopies:number;maxFiles:number;maxBytes:number;}
export function parseExperimentWorkspaceBudget(value:unknown):ExperimentWorkspaceBudget{
 if(value===undefined)return {maxCopies:MAX_WORKSPACES,maxFiles:5000,maxBytes:64*1024*1024};
 if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid experiment resource budget');
 const v=value as Record<string,unknown>;
 if(Object.keys(v).some(key=>!['maxCopies','maxFiles','maxBytes'].includes(key)))throw new Error('Invalid experiment resource budget');
 const limit=(key:string,fallback:number,max:number):number=>{
  const n=v[key]??fallback;if(!Number.isSafeInteger(n)||Number(n)<1||Number(n)>max)throw new Error('Invalid experiment resource budget');
  return Number(n);
 };
 return {maxCopies:limit('maxCopies',MAX_WORKSPACES,MAX_WORKSPACES),maxFiles:limit('maxFiles',5000,5000),
  maxBytes:limit('maxBytes',64*1024*1024,64*1024*1024)};
}
type Manifest=Record<string,string>;
export interface ManagedExperimentWorkspace {
  id:string; root:string; workspaceId:string; runId:string; phase:'before'|'after';
  fingerprint:string; createdAt:number; status:'ready'|'staging'|'deleting'|'archived'; name?:string;
}
export interface ExperimentWorkspaceMarker {
  schemaVersion:1; kind:'experiment-workspace'; id:string; token:string;
}
interface WorkspaceRecord extends ExperimentWorkspaceMarker {
  workspaceId:string; runId:string; phase:'before'|'after'; fingerprint:string;
  createdAt:number; status:'ready'|'staging'; files:Manifest; name?:string; archivedAt?:number;
}
export function validExperimentName(name:unknown):name is string{
  return typeof name==='string'&&/^[A-Za-z0-9][A-Za-z0-9 _.-]{0,63}$/.test(name)&&name.trim()===name;
}
export interface ExperimentWorkspaceCleanupPreview {
  id:string; files:number; bytes:number; added:number; modified:number; removed:number;
  confirmation:string;
}
export interface ExperimentWorkspaceComparison {
  workspace:ManagedExperimentWorkspace;
  counts:{added:number;modified:number;removed:number};
  changes:{path:string;kind:'added'|'modified'|'removed';baseHash?:string;experimentHash?:string}[];
  truncated:boolean;
}
export interface ExperimentPairComparison {
  counts:ExperimentWorkspaceComparison['counts'];
  changes:ExperimentWorkspaceComparison['changes'];
  truncated:boolean;
}
const digest=(value:unknown):string=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const samePath=(a:string,b:string):boolean=>path.relative(a,b)==='';
const markerFor=(record:WorkspaceRecord):ExperimentWorkspaceMarker=>({
  schemaVersion:1,kind:'experiment-workspace',id:record.id,token:record.token,
});
function parseMarker(value:unknown):ExperimentWorkspaceMarker|undefined {
  if(!value||typeof value!=='object'||Array.isArray(value))return;
  const m=value as Record<string,unknown>;
  if(Object.keys(m).sort().join(',')!=='id,kind,schemaVersion,token'||m.schemaVersion!==1||
    m.kind!=='experiment-workspace'||typeof m.id!=='string'||!ID.test(m.id)||
    typeof m.token!=='string'||!ID.test(m.token))return;
  return m as unknown as ExperimentWorkspaceMarker;
}
async function readJson(file:string,maximum:number):Promise<unknown>{
  const prior=await fs.lstat(file);
  if(!prior.isFile()||prior.isSymbolicLink()||prior.nlink!==1||prior.size>maximum)throw new Error('Invalid managed workspace metadata');
  const handle=await fs.open(file,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
  try{
    const stat=await handle.stat();
    if(!stat.isFile()||stat.nlink!==1||stat.dev!==prior.dev||stat.ino!==prior.ino||stat.size>maximum)
      throw new Error('Managed workspace metadata changed');
    const data=Buffer.alloc(stat.size);let offset=0;
    while(offset<data.length){const read=await handle.read(data,offset,data.length-offset,offset);if(!read.bytesRead)throw new Error('Managed workspace metadata changed');offset+=read.bytesRead;}
    if((await handle.read(Buffer.alloc(1),0,1,offset)).bytesRead)throw new Error('Managed workspace metadata changed');
    return JSON.parse(data.toString('utf8')) as unknown;
  }finally{await handle.close();}
}
async function realDirectory(directory:string):Promise<void>{
  const stat=await fs.lstat(directory);
  if(!stat.isDirectory()||stat.isSymbolicLink()||!samePath(await fs.realpath(directory),directory))
    throw new Error('Managed workspace path contains an alias');
}
function parseRecord(value:unknown,id:string):WorkspaceRecord{
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid managed workspace record');
  const r=value as WorkspaceRecord;
  const marker=parseMarker({schemaVersion:r.schemaVersion,kind:r.kind,id:r.id,token:r.token});
  if(!marker||r.id!==id||typeof r.workspaceId!=='string'||!HASH.test(r.workspaceId)||
    typeof r.runId!=='string'||!/^[-\w]{1,128}$/.test(r.runId)||
    !['before','after'].includes(r.phase)||typeof r.fingerprint!=='string'||!HASH.test(r.fingerprint)||!Number.isSafeInteger(r.createdAt)||
    r.createdAt<0||!['ready','staging'].includes(r.status)||!r.files||typeof r.files!=='object'||Array.isArray(r.files))
    throw new Error('Invalid managed workspace record');
  if(r.name!==undefined&&!validExperimentName(r.name))throw new Error('Invalid experiment name');
  if(r.archivedAt!==undefined&&(!Number.isSafeInteger(r.archivedAt)||r.archivedAt<0))throw new Error('Invalid archive metadata');
  const entries=Object.entries(r.files);
  if(entries.length>5000)throw new Error('Invalid managed workspace manifest');
  const keys=new Set<string>();
  for(const [name,hash] of entries){
    assertSafeRestorePath(name);
    const key=restorePathKey(name);
    if(key===restorePathKey(EXPERIMENT_WORKSPACE_MARKER)||keys.has(key)||typeof hash!=='string'||!HASH.test(hash))
      throw new Error('Invalid managed workspace manifest');
    keys.add(key);
  }
  if(canonicalManifestFingerprint(r.files)!==r.fingerprint)throw new Error('Invalid managed workspace manifest fingerprint');
  return r;
}

/** Local copies for manual development. This directory is never an execution sandbox. */
export class ExperimentWorkspaceManager {
  readonly directory:string;
  constructor(storageRoot:string){
    if(!path.isAbsolute(storageRoot)||path.resolve(storageRoot)!==storageRoot)throw new Error('Invalid experiment storage root');
    this.directory=path.join(storageRoot,DIRECTORY);
  }
  private async ensure():Promise<void>{
    const ensureDirectory=async(directory:string):Promise<void>=>{
      try{await realDirectory(directory);return;}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
      const parent=path.dirname(directory);if(parent===directory)throw new Error('Invalid experiment storage root');
      await ensureDirectory(parent);
      try{await fs.mkdir(directory,{mode:0o700});}catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;}
      await realDirectory(directory);
    };
    await ensureDirectory(this.directory);
  }
  private async locked<T>(action:()=>Promise<T>):Promise<T>{
    await this.ensure();
    const lock=path.join(this.directory,'.lock'),token=randomUUID();
    let handle:Awaited<ReturnType<typeof fs.open>>;
    try{handle=await fs.open(lock,'wx',0o600);}catch(error){
      if((error as NodeJS.ErrnoException).code==='EEXIST')throw new Error('Experiment workspace storage is busy. A stale .lock requires manual inspection.');
      throw error;
    }
    try{await handle.writeFile(token);return await action();}
    finally{
      await handle.close();
      try{if(await fs.readFile(lock,'utf8')===token)await fs.unlink(lock);}catch{/* Preserve an unverified lock. */}
    }
  }
  private async location(id:string,existingOnly=false):Promise<{container:string;root:string;record:WorkspaceRecord;deleting:boolean}>{
    if(!ID.test(id))throw new Error('Invalid experiment workspace ID');
    if(existingOnly)await realDirectory(this.directory);else await this.ensure();
    const normal=path.join(this.directory,id),quarantine=path.join(this.directory,'.deleting-'+id);
    const exists=async(p:string):Promise<boolean>=>{try{await fs.lstat(p);return true;}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return false;throw error;}};
    const [a,b]=await Promise.all([exists(normal),exists(quarantine)]);
    if(a===b)throw new Error(a?'Ambiguous experiment workspace':'Experiment workspace does not exist');
    const container=a?normal:quarantine,root=path.join(container,'workspace');
    await realDirectory(container);await realDirectory(root);
    const record=parseRecord(await readJson(path.join(container,RECORD),MAX_RECORD_BYTES),id);
    const marker=parseMarker(await readJson(path.join(root,EXPERIMENT_WORKSPACE_MARKER),1024));
    if(!marker||JSON.stringify(marker)!==JSON.stringify(markerFor(record)))throw new Error('Experiment workspace ownership marker does not match');
    return {container,root,record,deleting:b};
  }
  private publicRecord(item:Awaited<ReturnType<ExperimentWorkspaceManager['location']>>):ManagedExperimentWorkspace{
    const r=item.record;
    return {id:r.id,root:item.root,workspaceId:r.workspaceId,runId:r.runId,phase:r.phase,
      fingerprint:r.fingerprint,createdAt:r.createdAt,status:item.deleting?'deleting':r.archivedAt!==undefined?'archived':r.status,...(r.name?{name:r.name}:{})};
  }
  async list():Promise<ManagedExperimentWorkspace[]>{
    await this.ensure();
    const result:ManagedExperimentWorkspace[]=[];
    for(const entry of await fs.readdir(this.directory,{withFileTypes:true})){
      if(!entry.isDirectory())continue;
      const id=entry.name.startsWith('.deleting-')?entry.name.slice('.deleting-'.length):entry.name;
      if(!ID.test(id))continue;
      try{result.push(this.publicRecord(await this.location(id)));}catch{/* Unverified entries never become deletion targets. */}
    }
    return result.sort((a,b)=>b.createdAt-a.createdAt);
  }

  /** Inspect existing metadata without creating or repairing any storage. */
  async listExisting(isCancelled:()=>boolean=()=>false):Promise<{items:ManagedExperimentWorkspace[];unavailable:number}>{
    try{await realDirectory(this.directory);}
    catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return {items:[],unavailable:0};throw error;}
    const result:ManagedExperimentWorkspace[]=[],ids=new Set<string>();let entries=0,unavailable=0;
    const directory=await fs.opendir(this.directory);
    for await(const entry of directory){
      if(isCancelled())throw new Error('Experiment inspection cancelled');
      if(++entries>256)throw new Error('Experiment directory exceeds its inspection limit');
      const id=entry.name.startsWith('.deleting-')?entry.name.slice('.deleting-'.length):entry.name;
      if(!ID.test(id)||ids.has(id))continue;
      ids.add(id);if(ids.size>MAX_WORKSPACES*2)throw new Error('Experiment catalog exceeds its inspection limit');
      if(!entry.isDirectory()||entry.isSymbolicLink()){unavailable++;continue;}
      try{result.push(this.publicRecord(await this.location(id,true)));}catch{unavailable++;}
    }
    return {items:result.sort((a,b)=>b.createdAt-a.createdAt||(a.id<b.id?-1:a.id>b.id?1:0)),unavailable};
  }
  async open(id:string):Promise<ManagedExperimentWorkspace>{
    const item=await this.location(id);
    if(item.deleting||item.record.status!=='ready'||item.record.archivedAt!==undefined)throw new Error('Experiment workspace is not ready to open');
    return this.publicRecord(item);
  }

  private async archiveIdentity(item:Awaited<ReturnType<ExperimentWorkspaceManager['location']>>):Promise<string>{
    const stat=await fs.lstat(item.container);
    if(!stat.isDirectory()||stat.isSymbolicLink())throw new Error('Invalid experiment container');
    return digest([item.record.token,stat.dev,stat.ino]);
  }

  async inspect(id:string):Promise<{workspace:ManagedExperimentWorkspace;ownershipKey:string}>{
    const item=await this.location(id,true);
    return {workspace:this.publicRecord(item),ownershipKey:await this.archiveIdentity(item)};
  }

  /** Archive or restore the catalog entry without changing any workspace files. */
  async setArchived(id:string,archived:boolean,validate?:(current:ManagedExperimentWorkspace,ownershipKey:string)=>void):Promise<ManagedExperimentWorkspace>{
    return this.locked(async()=>{
      const item=await this.location(id);
      if(item.deleting||item.record.status!=='ready')throw new Error('Experiment workspace is not ready');
      if(validate)validate(this.publicRecord(item),await this.archiveIdentity(item));
      const record={...item.record};
      if(archived)record.archivedAt=Date.now();else delete record.archivedAt;
      const next=path.join(item.container,`record-${randomUUID()}.tmp`);
      const handle=await fs.open(next,'wx',0o600);
      try{await handle.writeFile(JSON.stringify(record));await handle.close();await fs.rename(next,path.join(item.container,RECORD));}
      catch(error){await handle.close().catch(()=>undefined);await fs.unlink(next).catch(()=>undefined);throw error;}
      return this.publicRecord(await this.location(id));
    });
  }
  async create(history:HistoryStore,verification:VerificationStore,runId:string,phase:'before'|'after',
    options:{excludePatterns:string[];name?:string;budget?:ExperimentWorkspaceBudget}):Promise<ManagedExperimentWorkspace>{
    if(!/^[-\w]{1,128}$/.test(runId)||!['before','after'].includes(phase))throw new Error('Invalid experiment workspace source');
    if(options.name!==undefined&&!validExperimentName(options.name))throw new Error('Invalid experiment name');
    const budget=parseExperimentWorkspaceBudget(options.budget);
    return this.locked(async()=>{
      const existing=(await fs.readdir(this.directory)).filter(name=>ID.test(name)||name.startsWith('.deleting-'));
      if(existing.length>=budget.maxCopies)throw new Error('Experiment workspace limit reached');
      const endpoint=await materializeVerificationEndpoint(history,verification,runId,phase,
       {excludePatterns:options.excludePatterns,maxFiles:budget.maxFiles,maxTotalBytes:budget.maxBytes});
      let container:string|undefined;
      try{
        const files=await readCausalManifest(endpoint.root,endpoint.fingerprint);
        if(Object.keys(files).some(name=>restorePathKey(name.split('/')[0]!)===restorePathKey(EXPERIMENT_WORKSPACE_MARKER)))
          throw new Error('Endpoint conflicts with experiment workspace marker');
        const id=randomUUID(),token=randomUUID();
        const record:WorkspaceRecord={schemaVersion:1,kind:'experiment-workspace',id,token,
          workspaceId:history.workspaceId,runId,phase,fingerprint:endpoint.fingerprint,
          createdAt:Date.now(),status:'staging',files};
        if(options.name)record.name=options.name;
        if(Buffer.byteLength(JSON.stringify(record))>MAX_RECORD_BYTES)throw new Error('Experiment workspace metadata exceeds its limit');
        container=path.join(this.directory,id);await fs.mkdir(container,{mode:0o700});
        const root=path.join(container,'workspace');await fs.mkdir(root,{mode:0o700});
        await fs.writeFile(path.join(container,RECORD),JSON.stringify(record),{flag:'wx',mode:0o600});
        await fs.writeFile(path.join(root,EXPERIMENT_WORKSPACE_MARKER),JSON.stringify(markerFor(record)),{flag:'wx',mode:0o600});
        for(const [name,hash] of Object.entries(files)){
          const bytes=await readVerifiedCausalBytes(endpoint.root,name,hash);
          const target=path.join(root,...name.split('/'));
          await fs.mkdir(path.dirname(target),{recursive:true,mode:0o700});
          await fs.writeFile(target,bytes,{flag:'wx',mode:0o600});
        }
        // Verify the staged files before making the workspace available.
        const scan=await this.scan(root);
        if(digest(Object.entries(scan.files).sort())!==digest(Object.entries(files).sort()))throw new Error('Experiment workspace copy differs from its endpoint');
        record.status='ready';
        const next=path.join(container,'record.next');
        await fs.writeFile(next,JSON.stringify(record),{flag:'wx',mode:0o600});
        await fs.rename(next,path.join(container,RECORD));
        return this.publicRecord(await this.location(id));
      }catch(error){
        if(container){try{await realDirectory(container);await fs.rm(container,{recursive:true,force:true});}
          catch{throw new Error('Experiment workspace creation failed; inspect the managed storage directory for a partial copy');}}
        throw error;
      }finally{await endpoint.dispose();}
    });
  }
  private async scan(root:string,isVisible:(name:string)=>boolean=()=>true,isCancelled:()=>boolean=()=>false):Promise<{files:Manifest;bytes:number;tree:string}>{
    const check=()=>{if(isCancelled())throw new Error('Experiment comparison cancelled');};
    check();
    await realDirectory(root);
    const files:Manifest=Object.create(null) as Manifest,entries:[string,string][]=[];
    const keys=new Set<string>();let bytes=0,count=0,dirs=0;
    const walk=async(relative:string):Promise<void>=>{
      check();
      if(++dirs>MAX_DIRS)throw new Error('Experiment workspace directory limit exceeded');
      const dir=path.join(root,...relative.split('/').filter(Boolean));await realDirectory(dir);
      const children=await fs.opendir(dir);
      for await(const entry of children){
        check();
        const name=relative?relative+'/'+entry.name:entry.name;assertSafeRestorePath(name);
        if(name===EXPERIMENT_WORKSPACE_MARKER)continue;
        if(!isVisible(name))continue;
        const key=restorePathKey(name);if(keys.has(key))throw new Error('Experiment workspace contains path aliases');keys.add(key);
        const target=path.join(root,...name.split('/')),prior=await fs.lstat(target);
        if(prior.isSymbolicLink())throw new Error('Experiment workspace contains a symbolic link');
        if(prior.isDirectory()){entries.push([name,'directory:'+prior.mode]);await walk(name);continue;}
        if(!prior.isFile()||prior.nlink!==1||++count>MAX_FILES||prior.size>MAX_BYTES-bytes)
          throw new Error('Experiment workspace contains an unsupported or oversized file');
        const handle=await fs.open(target,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
        try{
          const stat=await handle.stat();
          if(!stat.isFile()||stat.nlink!==1||stat.dev!==prior.dev||stat.ino!==prior.ino||stat.size!==prior.size)
            throw new Error('Experiment workspace changed during inspection');
          const hash=createHash('sha256'),buffer=Buffer.alloc(65536);let offset=0;
          while(offset<stat.size){check();const read=await handle.read(buffer,0,Math.min(buffer.length,stat.size-offset),offset);
            if(!read.bytesRead)throw new Error('Experiment workspace changed during inspection');hash.update(buffer.subarray(0,read.bytesRead));offset+=read.bytesRead;}
          if((await handle.read(buffer,0,1,offset)).bytesRead)throw new Error('Experiment workspace changed during inspection');
          const fingerprint=hash.digest('hex');files[name]=fingerprint;bytes+=offset;
          entries.push([name,'file:'+fingerprint+':'+stat.mode]);
        }finally{await handle.close();}
      }
    };
    await walk('');
    return {files,bytes,tree:digest(entries.sort(([a],[b])=>a<b?-1:a>b?1:0))};
  }

  /** Compare visible experiment files with the verified creation endpoint. */
  async compare(id:string,isVisible:(name:string)=>boolean):Promise<ExperimentWorkspaceComparison>{
    const item=await this.location(id);
    if(item.deleting||item.record.status!=='ready'||item.record.archivedAt!==undefined)throw new Error('Experiment workspace is not ready');
    const scan=await this.scan(item.root,isVisible),original=item.record.files;
    const counts={added:0,modified:0,removed:0},changes:ExperimentWorkspaceComparison['changes']=[];
    const names=[...new Set([...Object.keys(original),...Object.keys(scan.files)])].filter(isVisible).sort();
    for(const name of names){
      const baseHash=Object.hasOwn(original,name)?original[name]:undefined;
      const experimentHash=Object.hasOwn(scan.files,name)?scan.files[name]:undefined;
      if(baseHash===experimentHash)continue;
      const kind=baseHash===undefined?'added':experimentHash===undefined?'removed':'modified';
      counts[kind]++;
      if(changes.length<200)changes.push({path:name,kind,...(baseHash?{baseHash}:{}),...(experimentHash?{experimentHash}:{})});
    }
    return {workspace:this.publicRecord(item),counts,changes,truncated:counts.added+counts.modified+counts.removed>changes.length};
  }

  /** Compare two active copies created from the same verified endpoint. */
  async compareBetween(firstId:string,secondId:string,isVisible:(name:string)=>boolean,isCancelled:()=>boolean=()=>false):Promise<ExperimentPairComparison>{
    if(firstId===secondId)throw new Error('Select two different experiments');
    const [first,second]=await Promise.all([this.open(firstId),this.open(secondId)]);
    if(first.workspaceId!==second.workspaceId||first.fingerprint!==second.fingerprint)
      throw new Error('Experiments must share the same source endpoint');
    const before=await this.scan(first.root,isVisible,isCancelled),after=await this.scan(second.root,isVisible,isCancelled);
    const counts={added:0,modified:0,removed:0},changes:ExperimentPairComparison['changes']=[];
    for(const name of [...new Set([...Object.keys(before.files),...Object.keys(after.files)])].sort()){
      const baseHash=Object.hasOwn(before.files,name)?before.files[name]:undefined;
      const experimentHash=Object.hasOwn(after.files,name)?after.files[name]:undefined;
      if(baseHash===experimentHash)continue;
      const kind=baseHash===undefined?'added':experimentHash===undefined?'removed':'modified';
      counts[kind]++;
      if(changes.length<200)changes.push({path:name,kind,...(baseHash?{baseHash}:{}),...(experimentHash?{experimentHash}:{})});
    }
    return {counts,changes,truncated:counts.added+counts.modified+counts.removed>changes.length};
  }

  /** Read a selected experiment file only if it still matches the reviewed hash. */
  async readComparedFile(id:string,name:string,expected:string|undefined):Promise<string|undefined>{
    assertSafeRestorePath(name);
    if(restorePathKey(name.split('/')[0]!)===restorePathKey(EXPERIMENT_WORKSPACE_MARKER))throw new Error('Invalid experiment file');
    const item=await this.open(id);
    if(expected===undefined){
      let current=item.root;
      const parts=name.split('/');
      for(let index=0;index<parts.length;index++){
        current=path.join(current,parts[index]!);
        let stat;
        try{stat=await fs.lstat(current);}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw error;}
        if(stat.isSymbolicLink())throw new Error('Experiment workspace contains a symbolic link');
        if(stat.isDirectory()){if(index===parts.length-1)return undefined;continue;}
        if(stat.isFile()&&index<parts.length-1)return undefined;
        if(!stat.isFile())throw new Error('Experiment workspace contains an unsupported file');
      }
    }
    const content=await readWorkspaceSelectiveCurrent(item.root,name);
    if((content===undefined?undefined:hashContent(content))!==expected)throw new Error('Experiment file changed; compare again');
    return content;
  }
  async previewCleanup(id:string):Promise<ExperimentWorkspaceCleanupPreview>{
    const item=await this.location(id),scan=await this.scan(item.root),original=item.record.files;
    let added=0,modified=0,removed=0;
    for(const [name,hash] of Object.entries(scan.files)){
      if(!Object.hasOwn(original,name))added++;
      else if(original[name]!==hash)modified++;
    }
    for(const name of Object.keys(original))if(!Object.hasOwn(scan.files,name))removed++;
    return {id,files:Object.keys(scan.files).length,bytes:scan.bytes,added,modified,removed,
      confirmation:digest([1,id,item.record.token,item.record.fingerprint,item.deleting,scan.tree])};
  }
  /** Delete only an owned workspace whose current contents match the confirmed preview. */
  async cleanup(id:string,confirmation:string):Promise<void>{
    await this.locked(async()=>{
      const item=await this.location(id),preview=await this.previewCleanup(id);
      if(preview.confirmation!==confirmation)throw new Error('Experiment workspace changed; review cleanup again');
      const quarantine=path.join(this.directory,'.deleting-'+id);
      if(!item.deleting){
        await fs.rename(item.container,quarantine);
        try{
          const moved=await this.location(id),scan=await this.scan(moved.root);
          const expected=digest([1,id,moved.record.token,moved.record.fingerprint,false,scan.tree]);
          if(expected!==confirmation)throw new Error('Experiment workspace changed; review cleanup again');
        }catch(error){
          await fs.rename(quarantine,item.container).catch(()=>undefined);throw error;
        }
      }
      await realDirectory(quarantine);
      const root=path.join(quarantine,'workspace');await realDirectory(root);
      // Preserve ownership metadata until the user files have been removed so
      // an interrupted deletion can be inspected and explicitly resumed.
      for(const entry of await fs.readdir(root)){
        if(entry!==EXPERIMENT_WORKSPACE_MARKER)await fs.rm(path.join(root,entry),{recursive:true,force:false});
      }
      await fs.unlink(path.join(root,EXPERIMENT_WORKSPACE_MARKER));
      await fs.rmdir(root);
      await fs.unlink(path.join(quarantine,RECORD));
      await fs.rmdir(quarantine);
    });
  }
}

/** Suppress recording for any folder within a managed workspace, even if its marker was edited. */
export function isManagedExperimentWorkspaceRoot(root:string,storageRoot:string):boolean{
  if(!path.isAbsolute(root)||!path.isAbsolute(storageRoot))return false;
  const base=path.join(storageRoot,DIRECTORY),relative=path.relative(base,root);
  if(!relative||relative.startsWith('..'+path.sep)||relative==='..'||path.isAbsolute(relative))return false;
  const [container,workspace]=relative.split(path.sep);
  const id=container?.startsWith('.deleting-')?container.slice('.deleting-'.length):container;
  return !!id&&ID.test(id)&&workspace==='workspace';
}

/** Recognize only a workspace inside this manager's storage with a matching ownership record. */
export async function readManagedExperimentWorkspaceMarker(root:string,storageRoot:string):Promise<ExperimentWorkspaceMarker|undefined>{
  try{
    const manager=new ExperimentWorkspaceManager(storageRoot),container=path.dirname(root),id=path.basename(container);
    if(path.basename(root)!=='workspace'||!samePath(path.dirname(container),manager.directory))return;
    const item=await manager.open(id);
    if(!samePath(item.root,root))return;
    return parseMarker(await readJson(path.join(root,EXPERIMENT_WORKSPACE_MARKER),1024));
  }catch{return;}
}
