import { createHash } from 'crypto';
import * as fs from 'fs/promises';
import * as path from 'path';

interface ShutdownProbe {
 workspaceStorage:string;
 relativePath:string;
 expectedContent:string;
}

interface RecordedEvent {
 kind?:string;
 path?:string;
 sessionId?:string;
 sequence?:number;
 contentHash?:string;
}

async function filesUnder(root:string):Promise<string[]>{
 const result:string[]=[];
 async function walk(directory:string):Promise<void>{
  let entries;try{entries=await fs.readdir(directory,{withFileTypes:true});}catch{return;}
  for(const entry of entries){const full=path.join(directory,entry.name);if(entry.isDirectory())await walk(full);else result.push(full);}
 }
 await walk(root);return result;
}

export async function assertShutdownCapture(globalStorage:string):Promise<void>{
 const markerPath=path.join(globalStorage,'integration-shutdown-probe.json');
 const probe=JSON.parse(await fs.readFile(markerPath,'utf8')) as Partial<ShutdownProbe>;
 if(typeof probe.workspaceStorage!=='string'||typeof probe.relativePath!=='string'||typeof probe.expectedContent!=='string')throw new Error('The Extension Host did not write a valid shutdown-capture probe.');
 const storageRoot=path.resolve(globalStorage),workspaceStorage=path.resolve(probe.workspaceStorage),relativeStorage=path.relative(storageRoot,workspaceStorage);
 if(!relativeStorage||relativeStorage==='..'||relativeStorage.startsWith(`..${path.sep}`)||path.isAbsolute(relativeStorage))throw new Error('The shutdown-capture probe points outside Parallax test storage.');
 const events:RecordedEvent[]=[];
 for(const file of await filesUnder(workspaceStorage)){
  if(!path.basename(file).startsWith('events-'))continue;
  for(const line of (await fs.readFile(file,'utf8')).split('\n').filter(Boolean)){try{events.push(JSON.parse(line) as RecordedEvent);}catch{/* Ignore an incomplete trailing JSONL record. */}}
 }
 const captured=events.find(event=>event.kind==='create'&&event.path===probe.relativePath&&typeof event.sessionId==='string'&&Number.isSafeInteger(event.sequence)&&typeof event.contentHash==='string');
 if(!captured||!captured.sessionId||captured.sequence===undefined||!captured.contentHash)throw new Error(`Extension shutdown did not persist the pending create event for ${probe.relativePath}.`);
 const content=await fs.readFile(path.join(workspaceStorage,'content',captured.contentHash),'utf8');
 const actualHash=createHash('sha256').update(Buffer.from(content,'utf8')).digest('hex');
 if(content!==probe.expectedContent||actualHash!==captured.contentHash)throw new Error(`Extension shutdown did not preserve verified content for ${probe.relativePath}.`);
 if(!events.some(event=>event.kind==='session-end'&&event.sessionId===captured.sessionId&&Number.isSafeInteger(event.sequence)&&event.sequence!>captured.sequence!))throw new Error(`Extension shutdown did not append session-end after ${probe.relativePath}.`);
 const agentControl=path.join(workspaceStorage,'black-box','agent-hook-control-v1.json');try{await fs.access(agentControl);throw new Error('Extension shutdown left Codex hook write authorization active.');}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
 const toolControl=path.join(workspaceStorage,'black-box','codex-tool-control-v1.json');try{await fs.access(toolControl);throw new Error('Extension shutdown left Codex tool write authorization active.');}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
}

export async function assertInterruptedRestorePending(globalStorage:string):Promise<void>{
 const marker=JSON.parse(await fs.readFile(path.join(globalStorage,'integration-restore-restart-probe.json'),'utf8')) as {workspaceRoot?:string;relativePath?:string;targetContent?:string;transactionId?:string;workspaceStorage?:string};if(typeof marker.workspaceRoot!=='string'||typeof marker.relativePath!=='string'||typeof marker.targetContent!=='string'||typeof marker.transactionId!=='string'||typeof marker.workspaceStorage!=='string')throw new Error('The Extension Host did not write a valid interrupted-restore restart probe.');
 const root=path.resolve(marker.workspaceRoot),storage=path.resolve(marker.workspaceStorage),relativeStorage=path.relative(path.resolve(globalStorage),storage);if(!relativeStorage||relativeStorage==='..'||relativeStorage.startsWith(`..${path.sep}`)||path.isAbsolute(relativeStorage))throw new Error('The restore journal probe points outside Parallax test storage.');
 const target=await fs.readFile(path.join(root,marker.relativePath),'utf8');if(target!==marker.targetContent)throw new Error('The simulated interrupted restore target did not persist after the first host exited.');
 const journal=JSON.parse(await fs.readFile(path.join(storage,'restore-journal-v1.json'),'utf8')) as {transactionId?:string;entries?:{path?:string;targetHash?:string|null}[]};if(journal.transactionId!==marker.transactionId||!journal.entries?.some(entry=>entry.path===marker.relativePath&&entry.targetHash===createHash('sha256').update(Buffer.from(marker.targetContent!,'utf8')).digest('hex')))throw new Error('The interrupted restore journal did not survive the first Extension Host process with its target reference intact.');
}
