import * as fs from 'fs/promises';
import { constants } from 'fs';
import * as path from 'path';
import * as os from 'os';
import { createHash, randomUUID } from 'crypto';
import type { InspectionConfig } from './localInspection';
import { withExclusiveHistoryMaintenance } from './historyMaintenanceLease';
import { withExclusiveSidecarMaintenance } from './sidecarMaintenanceLease';
import { inspectClosedStorage, readCompactionFile } from './storageCompaction';
import { createMaintenanceDirectoryGuard, createVerifiedDirectory, directoryIdentity,
 unlinkVerified, withVerifiedMaintenanceDirectory, writeNew } from './storageGarbageCollection';
import { WindowsMaintenanceSession } from './windowsMaintenanceNative';
import { createHistoryArchivePathVisibility, inspectHistoryArchive, prepareHistoryArchive } from './historyArchive';
import { snapshotHash } from './store';
import { replayContentReferences } from './reconstruct';
import { containsLikelySecret } from './secretDetection';
import { runWithCleanup } from './runWithCleanup';
import { inspectHistorySidecarArchive } from './historySidecarArchive';
import { isDeletionVerificationFile, planDeletionVerification } from './historyDeletionVerification';
import { DELETION_DIAGNOSTIC_FILE, planDeletionDiagnostics } from './historyDeletionDiagnostics';
import { activityMemoryKey, isDeletionActivityFile, planDeletionActivity } from './historyDeletionActivity';
import { validateNote } from './developmentMemory';
import { deletionCausalReport, isDeletionCausalFile, validateDeletionCausal } from './historyDeletionCausal';
import type { StoredCausalResult } from './causalResults';
import { deletionGenericReport, isDeletionGenericFile, validateDeletionGeneric } from './historyDeletionGeneric';
import type { GenericAgentReport } from './genericAgentReports';

const PENDING='.parallax-history-deletion-pending';
const HASH=/^[a-f0-9]{64}$/, ID=/^[\w-]{1,128}$/;
const MEMORY_FILE=/^memory-v1\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\.json$/;
type Identity={dev:string;ino:string};
type FileEntry={name:string;hash:string;size:number};
type Journal={version:1;workspaceId:string;root:string;rootIdentity:Identity;backup:string;backupIdentity:Identity;
 policyHash:string;sessions:string[];files:FileEntry[];catalog?:FileEntry;archiveHash:string};
const hash=(value:Buffer|string)=>createHash('sha256').update(value).digest('hex');
const same=(a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
const sameId=(a:Identity,b:Identity)=>a.dev===b.dev&&a.ino===b.ino;
const policyHash=(config:InspectionConfig)=>hash(JSON.stringify([config.patterns,config.rootPrefixes,...(config.singleRoot===true?['single-root']:[])]));
const legacyPolicyHash=(config:InspectionConfig)=>hash(JSON.stringify([config.patterns,config.rootPrefixes]));
const obj=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const missing=(error:unknown)=>(error as NodeJS.ErrnoException).code==='ENOENT';
function sessionsChecked(ids:readonly string[]):string[]{
 if(!Array.isArray(ids)||!ids.length||ids.length>100||ids.some(id=>typeof id!=='string'||!ID.test(id))||
  new Set(ids).size!==ids.length)throw new Error('Invalid session selection');
 return [...ids].sort();
}
function external(root:string,backup:string):void{
 const relative=path.relative(root,backup);
 if(!path.isAbsolute(backup)||!same(path.resolve(backup),backup)||!relative||
  (!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative)))
  throw new Error('Backup must be a new directory outside the history store');
}
type Publication={present:boolean;pending:'none'|'only'|'linked'};
const pendingName=(name:string)=>'.gc-pending-'+name;
/**
 * A Linux publication can be interrupted between link and unlink. Only the
 * exact expected name, bytes and two-link identity are accepted for cleanup.
 * A moved .gc-removing stage needs manual inspection.
 */
