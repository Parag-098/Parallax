import * as fs from 'fs/promises';
import { constants as fsConstants } from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { hashContent } from './content';
import { DependencyEdge } from './changeImpactTypes';

export interface DependencyGraphSnapshot {
 edges:DependencyEdge[];
 incomplete:boolean;
 unresolvedImports:number;
}
const HASH=/^[a-f0-9]{64}$/;
const MAX_BYTES=4*1024*1024,MAX_ENTRIES=16;

/** Disposable local index. Recorded history remains the authority for every key. */
export class DependencyGraphIndex{
 private readonly directory:string;
 constructor(root:string){
  if(!path.isAbsolute(root))throw new Error('Invalid dependency index root');
  this.directory=path.join(root,'dependency-graphs-v1');
 }
 private async directoryExists(create:boolean):Promise<boolean>{
  if(create)await fs.mkdir(this.directory).catch(error=>{if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;});
  try{
   const info=await fs.lstat(this.directory);
   if(!info.isDirectory()||info.isSymbolicLink())throw new Error('Invalid dependency index directory');
   return true;
  }catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return false;throw error;}
 }
 async read(key:string,allowed:ReadonlySet<string>):Promise<DependencyGraphSnapshot|undefined>{
  if(!HASH.test(key)||!await this.directoryExists(false))return undefined;
  const file=path.join(this.directory,key+'.json');
  try{
   const info=await fs.lstat(file);
   if(!info.isFile()||info.isSymbolicLink()||info.size>MAX_BYTES)return undefined;
   const handle=await fs.open(file,fsConstants.O_RDONLY|(process.platform==='win32'?0:(fsConstants.O_NOFOLLOW??0)));
   try{
    const stat=await handle.stat();if(!stat.isFile()||stat.size>MAX_BYTES)return undefined;
    const bytes=Buffer.alloc(stat.size);let offset=0;
    while(offset<bytes.length){const part=await handle.read(bytes,offset,bytes.length-offset,offset);if(!part.bytesRead)return undefined;offset+=part.bytesRead;}
    if((await handle.read(Buffer.alloc(1),0,1,offset)).bytesRead)return undefined;
    const record=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)) as {version?:unknown;key?:unknown;graph?:DependencyGraphSnapshot;checksum?:unknown};
    const graph=record.graph;
    if(record.version!==1||record.key!==key||!graph||typeof graph.incomplete!=='boolean'||
     !Number.isSafeInteger(graph.unresolvedImports)||graph.unresolvedImports<0||!Array.isArray(graph.edges)||graph.edges.length>10000||
     graph.edges.some(edge=>!edge||typeof edge.importer!=='string'||typeof edge.dependency!=='string'||
      !allowed.has(edge.importer)||!allowed.has(edge.dependency))||
     record.checksum!==hashContent(JSON.stringify([key,graph])))return undefined;
    return graph;
   }finally{await handle.close();}
  }catch{return undefined;}
 }
 async write(key:string,graph:DependencyGraphSnapshot):Promise<void>{
  if(!HASH.test(key)||graph.edges.length>10000||!await this.directoryExists(true))return;
  const bytes=Buffer.from(JSON.stringify({version:1,key,graph,checksum:hashContent(JSON.stringify([key,graph]))}));
  if(bytes.length>MAX_BYTES)return;
  const temp=path.join(this.directory,randomUUID()+'.tmp'),file=path.join(this.directory,key+'.json');
  try{
   await fs.writeFile(temp,bytes,{flag:'wx',mode:0o600});
   await fs.rename(temp,file);
  }finally{await fs.unlink(temp).catch(()=>undefined);}
  // Only index files with the expected name and type are eligible for eviction.
  const entries=[];
  const directory=await fs.opendir(this.directory);let scanned=0;
  for await(const item of directory){
   if(++scanned>128)break;
   const name=item.name;
   if(!/^[a-f0-9]{64}\.json$/.test(name))continue;
   const candidate=path.join(this.directory,name),info=await fs.lstat(candidate).catch(()=>undefined);
   if(info?.isFile()&&!info.isSymbolicLink())entries.push({candidate,mtime:info.mtimeMs});
  }
  entries.sort((a,b)=>b.mtime-a.mtime);
  for(const entry of entries.slice(MAX_ENTRIES))await fs.unlink(entry.candidate).catch(()=>undefined);
 }
}
