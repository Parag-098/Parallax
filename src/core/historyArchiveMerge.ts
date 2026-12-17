import { createHash } from 'crypto';
import { importHistoryArchive, inspectHistoryArchive, prepareHistoryArchive, previewHistoryArchiveImport } from './historyArchive';
import type { InspectionConfig } from './localInspection';

export function combineHistoryArchives(config:InspectionConfig,originalBytes:Buffer,incoming:Buffer){
 const original=inspectHistoryArchive(originalBytes,config,config.workspaceId).archive;
 const imported=inspectHistoryArchive(incoming,config,config.workspaceId);
 const sessions=[...original.sessions],byId=new Map(sessions.map(item=>[item.session.id,item]));
 let duplicates=0;
 for(const item of imported.archive.sessions){
  const existing=byId.get(item.session.id);
  if(existing){if(JSON.stringify(existing)!==JSON.stringify(item))throw new Error('Conflicting session identity');duplicates++;continue;}
  sessions.push(item);byId.set(item.session.id,item);
 }
 sessions.sort((a,b)=>a.session.startedAt-b.session.startedAt||a.session.id.localeCompare(b.session.id));
 const contents:Record<string,string>=Object.create(null) as Record<string,string>;
 for(const archive of [original,imported.archive])for(const [hash,bytes] of Object.entries(archive.contents)){
  if(Object.hasOwn(contents,hash)&&contents[hash]!==bytes)throw new Error('Conflicting content identity');
  contents[hash]=bytes;
 }
 const ordered=Object.fromEntries(Object.entries(contents).sort(([a],[b])=>a.localeCompare(b)));
 const merged=Buffer.from(JSON.stringify({schemaVersion:1,kind:'parallax-file-history',workspaceId:config.workspaceId,
  sessions,contents:ordered}),'utf8');
 const summary=inspectHistoryArchive(merged,config,config.workspaceId).summary;
 return {merged,summary,duplicates,original,imported:imported.archive};
}

/**
 * Combine closed histories in a new isolated store. The source and incoming archive
 * remain unchanged. Conflicting identities are rejected before any output is created.
 */
export async function mergeHistoryArchives(config:InspectionConfig,incoming:Buffer,output:string,
 confirmation?:string,isCancelled:()=>boolean=()=>false){
 const check=()=>{if(isCancelled())throw new Error('History merge cancelled');};
 if(confirmation!==undefined&&!/^[a-f0-9]{64}$/.test(confirmation))throw new Error('Invalid merge confirmation');
 check();
 const imported=inspectHistoryArchive(incoming,config,config.workspaceId);
 const source=await prepareHistoryArchive(config,isCancelled);check();
 const {merged,summary,duplicates}=combineHistoryArchives(config,source.bytes,incoming);
 const preview=await previewHistoryArchiveImport(merged,config,config.workspaceId,output,config.directory);
 const expected=createHash('sha256').update(JSON.stringify(['history-merge-v1',source.summary.digest,
  imported.summary.digest,preview.confirmation])).digest('hex');
 const result={...summary,output:preview.output,duplicateSessions:duplicates,confirmation:expected,
  limitations:['Creates a new isolated store from closed sessions. Existing stores and sidecars remain unchanged.',
   ...preview.limitations]};
 check();
 if(confirmation===undefined)return result;
 if(confirmation!==expected)throw new Error('History merge changed since preview');
 await importHistoryArchive(merged,config,config.workspaceId,output,config.directory,preview.confirmation,isCancelled);
 return {...result,created:true};
}