async function inspectPublication(directory:string,identity:Identity,name:string,expected:string,size:number):Promise<Publication>{
 const inspect=async(base:string):Promise<Publication>=>{
  const target=path.join(base,name),pending=path.join(base,pendingName(name));
  const stat=async(file:string)=>fs.lstat(file,{bigint:true}).catch(error=>{if(missing(error))return undefined;throw error;});
  const a=await stat(target),b=await stat(pending);
  const valid=(info:Awaited<ReturnType<typeof stat>>)=>!!info&&info.isFile()&&!info.isSymbolicLink()&&info.size===BigInt(size);
  if(a&&!valid(a)||b&&!valid(b))throw new Error('History recovery conflicts with changed metadata or incomplete publication; inspect the retained files manually');
  let mode:Publication['pending']='none';
  if(a&&b){
   if(process.platform!=='linux'||a.nlink!==2n||b.nlink!==2n||a.dev!==b.dev||a.ino!==b.ino)
    throw new Error('History recovery conflicts with an unexpected publication');
   mode='linked';
  }else if(b){if(b.nlink!==1n)throw new Error('Unexpected publication links');mode='only';}
  else if(a&&a.nlink!==1n)
   throw new Error('Inspect the matching .gc-removing-* intent and content manually before recovery');
  const file=a?target:b?pending:undefined,prior=a??b;
  if(file&&prior){
   const handle=await fs.open(file,constants.O_RDONLY|(process.platform==='linux'?(constants.O_NOFOLLOW??0):0));
   try{
    const opened=await handle.stat({bigint:true});
    if(!opened.isFile()||opened.dev!==prior.dev||opened.ino!==prior.ino||opened.size!==BigInt(size))throw new Error('Publication changed');
    const bytes=Buffer.alloc(size);let offset=0;
    while(offset<size){const read=await handle.read(bytes,offset,size-offset,offset);if(!read.bytesRead)throw new Error('Publication changed');offset+=read.bytesRead;}
    const after=await handle.stat({bigint:true}),located=await stat(file);
    if(hash(bytes)!==expected||after.size!==opened.size||after.mtimeNs!==opened.mtimeNs||!located||
     located.dev!==opened.dev||located.ino!==opened.ino)throw new Error('History recovery conflicts with changed metadata or incomplete publication; inspect the retained files manually');
   }finally{await handle.close();}
  }
  return {present:!!a,pending:mode};
 };
 if(process.platform==='linux')return withVerifiedMaintenanceDirectory(directory,identity,inspect);
 if(!sameId(await directoryIdentity(directory),identity))throw new Error('History directory changed');
 const result=await inspect(directory);
 if(!sameId(await directoryIdentity(directory),identity))throw new Error('History directory changed');
 return result;
}
async function clearPublication(directory:string,identity:Identity,name:string,expected:string,size:number,state:Publication,
 native?:WindowsMaintenanceSession):Promise<void>{
 if(state.pending==='none')return;
 const current=await inspectPublication(directory,identity,name,expected,size);
 if(current.present!==state.present||current.pending!==state.pending)throw new Error('History publication changed');
 await unlinkVerified(directory,identity,pendingName(name),expected,size,state.pending==='linked'?name:undefined,native);
}
/** Never reopen a store while a prior guarded unlink may have retained evidence. */
async function assertNoRemovalStages(root:string):Promise<void>{
 const directories=[root,path.join(root,'content'),path.join(root,'catalog-v1')];
 for(const name of ['memory-v1','verification','black-box','causal-results-v1','generic-agent-reports-v1']){
  const directory=path.join(root,name);
  try{await directoryIdentity(directory);directories.push(directory);}catch(error){if(!missing(error))throw error;}
 }
 for(const directory of directories){
  const identity=await directoryIdentity(directory);
  const scan=async(base:string)=>{
   let count=0;for await(const entry of await fs.opendir(base)){
    if(++count>100000)throw new Error('History directory exceeds its inspection limit');
    if(entry.name.startsWith('.gc-removing-'))
     throw new Error('Inspect retained .gc-removing-* intent and content manually before history recovery: '+directory);
   }
  };
  if(process.platform==='linux')await withVerifiedMaintenanceDirectory(directory,identity,scan);
  else {await scan(directory);if(!sameId(await directoryIdentity(directory),identity))throw new Error('History directory changed');}
 }
}
/** Individually stored notes must reference selected, validated history or activity. */
function memoryFile(entry:FileEntry,bytes:Buffer,ids:Set<string>,workspaceId:string,activityLinks:ReadonlySet<string>,causalIds:ReadonlySet<string>):unknown{
 const match=MEMORY_FILE.exec(entry.name);
 if(!match||bytes.length!==entry.size||hash(bytes)!==entry.hash)throw new Error('Invalid backed-up memory note');
 const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes),note:unknown=JSON.parse(text);
 if(!obj(note)||note.id!==match[1]||JSON.stringify(note)!==text)
  throw new Error('Invalid backed-up memory note');
 const evidence=validateNote(note,workspaceId,match[1]!).evidence;
 if(evidence.kind==='causal'? !causalIds.has(evidence.reportId):evidence.kind==='event'? !ids.has(evidence.sessionId):
  evidence.kind==='task'||evidence.kind==='terminal'||evidence.kind==='debug'
   ? !ids.has(evidence.sessionId)||!activityLinks.has(activityMemoryKey(evidence)):true)
  throw new Error('Memory note is not linked to the selected history');
 return note;
}
function validateSelectedMemory(notes:unknown[],archiveBytes:Buffer,config:InspectionConfig):void{
 notes=notes.filter(note=>obj(note)&&obj(note.evidence)&&note.evidence.kind==='event');
 if(!notes.length)return;
 // Reuse the portable sidecar validator to check fields, privacy, event identity and checkpoint links.
 const envelope=Buffer.from(JSON.stringify({schemaVersion:2,kind:'parallax-history-sidecars',
  history:JSON.parse(archiveBytes.toString('utf8')) as unknown,verification:null,memory:notes,omitted:{verification:0,memory:0}}));
 inspectHistorySidecarArchive(envelope,config,config.workspaceId);
}
function fileLocation(root:string,name:string):{directory:string;name:string}{
 return {directory:path.join(root,path.posix.dirname(name)==='.'?'':path.posix.dirname(name)),name:path.posix.basename(name)};
}
async function fileDirectoryIdentity(directory:string,root:string,rootIdentity:Identity):Promise<Identity>{
 return same(directory,root)?rootIdentity:directoryIdentity(directory);
}
/** Initialize a new lock in an already verified directory. Capture creation before any I/O can fail.
 * An incomplete lock is retained for manual inspection rather than risking removal of a replacement.
 */
