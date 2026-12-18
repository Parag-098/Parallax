import { createHash } from 'crypto';

/** The full reader handles legacy encodings outside the streaming subset. */
export class UnsupportedSnapshotProjection extends Error {}
export class UnsortedSnapshotProjection extends UnsupportedSnapshotProjection {}
export interface SnapshotFileProjection {
 sequence:number;files:Map<string,string>;inventoryComplete?:boolean;omittedPaths?:string[];omissionsTruncated?:boolean;
}

const HASH=/^[a-f0-9]{64}$/;
const MAX_TOKEN=256*1024;
const MAX_OMISSION_CHARS=64*1024;
const validPath=(value:string):boolean=>value.length>0&&!value.includes('\\')&&!value.startsWith('/')&&
 !value.split('/').some(part=>part==='..'||part==='');
function indexKey(key:string):boolean{
 const n=Number(key);return String(n)===key&&Number.isInteger(n)&&n>=0&&n<=0xffff_fffe;
}
function compareKeys(a:string,b:string):number{
 const ai=indexKey(a),bi=indexKey(b);
 return ai&&bi?Number(a)-Number(b):ai?-1:bi?1:a.localeCompare(b);
}
type Token={kind:'string'|'scalar';value:unknown}|{kind:'punctuation';value:string};
type State='start'|'top-key'|'top-colon'|'top-value'|'top-separator'|'file-key'|'file-colon'|
 'file-value'|'file-separator'|'omission-value'|'omission-separator'|'done';

