import * as fs from 'fs/promises';
import * as path from 'path';

const HASH=/^[a-f0-9]{64}$/;
const DEFAULTS={maxEntries:100000,maxMetadataBytes:64*1024*1024,maxFileBytes:32*1024*1024,maxCandidates:100};
export interface ContentAuditLimits {maxEntries:number;maxMetadataBytes:number;maxFileBytes:number;maxCandidates:number;}
export interface ContentStorageAudit {
 complete:boolean;contentFiles:number;contentBytes:number;metadataBytes:number;
 candidateCount:number;candidateBytes:number;candidates:string[];candidatesTruncated:boolean;
 deletionSupported:false;
}

/** Read-only, conservative inventory. Candidates are advisory and cannot authorize deletion. */
export async function auditContentStorage(root:string,isCancelled:()=>boolean=()=>false,
 limits:ContentAuditLimits=DEFAULTS):Promise<ContentStorageAudit>{
 if(!path.isAbsolute(root)||Object.entries(DEFAULTS).some(([key,max])=>{
  const value=limits[key as keyof ContentAuditLimits];return !Number.isSafeInteger(value)||value<1||value>max;
 }))throw new Error('Invalid storage audit limits');
 const result:ContentStorageAudit={complete:true,contentFiles:0,contentBytes:0,metadataBytes:0,
  candidateCount:0,candidateBytes:0,candidates:[],candidatesTruncated:false,deletionSupported:false};
 const check=()=>{if(isCancelled())throw new Error('Storage audit cancelled');};
 const rootInfo=await fs.lstat(root);
 if(!rootInfo.isDirectory()||rootInfo.isSymbolicLink())throw new Error('Invalid storage root');
 const canonical=await fs.realpath(root), blobs=new Map<string,number>(), referenced=new Set<string>();
 let entries=0;
 const content=path.join(root,'content');
 const initialContent=await fs.lstat(content).catch(error=>{if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw error;});
 const names=async(directory:string):Promise<string|undefined>=>{
  const entries:string[]=[];
  try{const stat=await fs.lstat(directory);if(!stat.isDirectory()||stat.isSymbolicLink()){result.complete=false;return undefined;}
   const dir=await fs.opendir(directory);for await(const entry of dir){check();
   if(entries.length>=limits.maxEntries){result.complete=false;return undefined;}entries.push(entry.name);
  }}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw error;}
  return JSON.stringify(entries.sort());
 };
 const rootNames=await names(root),contentNames=await names(content);
 const contentBefore=initialContent;
 try{
  const info=await fs.lstat(content);
  if(!info.isDirectory()||info.isSymbolicLink())throw new Error('Invalid content directory');
  const dir=await fs.opendir(content);
  for await(const entry of dir){
   check();if(++entries>limits.maxEntries){result.complete=false;break;}
   if(!entry.isFile()||!HASH.test(entry.name)){result.complete=false;continue;}
   const stat=await fs.lstat(path.join(content,entry.name));
   if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1){result.complete=false;continue;}
   blobs.set(entry.name,stat.size);result.contentFiles++;result.contentBytes+=stat.size;
  }
 }catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT'){check();result.complete=false;}}
 const visit=async(directory:string,depth:number):Promise<void>=>{
  check();if(depth>32){result.complete=false;return;}
  let before;
  try{
   before=await fs.lstat(directory);const actual=await fs.realpath(directory);
   const relative=path.relative(canonical,actual);
   if(!before.isDirectory()||before.isSymbolicLink()||relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative)){
    result.complete=false;return;
   }
   const dir=await fs.opendir(directory);
   for await(const entry of dir){
    check();if(++entries>limits.maxEntries){result.complete=false;break;}
    const file=path.join(directory,entry.name);
    if(directory===root&&entry.name==='content')continue;
    if(entry.isDirectory()){await visit(file,depth+1);continue;}
    if(!entry.isFile()||entry.isSymbolicLink()){result.complete=false;continue;}
    // Unknown formats may contain references that this audit cannot interpret.
    if(!/\.(json|jsonl|idx|lock)$/i.test(entry.name)){result.complete=false;continue;}
    const stat=await fs.lstat(file);
    if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.size>limits.maxFileBytes||
      stat.size>limits.maxMetadataBytes-result.metadataBytes){result.complete=false;continue;}
    const handle=await fs.open(file,'r');
    try{
     const opened=await handle.stat();
     if(!opened.isFile()||opened.dev!==stat.dev||opened.ino!==stat.ino||opened.size!==stat.size){result.complete=false;continue;}
     const bytes=Buffer.alloc(stat.size);let offset=0;
     while(offset<bytes.length){check();const read=await handle.read(bytes,offset,bytes.length-offset,offset);if(!read.bytesRead)throw new Error('Metadata changed');offset+=read.bytesRead;}
     const after=await handle.stat();
     if(after.size!==stat.size||after.mtimeMs!==stat.mtimeMs||after.ctimeMs!==stat.ctimeMs){result.complete=false;continue;}
     result.metadataBytes+=bytes.length;
     const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
     // Escaped strings may encode hashes that are not visible in the raw text.
     if(/\\u[0-9a-f]{4}/i.test(text)){result.complete=false;continue;}
     for(const match of text.matchAll(/[a-f0-9]{64,}/g)){
      if(match[0].length!==64){result.complete=false;continue;}
      if(blobs.has(match[0]))referenced.add(match[0]);
     }
    }finally{await handle.close();}
   }
   const after=await fs.lstat(directory);
   if(before.dev!==after.dev||before.ino!==after.ino||before.mtimeMs!==after.mtimeMs)result.complete=false;
  }catch{check();result.complete=false;}
 };
 await visit(root,0);check();
 // Compare both directories across the entire scan, including the initial inventory.
 const unchanged=(a:NonNullable<typeof contentBefore>,b:NonNullable<typeof contentBefore>)=>
  a.dev===b.dev&&a.ino===b.ino&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs;
 const rootAfter=await fs.lstat(root).catch(()=>undefined),contentAfter=await fs.lstat(content).catch(()=>undefined);
 if(!rootAfter||!unchanged(rootInfo,rootAfter)||!!contentBefore!==!!contentAfter||
  contentBefore&&contentAfter&&!unchanged(contentBefore,contentAfter))result.complete=false;
 if(rootNames!==await names(root)||contentNames!==await names(content))result.complete=false;
 if(result.complete){
  const candidates=[...blobs.keys()].filter(hash=>!referenced.has(hash)).sort();
  result.candidateCount=candidates.length;result.candidateBytes=candidates.reduce((sum,hash)=>sum+blobs.get(hash)!,0);
  result.candidates=candidates.slice(0,limits.maxCandidates);result.candidatesTruncated=candidates.length>limits.maxCandidates;
 }
 return result;
}