export async function initializeDeletionCatalogLock(base:string,bytes:Buffer,onCreated:()=>void):Promise<void>{
 const handle=await fs.open(path.join(base,'catalog.lock'),constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|
  (constants.O_NOFOLLOW??0),0o600);
 onCreated();
 try{
  try{await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}
 }catch(error){throw new Error('History catalog lock initialization failed; catalog.lock may remain. Stop writers and inspect it before retrying. '+String(error));}
}
/** Acquire the same recorder, sidecar and catalog locks used by maintenance and readers. */
async function locked<T>(config:InspectionConfig,recovery:boolean,action:(check:()=>Promise<void>,
 store:import('./store').HistoryStore,native:WindowsMaintenanceSession|undefined,root:Identity)=>Promise<T>,
 cancelled:()=>boolean):Promise<T>{
 const root=await directoryIdentity(config.directory);
 const native=process.platform==='win32'?new WindowsMaintenanceSession():undefined;
 const guard=createMaintenanceDirectoryGuard(native);
 let rootPin:Awaited<ReturnType<typeof guard.pin>>|undefined,catalogPin:Awaited<ReturnType<typeof guard.pin>>|undefined;
 let lockIdentity:Identity|undefined,lockHash:string|undefined;
 const catalog=path.join(config.directory,'catalog-v1');
 try{
  rootPin=await guard.pin(config.directory,root);
  return await withExclusiveHistoryMaintenance(config.directory,config.workspaceId,async(historyCheck,store)=>
   withExclusiveSidecarMaintenance(config.directory,historyCheck,async(sidecarCheck)=>{
    let catalogId:Identity;
    try{catalogId=await directoryIdentity(catalog);}
    catch(error){
     if(!missing(error))throw error;
     try{catalogId=await createVerifiedDirectory(config.directory,root,'catalog-v1',native);}
     catch(createError){if((createError as NodeJS.ErrnoException).code!=='EEXIST')throw createError;catalogId=await directoryIdentity(catalog);}
    }
    catalogPin=await guard.pin(catalog,catalogId);
    const lockBytes=Buffer.from(JSON.stringify({token:randomUUID(),pid:process.pid,host:os.hostname(),createdAt:Date.now()}));
    lockHash=hash(lockBytes);
    if(native)await native.publish(catalog,catalogId,'.delete-lock-'+randomUUID(),'catalog.lock',lockBytes);
    else {
     let created=false;
     try{
      await withVerifiedMaintenanceDirectory(catalog,catalogId,async base=>{
       await initializeDeletionCatalogLock(base,lockBytes,()=>{created=true;});
      });
     }catch(error){
      if(created&&!(error instanceof Error&&error.message.startsWith('History catalog lock initialization failed;')))
       throw new Error('History catalog lock initialization failed; catalog.lock may remain. Stop writers and inspect it before retrying. '+String(error));
      throw error;
     }
    }
    lockIdentity=catalogId;
    const check=async()=>{
     await sidecarCheck();
     if(cancelled())throw new Error('History deletion cancelled');
     const current=await directoryIdentity(catalog);
     if(!sameId(current,catalogId)||hash(await readCompactionFile(catalog,'catalog.lock',1024))!==lockHash)
      throw new Error('History catalog lock changed');
    };
    return runWithCleanup(async()=>{await check();return action(check,store,native,root);},async failure=>{
     if(lockIdentity&&lockHash){
      try{await unlinkVerified(catalog,lockIdentity,'catalog.lock',lockHash,undefined,undefined,native);}
      catch(error){throw new AggregateError(failure?[failure.error,error]:[error],
       'History catalog lock cleanup failed; the operation may have completed. Stop writers and inspect catalog.lock. '+String(error)+
       (failure?' Original error: '+String(failure.error):''));}
      lockIdentity=undefined;
     }
     await catalogPin?.dispose().catch(()=>undefined);catalogPin=undefined;
    });
   },guard,true),cancelled,false,recovery,true);
 }finally{
  await catalogPin?.dispose().catch(()=>undefined);
  await rootPin?.dispose().catch(()=>undefined);native?.dispose();
 }
}
function selectedName(name:string,ids:Set<string>,checkpoints:Set<string>):boolean{
 if([...ids].some(id=>name==='session-'+id+'.json'||name==='events-'+id+'.jsonl'||name==='events-'+id+'.idx'||
  name.startsWith('snapshot-'+id+'-')&&/^\d+\.json$/.test(name.slice(('snapshot-'+id+'-').length))))return true;
 const checkpoint=/^checkpoint-([\w-]{1,128})\.json$/.exec(name);
 return !!checkpoint&&checkpoints.has(checkpoint[1]!);
}
type Archive=ReturnType<typeof inspectHistoryArchive>['archive'];
type Validation={visible:(name:string)=>boolean;remaining:number};
const validationFor=(config:InspectionConfig):Validation=>{
 const visible=createHistoryArchivePathVisibility(config);
 return {visible:name=>visible(name)&&!containsLikelySecret(name),remaining:5_000_000};
};
function validateFile(entry:FileEntry,bytes:Buffer,archive:Archive,ids:Set<string>,checkpointIds:Set<string>,validation:Validation):void{
 if(bytes.length!==entry.size||hash(bytes)!==entry.hash||!selectedName(entry.name,ids,checkpointIds))
  throw new Error('Invalid deletion backup file');
 if(entry.name.endsWith('.idx')){
  if(!/^(?:\d+ \d+\n)*$/.test(bytes.toString('utf8')))throw new Error('Invalid backed-up event index');
  const id=entry.name.slice(7,-4),item=archive.sessions.find(row=>row.session.id===id);
  if(!item)throw new Error('Invalid backed-up event index');
  const offsets=new Map<number,number>();let offset=0;
  for(const event of item.events){offsets.set(event.sequence,offset);offset+=Buffer.byteLength(JSON.stringify(event)+'\n');}
  let previous=0;
  for(const line of bytes.toString('utf8').split('\n').filter(Boolean)){
   const [sequence,position]=line.split(' ').map(Number);
   if(!sequence||sequence<=previous||offsets.get(sequence)!==position)throw new Error('Invalid backed-up event index');
   previous=sequence;
  }
  return;
 }
 const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
 if(entry.name.startsWith('events-')){
  if(!text.endsWith('\n'))throw new Error('Invalid backed-up events');
  const id=entry.name.slice(7,-6),item=archive.sessions.find(row=>row.session.id===id);
  const events=text.split('\n').filter(Boolean).map(line=>JSON.parse(line) as unknown);
  if(!item||JSON.stringify(events)!==JSON.stringify(item.events)||events.map(event=>JSON.stringify(event)+'\n').join('')!==text)
   throw new Error('Backed-up events do not match archive');
  return;
 }
 const value:unknown=JSON.parse(text);
 if(!obj(value))throw new Error('Invalid backed-up metadata');
 if(entry.name.startsWith('session-')){
  if(!archive.sessions.some(item=>'session-'+item.session.id+'.json'===entry.name&&JSON.stringify(item.session)===text))
   throw new Error('Backed-up session does not match archive');
 }else if(entry.name.startsWith('checkpoint-')){
  if(!archive.sessions.some(item=>item.checkpoints.some(c=>'checkpoint-'+c.id+'.json'===entry.name&&JSON.stringify(c)===text)))
   throw new Error('Backed-up checkpoint does not match archive');
 }else if(entry.name.startsWith('snapshot-')){
  const id=[...ids].find(id=>entry.name.startsWith('snapshot-'+id+'-')&&/^\d+\.json$/.test(entry.name.slice(('snapshot-'+id+'-').length)));
  const item=archive.sessions.find(row=>row.session.id===id);
  const fields=['schemaVersion','sessionId','sequence','timestamp','files','inventoryComplete','omittedPaths','omissionsTruncated','fingerprint'];
  if(!id||value.sessionId!==id||value.schemaVersion!==1||!obj(value.files)||!Number.isSafeInteger(value.sequence)||
   !item||Number(value.sequence)<2||Number(value.sequence)>item.events.length||!Number.isSafeInteger(value.timestamp)||Number(value.timestamp)<0||
   Number(value.timestamp)>8_640_000_000_000_000||
   Object.keys(value).some(key=>!fields.includes(key))||JSON.stringify(value)!==text||
   value.inventoryComplete!==undefined&&typeof value.inventoryComplete!=='boolean'||
   value.omissionsTruncated!==undefined&&typeof value.omissionsTruncated!=='boolean'||
   value.omittedPaths!==undefined&&(!Array.isArray(value.omittedPaths)||value.omittedPaths.length>500||new Set(value.omittedPaths).size!==value.omittedPaths.length||
    value.omittedPaths.some(name=>typeof name!=='string'||!validation.visible(name)))||
   Object.keys(value.files).some(name=>!validation.visible(name))||
   entry.name!=='snapshot-'+id+'-'+String(value.sequence)+'.json'||
   value.fingerprint!==snapshotHash(value.files as Record<string,string>,value.inventoryComplete===true,
    value.omittedPaths as string[]|undefined,value.omissionsTruncated===true)||
   Object.values(value.files).some(h=>typeof h!=='string'||!Object.hasOwn(archive.contents,h)))
   throw new Error('Backed-up snapshot does not match archived content');
  if((validation.remaining-=item.events.length)<0)throw new Error('Deletion snapshot validation exceeds its work limit');
  const expected=replayContentReferences(item.events,Number(value.sequence),item.baseline.files,item.baseline.sequence);
  if(expected.size!==Object.keys(value.files).length||[...expected].some(([name,content])=>(value.files as Record<string,unknown>)[name]!==content)||
   Number(value.sequence)===2&&JSON.stringify(value)!==JSON.stringify(item.baseline))
   throw new Error('Backed-up snapshot does not match archived history');
 }else throw new Error('Unsupported backed-up metadata');
}

