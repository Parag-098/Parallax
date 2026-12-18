import { DiagnosticObservation, validateDiagnosticObservation } from './diagnosticActivity';
import { inspectHistoryArchive } from './historyArchive';
import type { InspectionConfig } from './localInspection';
import type { Session } from './model';
import { readCompactionFile } from './storageCompaction';

export const DELETION_DIAGNOSTIC_FILE='black-box/diagnostic-observations-v1.jsonl';

/** Validate every row and its explicit session link before filtering the sidecar. */
export async function planDeletionDiagnostics(bytes:Buffer|undefined,archiveBytes:Buffer,config:InspectionConfig){
 if(!bytes)return {observationIds:[] as string[],after:undefined as Buffer|undefined};
 if(bytes.length>4*1024*1024)throw new Error('Diagnostic sidecar exceeds its limit');
 const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
 if(text&&!text.endsWith('\n'))throw new Error('Incomplete diagnostic sidecar');
 const lines=text?text.slice(0,-1).split('\n'):[];
 if(lines.length>1000||lines.some(line=>!line||Buffer.byteLength(line)>1024))throw new Error('Invalid diagnostic sidecar rows');
 const seen=new Set<string>();
 const rows:DiagnosticObservation[]=lines.map(line=>{
  const value:unknown=JSON.parse(line);validateDiagnosticObservation(value);
  if(value.workspaceId!==config.workspaceId||seen.has(value.observationId)||JSON.stringify(value)!==line)
   throw new Error('Invalid or duplicate diagnostic observation');
  seen.add(value.observationId);return value;
 });
 const archive=inspectHistoryArchive(archiveBytes,config,config.workspaceId).archive;
 const selected=new Set(archive.sessions.map(item=>item.session.id));
 const sessions=new Map(archive.sessions.map(item=>[item.session.id,item.session]));
 // Recovery can run with a pending marker. Read without invoking schema migration.
 const readSession=async(id:string):Promise<Session|undefined>=>{
  let data:Buffer;
  try{data=await readCompactionFile(config.directory,'session-'+id+'.json',4096);}
  catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw error;}
  const value:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data));
  if(!value||typeof value!=='object'||Array.isArray(value))return undefined;
  const session=value as Session;
  return session.id===id&&session.workspaceId===config.workspaceId&&Number.isSafeInteger(session.startedAt)&&
   session.startedAt>=0&&session.startedAt<=8_640_000_000_000_000&&
   (session.endedAt===undefined||Number.isSafeInteger(session.endedAt)&&session.endedAt>=session.startedAt)?session:undefined;
 };
 for(const row of rows){
  let session=sessions.get(row.sessionId);
  if(!session){session=await readSession(row.sessionId);if(session)sessions.set(row.sessionId,session);}
  if(!session||session.workspaceId!==config.workspaceId||row.observedAt<session.startedAt||
   session.endedAt!==undefined&&row.observedAt>session.endedAt)throw new Error('Diagnostic observation has no matching session');
 }
 const removed=rows.filter(row=>selected.has(row.sessionId)).map(row=>row.observationId).sort();
 const kept=rows.filter(row=>!selected.has(row.sessionId));
 const after=Buffer.from(kept.map(row=>JSON.stringify(row)+'\n').join(''));
 return {observationIds:removed,after};
}