/** Validate the complete v1 fingerprint while retaining only selected file references. */
export async function projectSnapshotFiles(chunks:AsyncIterable<Uint8Array>,sessionId:string,sequence:number,
 wanted:ReadonlySet<string>|undefined,maxFiles:number,legacyUnsorted=false,maxPathBytes=Number.MAX_SAFE_INTEGER):Promise<SnapshotFileProjection>{
 if(!Number.isSafeInteger(maxFiles)||maxFiles<0)throw new Error('Invalid snapshot file limit');
 if(!Number.isSafeInteger(maxPathBytes)||maxPathBytes<0)throw new Error('Invalid snapshot path limit');
 const hashes=[createHash('sha256'),createHash('sha256'),createHash('sha256')];
 hashes[0]!.update('{');hashes[1]!.update('{"inventoryComplete":true,"files":{');
 hashes[2]!.update('{"inventoryComplete":false,"files":{');
 const files=new Map<string,string>(),fields=new Map<string,unknown>(),omissions:string[]=[];
 // Legacy objects may be unordered or contain duplicate JSON keys. Retain
 // their last values within a separate, explicit memory budget.
 const legacyFiles=new Map<string,string>();let legacyChars=0;
 let state:State='start',field='',file='',previous:string|undefined,count=0,omissionChars=0,pathBytes=0,mayEnd=true;
 const retain=(name:string,hash:string):void=>{
  if(wanted&&!wanted.has(name))return;
  if(!wanted&&(pathBytes+=Buffer.byteLength(name,'utf8'))>maxPathBytes)throw new Error('Snapshot exceeds the path byte limit');
  files.set(name,hash);
 };
 const invalid=():never=>{throw new Error('Invalid snapshot projection');};
 const unsupported=():never=>{throw new UnsupportedSnapshotProjection('Snapshot requires the legacy reader');};
 const punct=(token:Token,value:string):boolean=>token.kind==='punctuation'&&token.value===value;
 const finishFiles=():void=>{if(!legacyUnsorted)for(const hash of hashes)hash.update('}');state='top-separator';};
 const accept=(token:Token):void=>{
  switch(state){
   case 'start':if(!punct(token,'{'))invalid();state='top-key';mayEnd=true;return;
   case 'top-key':
    if(punct(token,'}')&&mayEnd){state='done';return;}
    if(token.kind!=='string'||typeof token.value!=='string')return invalid();
    field=token.value;
    if(!['schemaVersion','sessionId','sequence','timestamp','files','inventoryComplete','omittedPaths','omissionsTruncated','fingerprint'].includes(field)||fields.has(field))unsupported();
    fields.set(field,undefined);state='top-colon';return;
   case 'top-colon':if(!punct(token,':'))invalid();state='top-value';return;
   case 'top-value':
    if(field==='files'){if(!punct(token,'{'))return invalid();state='file-key';mayEnd=true;return;}
    if(field==='omittedPaths'){if(!punct(token,'['))return invalid();state='omission-value';mayEnd=true;return;}
    if(token.kind==='punctuation')return invalid();
    fields.set(field,token.value);state='top-separator';return;
   case 'top-separator':
    if(punct(token,'}')){state='done';return;}
    if(!punct(token,','))return invalid();state='top-key';mayEnd=false;return;
   case 'file-key':
    if(punct(token,'}')&&mayEnd){finishFiles();return;}
    if(token.kind!=='string'||typeof token.value!=='string'||!validPath(token.value))return invalid();
    file=token.value;
    if(!legacyUnsorted&&previous!==undefined&&compareKeys(previous,file)>=0)
     throw new UnsortedSnapshotProjection('Snapshot file keys are not canonical');
    previous=file;state='file-colon';return;
   case 'file-colon':if(!punct(token,':'))invalid();state='file-value';return;
   case 'file-value':{
    if(token.kind!=='string'||typeof token.value!=='string'||!HASH.test(token.value))return invalid();
    if(legacyUnsorted){
     if(!legacyFiles.has(file)){
      legacyChars+=file.length;
      // Workspace projection already has explicit file and path-byte bounds.
      // The single-file path keeps its smaller legacy compatibility budget.
      if(wanted?(legacyFiles.size>=50000||legacyChars>4*1024*1024):
       (legacyFiles.size>=maxFiles||legacyChars>maxPathBytes))unsupported();
     }
     legacyFiles.set(file,token.value);
     if(legacyFiles.size>maxFiles)throw new Error('Snapshot exceeds the file limit');
     state='file-separator';return;
    }
    if(++count>maxFiles)throw new Error('Snapshot exceeds the file limit');
    const pair=(count>1?',':'')+JSON.stringify(file)+':'+JSON.stringify(token.value);
    for(const hash of hashes)hash.update(pair);
    retain(file,token.value);
    state='file-separator';return;
   }
   case 'file-separator':
    if(punct(token,'}')){finishFiles();return;}
    if(!punct(token,','))return invalid();state='file-key';mayEnd=false;return;
   case 'omission-value':
    if(punct(token,']')&&mayEnd){fields.set('omittedPaths',omissions);state='top-separator';return;}
    if(token.kind!=='string'||typeof token.value!=='string'||!validPath(token.value)||omissions.length>=500)return invalid();
    omissionChars+=token.value.length;if(omissionChars>MAX_OMISSION_CHARS)unsupported();
    omissions.push(token.value);state='omission-separator';return;
   case 'omission-separator':
    if(punct(token,']')){fields.set('omittedPaths',omissions);state='top-separator';return;}
    if(!punct(token,','))return invalid();state='omission-value';mayEnd=false;return;
   case 'done':return invalid();
  }
 };
 let pending='';
 const consume=(text:string,final:boolean):void=>{
  const source=pending+text;let i=0;
  while(i<source.length){
   const c=source[i]!;
   if(c===' '||c==='\n'||c==='\r'||c==='\t'){i++;continue;}
   if('{}[]:,'.includes(c)){accept({kind:'punctuation',value:c});i++;continue;}
   const start=i;
   if(c==='"'){
    i++;let closed=false;
    while(i<source.length){const ch=source[i++]!;if(ch==='"'){closed=true;break;}
     if(ch==='\\'){if(i>=source.length)break;i++;}}
    if(!closed){i=start;break;}
    if(i-start>MAX_TOKEN)unsupported();
    const value:unknown=JSON.parse(source.slice(start,i));if(typeof value!=='string')invalid();
    accept({kind:'string',value});continue;
   }
   while(i<source.length&&!(' \t\r\n{}[]:,'.includes(source[i]!)))i++;
   if(i===source.length&&!final){i=start;break;}
   if(i===start)return invalid();
   const raw=source.slice(start,i);if(raw.length>64)return invalid();
   const value:unknown=JSON.parse(raw);
   if(value!==null&&typeof value!=='number'&&typeof value!=='boolean')return invalid();
   accept({kind:'scalar',value});
  }
  pending=source.slice(i);
  if(pending.length>MAX_TOKEN)unsupported();
  if(final&&pending.length)invalid();
 };
 const decoder=new TextDecoder('utf-8',{fatal:true});
 for await(const chunk of chunks)consume(decoder.decode(chunk,{stream:true}),false);
 consume(decoder.decode(),true);
 if((state as State)!=='done'||fields.get('schemaVersion')!==1||fields.get('sessionId')!==sessionId||
  fields.get('sequence')!==sequence||!Number.isSafeInteger(sequence)||sequence<0||
  typeof fields.get('timestamp')!=='number'||!Number.isFinite(fields.get('timestamp'))||Number(fields.get('timestamp'))<0||
  !fields.has('files')||fields.has('inventoryComplete')&&typeof fields.get('inventoryComplete')!=='boolean'||
  fields.has('omissionsTruncated')&&typeof fields.get('omissionsTruncated')!=='boolean'||
  typeof fields.get('fingerprint')!=='string'||!HASH.test(String(fields.get('fingerprint'))))return invalid();
 if(legacyUnsorted){
  // Match Object.keys ordering before the stable locale sort used by v1.
  const keys=Object.keys(Object.fromEntries(legacyFiles)).sort((a,b)=>a.localeCompare(b))
   .sort((a,b)=>indexKey(a)&&indexKey(b)?Number(a)-Number(b):indexKey(a)?-1:indexKey(b)?1:0);
  for(const key of keys){
   const value=legacyFiles.get(key)!;
   const pair=(count++?',':'')+JSON.stringify(key)+':'+JSON.stringify(value);
   for(const hash of hashes)hash.update(pair);
   retain(key,value);
  }
  for(const hash of hashes)hash.update('}');
 }
 const complete=fields.get('inventoryComplete')===true,truncated=fields.get('omissionsTruncated')===true;
 const sortedOmissions=[...new Set(omissions)].sort(),wrapped=complete||sortedOmissions.length>0||truncated;
 const hash=hashes[wrapped?(complete?1:2):0]!;
 if(sortedOmissions.length)hash.update(',"omittedPaths":'+JSON.stringify(sortedOmissions));
 if(truncated)hash.update(',"omissionsTruncated":true');
 if(wrapped)hash.update('}');
 if(hash.digest('hex')!==fields.get('fingerprint'))throw new Error('Snapshot fingerprint mismatch');
 return{sequence,files,inventoryComplete:complete,omittedPaths:omissions,omissionsTruncated:truncated};
}