function coreEntry(name:string):boolean{
 return /^(?:schema\.json|catalog-v1\/state\.json|content\/[a-f0-9]{64}|session-[\w-]{1,128}\.json|events-[\w-]{1,128}\.(?:jsonl|idx)|snapshot-[\w-]{1,128}-\d+\.json|checkpoint-[\w-]{1,128}\.json)$/.test(name);
}
function idsFromArchive(archive:Archive):{ids:Set<string>;checkpoints:Set<string>}{
 return {ids:new Set(archive.sessions.map(s=>s.session.id)),
  checkpoints:new Set(archive.sessions.flatMap(s=>s.checkpoints.map(c=>c.id)))};
}
function requiredFiles(archive:Archive,files:FileEntry[]):void{
 const names=new Set(files.map(file=>file.name));
 for(const item of archive.sessions){
  for(const name of ['session-'+item.session.id+'.json','events-'+item.session.id+'.jsonl','snapshot-'+item.session.id+'-2.json',
   ...item.checkpoints.map(c=>'checkpoint-'+c.id+'.json')])
   if(!names.has(name))throw new Error('Deletion backup is missing required history');
 }
}
async function selectedPlan(config:InspectionConfig,backup:string,ids:string[],check:()=>Promise<void>,
 store:import('./store').HistoryStore,cancelled:()=>boolean){
 await assertNoRemovalStages(config.directory);
 const inventory=await inspectClosedStorage(config,backup,false,check,cancelled,store,true,true);
 if(inventory.entries.some(entry=>!coreEntry(entry.name)&&!MEMORY_FILE.test(entry.name)&&
  !isDeletionVerificationFile(entry.name)&&entry.name!==DELETION_DIAGNOSTIC_FILE&&!isDeletionActivityFile(entry.name)&&!isDeletionCausalFile(entry.name)&&!isDeletionGenericFile(entry.name)))
  throw new Error('History deletion cannot safely associate these sidecar records');
 const prepared=await prepareHistoryArchive(config,cancelled,store,false,ids);
 const archive=inspectHistoryArchive(prepared.bytes,config,config.workspaceId).archive;
 const selected=idsFromArchive(archive),files:FileEntry[]=[],notes:unknown[]=[];
 const genericReports:GenericAgentReport[]=[];
 for(const entry of inventory.entries.filter(entry=>isDeletionGenericFile(entry.name))){
  const bytes=await readCompactionFile(config.directory,entry.name,1024);
  if(bytes.length!==entry.size||hash(bytes)!==entry.hash)throw new Error('Generic report changed');
  const report=deletionGenericReport(entry.name,bytes,config.workspaceId);
  if(report.evidence&&selected.ids.has(report.evidence.sessionId)){genericReports.push(report);files.push(entry);}
 }
 validateDeletionGeneric(genericReports,prepared.bytes,config);
 const verificationEntries=inventory.entries.filter(entry=>isDeletionVerificationFile(entry.name));
 const verificationBytes=new Map<string,Buffer>();
 for(const entry of verificationEntries){
  const bytes=await readCompactionFile(config.directory,entry.name,8*1024*1024);
  if(bytes.length!==entry.size||hash(bytes)!==entry.hash)throw new Error('Verification sidecar changed');
  verificationBytes.set(entry.name,bytes);
 }
 const verification=planDeletionVerification(verificationBytes,prepared.bytes,config);
 if(verification.runIds.length)files.push(...verificationEntries);
 // The closed-storage inventory has already checked every report against its full history.
 const causalSessions=new Map<string,string>(),causalReports:StoredCausalResult[]=[];
 for(const entry of inventory.entries.filter(entry=>isDeletionCausalFile(entry.name))){
  const bytes=await readCompactionFile(config.directory,entry.name,2*1024*1024);
  if(bytes.length!==entry.size||hash(bytes)!==entry.hash)throw new Error('Causal report changed');
  const report=deletionCausalReport(entry.name,bytes,config.workspaceId);
  if(causalSessions.has(report.id))throw new Error('Duplicate causal report');
  causalSessions.set(report.id,report.sessionId);
  if(selected.ids.has(report.sessionId)){causalReports.push(report);files.push(entry);}
 }
 const causalIds=new Set(causalReports.map(report=>report.id)),causalNotes:unknown[]=[];
 const diagnosticEntry=inventory.entries.find(entry=>entry.name===DELETION_DIAGNOSTIC_FILE);
 const diagnosticBytes=diagnosticEntry?await readCompactionFile(config.directory,diagnosticEntry.name,4*1024*1024):undefined;
 if(diagnosticEntry&&(!diagnosticBytes||diagnosticBytes.length!==diagnosticEntry.size||hash(diagnosticBytes)!==diagnosticEntry.hash))
  throw new Error('Diagnostic sidecar changed');
 const diagnostics=await planDeletionDiagnostics(diagnosticBytes,prepared.bytes,config);
 if(diagnosticEntry&&diagnostics.observationIds.length)files.push(diagnosticEntry);
 const activityBytes=new Map<string,Buffer>();
 for(const entry of inventory.entries.filter(entry=>isDeletionActivityFile(entry.name))){
  const bytes=await readCompactionFile(config.directory,entry.name,4*1024*1024);
  if(bytes.length!==entry.size||hash(bytes)!==entry.hash)throw new Error('Activity sidecar changed');
  activityBytes.set(entry.name,bytes);
 }
 const activity=await planDeletionActivity(activityBytes,prepared.bytes,config);
 files.push(...inventory.entries.filter(entry=>activity.after.has(entry.name)));
 const replacements=new Map(verification.after);
 if(diagnostics.after)replacements.set(DELETION_DIAGNOSTIC_FILE,diagnostics.after);
 for(const [name,bytes] of activity.after)replacements.set(name,bytes);
 const validation=validationFor(config);
 let catalog:FileEntry|undefined;
 for(const entry of inventory.entries){
  if(entry.name==='catalog-v1/state.json'){catalog=entry;continue;}
  if(MEMORY_FILE.test(entry.name)){
   const bytes=await readCompactionFile(config.directory,entry.name,16*1024);
   if(bytes.length!==entry.size||hash(bytes)!==entry.hash)throw new Error('Memory note changed');
   const note:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
   const validated=validateNote(note,config.workspaceId,MEMORY_FILE.exec(entry.name)![1]!);
   if(validated.evidence.kind==='causal'){
    const sessionId=causalSessions.get(validated.evidence.reportId);
    if(!sessionId)throw new Error('History deletion cannot safely associate causal memory');
    if(selected.ids.has(sessionId)){
     causalNotes.push(memoryFile(entry,bytes,selected.ids,config.workspaceId,activity.memoryLinks,causalIds));files.push(entry);
    }
    continue;
   }
   if(validated.evidence.kind!=='event'&&validated.evidence.kind!=='task'&&validated.evidence.kind!=='terminal'&&validated.evidence.kind!=='debug')
    throw new Error('History deletion cannot safely associate indirect memory notes');
   if(selected.ids.has(validated.evidence.sessionId)){notes.push(memoryFile(entry,bytes,selected.ids,config.workspaceId,activity.memoryLinks,causalIds));files.push(entry);}
   continue;
  }
  if(selectedName(entry.name,selected.ids,selected.checkpoints)){
   const bytes=await readCompactionFile(config.directory,entry.name);
   validateFile(entry,bytes,archive,selected.ids,selected.checkpoints,validation);
   files.push(entry);
  }
 }
 validateSelectedMemory(notes,prepared.bytes,config);
 validateDeletionCausal(causalReports,causalNotes,verificationBytes,verification.runIds,prepared.bytes,config);
 files.sort((a,b)=>a.name.localeCompare(b.name));requiredFiles(archive,files);
 if(files.reduce((sum,file)=>sum+file.size,0)>64*1024*1024)throw new Error('Deletion metadata exceeds its size limit');
 const token=hash(JSON.stringify(['history-session-delete-v1',inventory.confirmation,ids,files,catalog,hash(prepared.bytes),policyHash(config)]));
 return {files,catalog,archiveBytes:prepared.bytes,token,verification,diagnostics,activity,replacements,causalIds,
  genericObservationIds:genericReports.map(report=>report.observationId).sort()};
}

