import { createHash } from 'crypto';
import type { HistoryEvent } from './model';
import { containsLikelySecret, credentialFingerprints } from './secretDetection';

/** Compare verified versions locally. Results contain only event IDs and coverage. */
export async function reviewIntroducedCredentials(events: readonly HistoryEvent[], options: {
 visible: (path:string)=>boolean;
 verifiedPrevious: ReadonlyMap<string,string>;
 verifiedCreates: ReadonlySet<string>;
 read: (hash:string,maxBytes:number)=>Promise<{text:string;byteLength:number}|{tooLarge:true;byteLength:number}>;
 cancelled?: ()=>boolean;
}):Promise<{eventIds:Set<string>;incomplete:boolean}>{
 const eventIds=new Set<string>();
 const cache=new Map<string,{fingerprints?:Map<string,number>;likely:boolean}|undefined>();
 let bytes=0,incomplete=false;
 const check=()=>{if(options.cancelled?.())throw new Error('Credential review cancelled');};
 async function read(hash:string){
  check();if(cache.has(hash))return cache.get(hash);
  if(!/^[a-f0-9]{64}$/.test(hash)||cache.size>=128||bytes>=8*1024*1024){incomplete=true;return undefined;}
  const maximum=Math.min(2*1024*1024,8*1024*1024-bytes);cache.set(hash,undefined);
  try{
   const blob=await options.read(hash,maximum);check();
   if('tooLarge'in blob){incomplete=true;return undefined;}
   const encoded=Buffer.from(blob.text,'utf8');
   if(encoded.length!==blob.byteLength||encoded.length>maximum||createHash('sha256').update(encoded).digest('hex')!==hash)
    throw new Error('Invalid credential review content');
   bytes+=encoded.length;
   const fingerprints=credentialFingerprints(blob.text),likely=containsLikelySecret(blob.text);
   if(!fingerprints)incomplete=true;
   const result={fingerprints,likely};cache.set(hash,result);return result;
  }catch{check();bytes+=maximum;incomplete=true;return undefined;}
 }
 for(const event of events){
  check();
  if(!event.path||!['create','modify','save','rename'].includes(event.kind)||!options.visible(event.path)||
   event.oldPath&&!options.visible(event.oldPath)||!event.contentHash)continue;
  const trustedPrevious=!!event.previousHash&&options.verifiedPrevious.get(event.id)===event.previousHash;
  const knownEmpty=event.kind==='create'&&!event.previousHash&&options.verifiedCreates.has(event.id);
  if(trustedPrevious&&event.previousHash===event.contentHash)continue;
  const after=await read(event.contentHash);if(!after)continue;
  if(!trustedPrevious&&!knownEmpty){
   incomplete=true;if(after.likely)eventIds.add(event.id);continue;
  }
  const before=trustedPrevious?await read(event.previousHash!):{fingerprints:new Map<string,number>(),likely:false};
  if(!before?.fingerprints||!after.fingerprints){
   incomplete=true;if(after.likely)eventIds.add(event.id);continue;
  }
  for(const [fingerprint,count] of after.fingerprints){
   if(count>(before.fingerprints.get(fingerprint)??0)){eventIds.add(event.id);break;}
  }
 }
 return {eventIds,incomplete};
}