/** Preview or delete complete closed sessions. Content remains until separately collected. */
export async function deleteHistorySessions(config:InspectionConfig,backup:string,selection:readonly string[],
 confirmation?:string,ensurePolicy:()=>Promise<void>=async()=>{},cancelled:()=>boolean=()=>false){
 const ids=sessionsChecked(selection);external(config.directory,backup);
 if(confirmation!==undefined&&!HASH.test(confirmation))throw new Error('Invalid deletion confirmation');
 return locked(config,false,async(check,_store,native,rootIdentity)=>{
  await ensurePolicy();
  const plan=await selectedPlan(config,backup,ids,check,_store,cancelled);
  const result={sessions:ids,files:plan.files.length,memoryNotes:plan.files.flatMap(file=>{
   const match=MEMORY_FILE.exec(file.name);return match?[match[1]!]:[];
  }),verificationRuns:plan.verification.runIds,causalReports:[...plan.causalIds].sort(),backupMayContainOtherVerificationMetadata:plan.verification.runIds.length>0,
   diagnosticObservations:plan.diagnostics.observationIds,backupMayContainOtherDiagnosticMetadata:plan.diagnostics.observationIds.length>0,
   taskRuns:plan.activity.taskRunIds,terminalRuns:plan.activity.terminalRunIds,debugObservations:plan.activity.debugObservationIds,
   genericObservations:plan.genericObservationIds,
   backupMayContainOtherActivityMetadata:plan.activity.after.size>0,
   bytes:plan.files.reduce((sum,file)=>sum+file.size,0),
   backup,confirmation:plan.token,contentRetained:true};
  if(confirmation===undefined)return result;
  if(confirmation!==plan.token)throw new Error('History deletion preview changed');
  await check();await ensurePolicy();
  const parent=await directoryIdentity(path.dirname(backup));
  const backupIdentity=await createVerifiedDirectory(path.dirname(backup),parent,path.basename(backup),native,true);
  const objects=path.join(backup,'objects'),objectsIdentity=await createVerifiedDirectory(backup,backupIdentity,'objects',native);
  const archive=inspectHistoryArchive(plan.archiveBytes,config,config.workspaceId).archive;
  const selected=idsFromArchive(archive),copied=new Set<string>();
  const validation=validationFor(config);
  for(const file of plan.files){
   await check();
   const bytes=await readCompactionFile(config.directory,file.name);
   if(isDeletionVerificationFile(file.name)||file.name===DELETION_DIAGNOSTIC_FILE||isDeletionActivityFile(file.name)||isDeletionCausalFile(file.name)||isDeletionGenericFile(file.name)){
    if(bytes.length!==file.size||hash(bytes)!==file.hash)throw new Error('History sidecar changed');
   }else if(MEMORY_FILE.test(file.name))memoryFile(file,bytes,selected.ids,config.workspaceId,plan.activity.memoryLinks,plan.causalIds);
   else validateFile(file,bytes,archive,selected.ids,selected.checkpoints,validation);
   if(!copied.has(file.hash)){await writeNew(objects,objectsIdentity,file.hash,bytes,native);copied.add(file.hash);}
  }
  await writeNew(backup,backupIdentity,'archive.json',plan.archiveBytes,native);
  const journal:Journal={version:1,workspaceId:config.workspaceId,root:config.directory,rootIdentity,
   backup,backupIdentity,policyHash:policyHash(config),sessions:ids,files:plan.files,catalog:plan.catalog,archiveHash:hash(plan.archiveBytes)};
  const checksum=hash(JSON.stringify(journal)),journalBytes=Buffer.from(JSON.stringify({data:journal,sha256:checksum}));
  if(journalBytes.length>32*1024*1024)throw new Error('Deletion journal exceeds its size limit');
  await writeNew(backup,backupIdentity,'journal.json',journalBytes,native);
  // Verify the published backup in its final location before touching history.
  await loadBackup(config,backup,rootIdentity);
  const marker=Buffer.from(JSON.stringify({version:1,backup,checksum}));
  await check();await ensurePolicy();
  try{
   await writeNew(config.directory,rootIdentity,PENDING,marker,native);
   if(plan.catalog){
    await check();await ensurePolicy();const loc=fileLocation(config.directory,plan.catalog.name);
    await unlinkVerified(loc.directory,await directoryIdentity(loc.directory),loc.name,plan.catalog.hash,plan.catalog.size,undefined,native);
   }
   for(const file of [...plan.files].sort((a,b)=>Number(MEMORY_FILE.test(b.name))-Number(MEMORY_FILE.test(a.name)))){
    await check();await ensurePolicy();
    const loc=fileLocation(config.directory,file.name);
    const identity=await fileDirectoryIdentity(loc.directory,config.directory,rootIdentity);
    const after=plan.replacements.get(file.name);
    if(after&&hash(after)===file.hash)continue;
    await unlinkVerified(loc.directory,identity,loc.name,file.hash,file.size,undefined,native);
    if(after)await writeNew(loc.directory,identity,loc.name,after,native);
   }
   await check();await ensurePolicy();
   await unlinkVerified(config.directory,rootIdentity,PENDING,hash(marker),marker.length,undefined,native);
  }catch(error){throw new Error('History deletion interrupted; use storage-delete-restore with the retained backup: '+String(error));}
  return {...result,deleted:true};
 },cancelled);
}

function identityValid(value:unknown):value is Identity{
 return obj(value)&&Object.keys(value).sort().join(',')==='dev,ino'&&typeof value.dev==='string'&&typeof value.ino==='string'&&
  /^\d{1,30}$/.test(value.dev)&&/^\d{1,30}$/.test(value.ino)&&BigInt(value.ino)>0n;
}
function entryValid(value:unknown):value is FileEntry{
 return obj(value)&&Object.keys(value).sort().join(',')==='hash,name,size'&&typeof value.name==='string'&&
  typeof value.hash==='string'&&HASH.test(value.hash)&&Number.isSafeInteger(value.size)&&Number(value.size)>=0&&Number(value.size)<=32*1024*1024;
}
async function loadBackup(config:InspectionConfig,backup:string,rootIdentity:Identity){
 external(config.directory,backup);
 const backupIdentity=await directoryIdentity(backup),bytes=await readCompactionFile(backup,'journal.json');
 const wrapper:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
 if(!obj(wrapper)||Object.keys(wrapper).sort().join(',')!=='data,sha256'||!obj(wrapper.data)||typeof wrapper.sha256!=='string'||
  !HASH.test(wrapper.sha256)||hash(JSON.stringify(wrapper.data))!==wrapper.sha256)throw new Error('Invalid deletion journal');
 const data=wrapper.data;
 // Older single-root hosts did not include the trusted single-root marker.
 // Accept their digest only when the current host independently establishes that context.
 const legacySingleRoot=config.singleRoot===true&&config.rootPrefixes.length===0&&data.policyHash===legacyPolicyHash(config);
 if(Object.keys(data).sort().join(',')!=='archiveHash,backup,backupIdentity,catalog,files,policyHash,root,rootIdentity,sessions,version,workspaceId'&&
  Object.keys(data).sort().join(',')!=='archiveHash,backup,backupIdentity,files,policyHash,root,rootIdentity,sessions,version,workspaceId')
  throw new Error('Invalid deletion journal fields');
 if(data.version!==1||data.workspaceId!==config.workspaceId||data.root!==config.directory||data.backup!==backup||
  !identityValid(data.rootIdentity)||!sameId(data.rootIdentity,rootIdentity)||!identityValid(data.backupIdentity)||
  !sameId(data.backupIdentity,backupIdentity)||data.policyHash!==policyHash(config)&&!legacySingleRoot||
  typeof data.archiveHash!=='string'||!HASH.test(data.archiveHash)||!Array.isArray(data.sessions)||
  !Array.isArray(data.files)||data.files.length>100000||data.files.some(file=>!entryValid(file))||
  data.catalog!==undefined&&(!entryValid(data.catalog)||data.catalog.name!=='catalog-v1/state.json'))
  throw new Error('Deletion journal does not match this store or policy');
 const journal=data as unknown as Journal,ids=sessionsChecked(journal.sessions);
 if(journal.files.reduce((sum,file)=>sum+file.size,0)>64*1024*1024)throw new Error('Deletion metadata exceeds its size limit');
 if(JSON.stringify(ids)!==JSON.stringify(journal.sessions)||new Set(journal.files.map(file=>file.name.toLowerCase())).size!==journal.files.length)
  throw new Error('Invalid deletion journal selection');
 const archiveBytes=await readCompactionFile(backup,'archive.json');
 if(hash(archiveBytes)!==journal.archiveHash)throw new Error('Deletion archive integrity failed');
 // The old policy rejected ambiguous root-shaped names. Reapply it before
 // accepting a legacy digest, then validate against the current policy below.
 if(legacySingleRoot)inspectHistoryArchive(archiveBytes,{...config,singleRoot:false},config.workspaceId);
 const archive=inspectHistoryArchive(archiveBytes,config,config.workspaceId).archive,selected=idsFromArchive(archive);
 if([...selected.ids].sort().join(',')!==ids.join(','))throw new Error('Deletion archive selection changed');
 requiredFiles(archive,journal.files);
 const objects=path.join(backup,'objects');await directoryIdentity(objects);
 const contents=new Map<string,Buffer>(),objectsByHash=new Map<string,Buffer>(),notes:unknown[]=[],memoryEntries:FileEntry[]=[];
 const verificationBytes=new Map<string,Buffer>();
 const activityBytes=new Map<string,Buffer>();
 const causalReports:StoredCausalResult[]=[];
 const genericReports:GenericAgentReport[]=[];
 let diagnosticBytes:Buffer|undefined;
 const validation=validationFor(config);
 for(const file of journal.files){
  let content=objectsByHash.get(file.hash);
  if(!content){content=await readCompactionFile(objects,file.hash,file.size);objectsByHash.set(file.hash,content);}
  if(isDeletionActivityFile(file.name)){
   if(content.length!==file.size||hash(content)!==file.hash)throw new Error('Invalid backed-up activity sidecar');
   activityBytes.set(file.name,content);
  }else if(file.name===DELETION_DIAGNOSTIC_FILE){
   if(content.length!==file.size||hash(content)!==file.hash)throw new Error('Invalid backed-up diagnostic sidecar');
   diagnosticBytes=content;
  }else if(isDeletionVerificationFile(file.name)){
   if(content.length!==file.size||hash(content)!==file.hash)throw new Error('Invalid backed-up verification sidecar');
   verificationBytes.set(file.name,content);
  }else if(isDeletionGenericFile(file.name)){
   if(content.length!==file.size||hash(content)!==file.hash)throw new Error('Invalid backed-up generic report');
   const report=deletionGenericReport(file.name,content,config.workspaceId);
   if(!report.evidence||!selected.ids.has(report.evidence.sessionId))throw new Error('Unrelated backed-up generic report');
   genericReports.push(report);
  }else if(isDeletionCausalFile(file.name)){
   if(content.length!==file.size||hash(content)!==file.hash)throw new Error('Invalid backed-up causal report');
   const report=deletionCausalReport(file.name,content,config.workspaceId);
   if(!selected.ids.has(report.sessionId))throw new Error('Unrelated backed-up causal report');
   causalReports.push(report);
  }else if(MEMORY_FILE.test(file.name))memoryEntries.push(file);
  else validateFile(file,content,archive,selected.ids,selected.checkpoints,validation);
  contents.set(file.name,content);
 }
 const verification=planDeletionVerification(verificationBytes,archiveBytes,config);
 validateDeletionGeneric(genericReports,archiveBytes,config);
 if(verificationBytes.size&&!verification.runIds.length)throw new Error('Unrelated backed-up verification sidecar');
 const diagnostics=await planDeletionDiagnostics(diagnosticBytes,archiveBytes,config);
 if(diagnosticBytes&&!diagnostics.observationIds.length)throw new Error('Unrelated backed-up diagnostic sidecar');
 const activity=await planDeletionActivity(activityBytes,archiveBytes,config);
 if(activityBytes.size!==activity.after.size)throw new Error('Unrelated backed-up activity sidecar');
 const causalIds=new Set(causalReports.map(report=>report.id));
 for(const file of memoryEntries)notes.push(memoryFile(file,contents.get(file.name)!,selected.ids,config.workspaceId,activity.memoryLinks,causalIds));
 validateSelectedMemory(notes,archiveBytes,config);
 validateDeletionCausal(causalReports,notes.filter(note=>obj(note)&&obj(note.evidence)&&note.evidence.kind==='causal'),
  verificationBytes,verification.runIds,archiveBytes,config);
 const replacements=new Map(verification.after);
 if(diagnostics.after)replacements.set(DELETION_DIAGNOSTIC_FILE,diagnostics.after);
 for(const [name,bytes] of activity.after)replacements.set(name,bytes);
 return {journal,checksum:wrapper.sha256,archive,contents,verification,diagnostics,activity,replacements,causalIds,
  genericObservationIds:genericReports.map(report=>report.observationId).sort()};
}

/** Restore a retained backup or roll back an interrupted deletion, without overwriting changed files. */
export async function restoreDeletedHistory(config:InspectionConfig,backup:string,confirmation?:string,
 ensurePolicy:()=>Promise<void>=async()=>{},cancelled:()=>boolean=()=>false){
 external(config.directory,backup);
 if(confirmation!==undefined&&!HASH.test(confirmation))throw new Error('Invalid deletion recovery confirmation');
 return locked(config,true,async(check,_store,native,rootIdentity)=>{
  await ensurePolicy();
  await assertNoRemovalStages(config.directory);
  const {journal,checksum,archive,contents,verification,diagnostics,activity,replacements,causalIds,genericObservationIds}=await loadBackup(config,backup,rootIdentity);
  const markerBytes=Buffer.from(JSON.stringify({version:1,backup,checksum}));
  const markerState=await inspectPublication(config.directory,rootIdentity,PENDING,hash(markerBytes),markerBytes.length);
  const states=new Map<string,Publication>(),versions=new Map<string,'before'|'after'>();
  for(const file of journal.files){
   await check();const loc=fileLocation(config.directory,file.name);
   const identity=await fileDirectoryIdentity(loc.directory,config.directory,rootIdentity),after=replacements.get(file.name);
   let state:Publication;
   try{state=await inspectPublication(loc.directory,identity,loc.name,file.hash,file.size);versions.set(file.name,'before');}
   catch(error){
    if(!after||hash(after)===file.hash)throw error;
    try{state=await inspectPublication(loc.directory,identity,loc.name,hash(after),after.length);}
    catch{throw error;}
    versions.set(file.name,'after');
   }
   if(after&&!state.present&&!markerState.present)throw new Error('History sidecar is missing without a pending deletion');
   states.set(file.name,state);
  }
  const contentDir=path.join(config.directory,'content'),contentIdentity=await directoryIdentity(contentDir);
  const blobs=new Map<string,{state:Publication;size:number}>();
  for(const [id,encoded] of Object.entries(archive.contents)){
   await check();const bytes=Buffer.from(encoded,'base64');
   const state=await inspectPublication(contentDir,contentIdentity,id,id,bytes.length);
   blobs.set(id,{state,size:bytes.length});
   if(hash(bytes)!==id)throw new Error('History recovery content integrity failed');
  }
  const token=hash(JSON.stringify(['history-session-delete-restore-v1',checksum,rootIdentity,[...states],[...versions],[...blobs],markerState,policyHash(config)]));
  const result={sessions:journal.sessions,files:[...states].filter(([name,state])=>!state.present||versions.get(name)==='after').length,
   memoryNotes:journal.files.flatMap(file=>{const match=MEMORY_FILE.exec(file.name);return match?[match[1]!]:[];}),
   verificationRuns:verification.runIds,causalReports:[...causalIds].sort(),diagnosticObservations:diagnostics.observationIds,
   taskRuns:activity.taskRunIds,terminalRuns:activity.terminalRunIds,debugObservations:activity.debugObservationIds,genericObservations:genericObservationIds,
   contentFiles:[...blobs.values()].filter(({state})=>!state.present).length,backup,confirmation:token};
  if(confirmation===undefined)return result;
  if(token!==confirmation)throw new Error('History recovery preview changed');
  await check();await ensurePolicy();
  try{
   await clearPublication(config.directory,rootIdentity,PENDING,hash(markerBytes),markerBytes.length,markerState,native);
   if(!markerState.present)await writeNew(config.directory,rootIdentity,PENDING,markerBytes,native);
   for(const [id,{state,size}] of blobs){
    await check();await clearPublication(contentDir,contentIdentity,id,id,size,state,native);
    if(!state.present){await ensurePolicy();await writeNew(contentDir,contentIdentity,id,Buffer.from(archive.contents[id]!,'base64'),native);}
   }
   // Restore content first and the session metadata last. Existing identical files are retained.
   const rank=(name:string)=>MEMORY_FILE.test(name)?2:name.startsWith('session-')?1:0;
   const ordered=[...journal.files].sort((a,b)=>rank(a.name)-rank(b.name));
   for(const file of ordered){
    const state=states.get(file.name)!,loc=fileLocation(config.directory,file.name);
    const identity=await fileDirectoryIdentity(loc.directory,config.directory,rootIdentity);
    const after=replacements.get(file.name),isAfter=versions.get(file.name)==='after';
    const currentHash=isAfter&&after?hash(after):file.hash,currentSize=isAfter&&after?after.length:file.size;
    await check();await clearPublication(loc.directory,identity,loc.name,currentHash,currentSize,state,native);
    if(state.present&&!isAfter)continue;
    if(state.present&&isAfter)await unlinkVerified(loc.directory,identity,loc.name,currentHash,currentSize,undefined,native);
    await ensurePolicy();await writeNew(loc.directory,identity,loc.name,contents.get(file.name)!,native);
   }
   // Verify every restored endpoint before reopening the store.
   for(const file of journal.files){
    await check();const loc=fileLocation(config.directory,file.name);
    const state=await inspectPublication(loc.directory,await fileDirectoryIdentity(loc.directory,config.directory,rootIdentity),loc.name,file.hash,file.size);
    if(!state.present||state.pending!=='none')throw new Error('Restored history changed');
   }
   for(const [id,{size}] of blobs){
    await check();const state=await inspectPublication(contentDir,contentIdentity,id,id,size);
    if(!state.present||state.pending!=='none')throw new Error('Restored content changed');
   }
   await check();await ensurePolicy();
   await unlinkVerified(config.directory,rootIdentity,PENDING,hash(markerBytes),markerBytes.length,undefined,native);
  }catch(error){throw new Error('History recovery interrupted; retry with the retained backup: '+String(error));}
  return {...result,restored:true};
 },cancelled);
}
