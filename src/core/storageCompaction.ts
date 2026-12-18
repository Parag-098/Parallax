import * as fs from 'fs/promises';
import { constants } from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';
import type { InspectionConfig } from './localInspection';
import { snapshotHash } from './store';
import { createHistoricalPathVisibility } from './historicalPathAccess';
import { assertStableStorageIdentity, sameStableStorageIdentity } from './storageIdentity';
import { prepareHistorySidecarArchive, inspectHistorySidecarArchive } from './historySidecarArchive';
import { GenericAgentEvidence, validateGenericAgentReport, verifyGenericAgentEvidenceBatch } from './genericAgentReports';
import { AgentActivityStore } from './agentActivity';
import { TaskActivityStore } from './taskActivity';
import { TerminalActivityStore } from './terminalActivity';
import { DiagnosticActivityStore } from './diagnosticActivity';
import { DebugActivityStore } from './debugActivity';
import { CodexToolActivityStore } from './codexToolActivity';
import { validateClaudeSessionBoundary } from './claudeSessionBoundaries';
import { validateClineTaskBoundary } from './clineTaskBoundaries';
import { validateCopilotSessionBoundary } from './copilotSessionBoundaries';
import { validateCursorSessionBoundary, validateGrokTerminalBoundary } from './cursorSessionBoundaries';
import { MAX_CAUSAL_REPORT_BYTES, validateStoredCausalResult } from './causalResults';
import { canonicalManifestFingerprint, summarizeVerificationEntries, VerificationEntry, VerificationHistoryLink } from './verification';
import { containsLikelySecret } from './secretDetection';
import { inspectHistoryArchive } from './historyArchive';
import { replayContentReferences } from './reconstruct';
import { compareRegressionReferences, regressionReferenceFingerprint } from './regressionInvestigation';
import { createCausalArchiveWorkBudget, validateArchivedCausalPlan } from './causalArchivePlan';
import type { RegressionInvestigation } from './regressionInvestigation';
import { assertManualTaskHistory, inspectManualTaskRecords, ManualTaskMaintenanceRow } from './manualTaskMaintenance';
import type { Checkpoint, HistoryEvent } from './model';
import type { HistoryStore } from './store';
import { validateNote } from './developmentMemory';

const HASH = /^[a-f0-9]{64}$/;
const MARKER = '.parallax-history-import-incomplete';
const MAX_FILE = 32 * 1024 * 1024;
const MAX_TOTAL = 512 * 1024 * 1024;
const digest = (bytes: Buffer | string): string => createHash('sha256').update(bytes).digest('hex');
const same = (a: string, b: string): boolean => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
/** Keep Linux mutations relative to the verified directory even if its path is replaced. */
async function withCompactionDirectory<T>(directory:string,identity:{dev:bigint;ino:bigint},
 action:(base:string)=>Promise<T>):Promise<T>{
 if(process.platform!=='linux')return action(directory);
 const handle=await fs.open(directory,constants.O_RDONLY|(constants.O_DIRECTORY??0)|(constants.O_NOFOLLOW??0));
 try{
  const stat=await handle.stat({bigint:true});
  const base='/proc/self/fd/'+handle.fd;
  if(!stat.isDirectory()||!sameStableStorageIdentity(stat,identity)||!same(await fs.realpath(base),directory))
   throw new Error('Compaction directory changed');
  return await action(base);
 }finally{await handle.close();}
}
async function boundedNames(directory:string,limit:number):Promise<string[]>{
 const names:string[]=[];
 const entries=await fs.opendir(directory);
 for await(const entry of entries){
  if(names.length>=limit)throw new Error('Storage entry limit exceeded');
  names.push(entry.name);
 }
 return names;
}
export type StorageInventoryEntry = { name: string; hash: string; size: number };
type Entry = StorageInventoryEntry;
type Plan = { entries: Entry[]; omitted: Entry[]; confirmation: string };
const KINDS = new Set(['create','modify','delete','rename','save','checkpoint','session-start','session-end',
 'workspace-baseline','git-commit','git-checkout','git-head','snapshot']);
const object = (value: unknown): value is Record<string, unknown> =>
 !!value && typeof value === 'object' && !Array.isArray(value);
const id = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{1,128}$/.test(value);
const time = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) &&
 value >= 0 && value <= 8_640_000_000_000_000;
function validateCatalog(value: unknown): void {
 if (!object(value) || Object.keys(value).some(k => !['schemaVersion','fingerprint','sessions','checkpoints'].includes(k)) ||
     value.schemaVersion !== 1 || typeof value.fingerprint !== 'string' || !HASH.test(value.fingerprint))
  throw new Error('Invalid catalog');
 for (const bucket of [value.sessions, value.checkpoints]) {
  if (!object(bucket) || Object.keys(bucket).some(k => !['complete','overflow','cursor','sourceStamp','rows'].includes(k)) ||
      typeof bucket.complete !== 'boolean' || typeof bucket.overflow !== 'boolean' ||
      (bucket.cursor !== undefined && (typeof bucket.cursor !== 'string' ||
       !/^(?:session|checkpoint)-[\w-]{1,128}\.json$/.test(bucket.cursor))) ||
      (bucket.sourceStamp !== undefined && (typeof bucket.sourceStamp !== 'string' ||
       !/^(?:\d+:\d+|names-v1:\d+:[a-f0-9]{64})$/.test(bucket.sourceStamp))) ||
      !Array.isArray(bucket.rows) || bucket.rows.length > 1000)
   throw new Error('Invalid catalog');
  for (const row of bucket.rows) if (!object(row) || Object.keys(row).some(k => !['id','timestamp'].includes(k)) ||
    !id(row.id) || !time(row.timestamp)) throw new Error('Invalid catalog row');
 }
 if (digest(JSON.stringify({schemaVersion:value.schemaVersion,sessions:value.sessions,checkpoints:value.checkpoints})) !== value.fingerprint)
  throw new Error('Invalid catalog fingerprint');
}

export async function readCompactionFile(root: string, name: string, maxBytes=MAX_FILE): Promise<Buffer> {
 if(!name||name.includes('\\')||name.includes('\0')||path.isAbsolute(name)||
  name.split('/').some(part=>!part||part==='.'||part==='..'))throw new Error('Unsafe storage entry name');
 const file = path.join(root, ...name.split('/'));
 const parent=path.dirname(file),parentInfo=await fs.lstat(parent,{bigint:true});
 assertStableStorageIdentity(parentInfo);
 const checkParent=async()=>{
  const current=await fs.lstat(parent,{bigint:true});
  if(!current.isDirectory()||current.isSymbolicLink()||!sameStableStorageIdentity(current,parentInfo)||
   !same(await fs.realpath(parent),parent))throw new Error('Unsafe storage directory');
 };
 await checkParent();
 const before = await fs.lstat(file,{bigint:true});
 assertStableStorageIdentity(before);
 if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1n || before.size > BigInt(maxBytes))
  throw new Error('Unsafe or oversized storage entry');
 const handle = await fs.open(file, constants.O_RDONLY | (process.platform !== 'win32' ? constants.O_NOFOLLOW ?? 0 : 0));
 try {
  const opened = await handle.stat({bigint:true});
  const located=await fs.lstat(file,{bigint:true});
  await checkParent();
  if (!opened.isFile() || opened.nlink!==1n || opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size)
   throw new Error('Storage entry changed');
  if(!located.isFile()||located.isSymbolicLink()||!sameStableStorageIdentity(opened,located)||
   !same(await fs.realpath(file),file)||process.platform==='linux'&&!same(await fs.realpath('/proc/self/fd/'+handle.fd),file))
   throw new Error('Storage entry changed');
  const bytes = Buffer.alloc(Number(opened.size));
  let offset = 0;
  while (offset < bytes.length) {
   const read = await handle.read(bytes, offset, bytes.length - offset, offset);
   if (!read.bytesRead) throw new Error('Storage entry changed');
   offset += read.bytesRead;
  }
  const after = await handle.stat({bigint:true});
  await checkParent();
  if (after.size !== opened.size || after.mtimeNs !== opened.mtimeNs || after.ctimeNs !== opened.ctimeNs)
   throw new Error('Storage entry changed');
  return bytes;
 } finally { await handle.close(); }
}
const readFile = readCompactionFile;

/** Copy-only compaction for a closed, file-history-only store. Unknown domains fail closed. */
async function plan(config: InspectionConfig, output: string, cancelled: () => boolean, outputCreated = false,
 maintenanceCheck?:()=>Promise<void>, copySidecars=false, sidecarWriter?:HistoryStore,catalogLocked=false,
 deletionMemoryValidation=false): Promise<Plan & { references:Set<string>; parentIdentity:{dev:bigint;ino:bigint} }> {
 const root = config.directory;
 if (!path.isAbsolute(root) || !HASH.test(config.workspaceId) || !path.isAbsolute(output) ||
     !same(path.resolve(output), output) || !same(await fs.realpath(root), root))
  throw new Error('Invalid compaction location');
 const rootInfo = await fs.lstat(root,{bigint:true}), parent = path.dirname(output), parentInfo = await fs.lstat(parent,{bigint:true});
 assertStableStorageIdentity(rootInfo);assertStableStorageIdentity(parentInfo);
 const relative = path.relative(root, output);
 if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink() || !parentInfo.isDirectory() || parentInfo.isSymbolicLink() ||
     !same(await fs.realpath(parent), parent) || !relative ||
     (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative)))
  throw new Error('Destination must be outside the source store');
 try { await fs.lstat(output); if (!outputCreated) throw new Error('Destination already exists'); }
 catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
 const check = () => { if (cancelled()) throw new Error('Compaction cancelled'); };
 const entries: Entry[] = [], blobs: Entry[] = [], references = new Set<string>(), sessions = new Set<string>();
 const checkpointSessions: string[] = [];
 const ranges = new Map<string, {first:number; last:number; firstKind:string; lastKind:string}>();
 const snapshotPositions = new Map<string, Set<number>>();
 const checkpointPositions: {session:string; sequence:number}[] = [];
 const manualCheckpoints=new Map<string,Checkpoint>(),manualCheckpointEvents=new Map<string,HistoryEvent>();
 let manualTasks:ManualTaskMaintenanceRow[]=[];
 const sessionTimes = new Map<string, number>(), checkpointTimes = new Map<string, number>();
 let catalog: Record<string, unknown> | undefined;
 const visible = createHistoricalPathVisibility(config.patterns, config.rootPrefixes);
 const checkPath = (value: unknown) => {
  if (value !== undefined && (typeof value !== 'string' || !visible(value) ||
      (!config.rootPrefixes.length && config.singleRoot!==true && /^@[a-f0-9]{12}\//i.test(value))))
   throw new Error('History contains excluded or invalid paths');
 };
 let total = 0;
 const sidecarRequired=new Set<string>();
 const add = async (name: string, blob = false, maxBytes=MAX_FILE): Promise<Buffer> => {
  check();
  if (entries.length + blobs.length >= 100000) throw new Error('Storage entry limit exceeded');
  const bytes = await readFile(root, name,maxBytes);
  if ((total += bytes.length) > MAX_TOTAL) throw new Error('Storage size limit exceeded');
  const hash = digest(bytes);
  if (blob && hash !== name.slice('content/'.length)) throw new Error('Content integrity check failed');
  (blob ? blobs : entries).push({ name, hash, size: bytes.length });
  return bytes;
 };
 const inspect = (value: unknown, key = '', depth = 0): void => {
  if (depth > 64) throw new Error('Metadata nesting exceeds limit');
  if (typeof value === 'string') {
   // Retain every hash-shaped value, including references in older metadata.
   for (const match of value.match(/[a-f0-9]{64}/g) ?? []) references.add(match);
  } else if (Array.isArray(value)) {
   for (const item of value) inspect(item, key, depth + 1);
  } else if (value && typeof value === 'object') {
   for (const [k, v] of Object.entries(value)) {
    if (k === 'files' && v && typeof v === 'object' && !Array.isArray(v))
     for (const hash of Object.values(v)) {
      if (typeof hash !== 'string' || !HASH.test(hash)) throw new Error('Invalid snapshot reference');
      references.add(hash);
     }
    if ((k === 'contentHash' || k === 'previousHash') && (typeof v !== 'string' || !HASH.test(v)))
     throw new Error('Invalid content reference');
    inspect(v, k, depth + 1);
   }
  }
 };
 const json = (bytes: Buffer): unknown => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown;
 const names = await boundedNames(root,100000);
 if (names.length > 100000) throw new Error('Storage entry limit exceeded');
 // Archive preparation reads the schema through the history store. Reject
 // links and oversized schema files before allowing that access.
 if(names.includes('schema.json')){
  const schema:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readFile(root,'schema.json',4096)));
  if(!object(schema)||typeof schema.version!=='number'||![1,2].includes(schema.version))throw new Error('Unsupported storage schema');
 }
 // Sidecar copies are admitted only when the portable archive validator can
 // establish every relationship without omitting any record. In-place
 // maintenance additionally requires the matching sidecar writer leases.
 const sidecarNames:string[]=names.filter(name=>name==='verification'||name==='memory-v1');
 let sidecarData=false;
 if(sidecarWriter){
  await maintenanceCheck?.();
  for(const dir of sidecarNames){
   const lock=dir==='verification'?'verification-v1.jsonl.lock':'.write-lock';
   if((await boundedNames(path.join(root,dir),10000)).some(name=>name!==lock))sidecarData=true;
  }
 }
 if(copySidecars&&sidecarNames.length&&(!sidecarWriter||sidecarData)){
  const prepared=await prepareHistorySidecarArchive(config,{verification:true,memory:!deletionMemoryValidation,verificationEvidence:true,
   causal:names.includes('causal-results-v1'),taskEvidence:!deletionMemoryValidation&&names.includes('black-box')},cancelled,!sidecarWriter,sidecarWriter);
  const envelope=JSON.parse(prepared.bytes.toString('utf8')) as {verification:{entries:unknown[];links:unknown[];evidence:unknown[]}|null;memory:unknown[]|null;omitted:{verification:number;memory:number}};
  inspectHistorySidecarArchive(prepared.bytes,config,config.workspaceId);
  if(envelope.omitted.verification||envelope.omitted.memory)throw new Error('Sidecar records cannot be copied without loss');
  const canonical=(rows:unknown[])=>rows.map(row=>JSON.stringify(row)).join('\n')+(rows.length?'\n':'');
  let memoryCount=0;const present=new Set<string>();
  for(const dir of sidecarNames){
   const full=path.join(root,dir),info=await fs.lstat(full,{bigint:true});assertStableStorageIdentity(info);
   if(!info.isDirectory()||info.isSymbolicLink()||!same(await fs.realpath(full),full))throw new Error('Unsafe sidecar directory');
   const children=await boundedNames(full,10000);
   for(const child of children){
    if(sidecarWriter&&child===(dir==='verification'?'verification-v1.jsonl.lock':'.write-lock')){
     await maintenanceCheck?.();continue;
    }
    const allowed=dir==='memory-v1'?/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.json$/.test(child):
     ['verification-v1.jsonl','verification-history-links-v1.jsonl','verification-evidence-v1.jsonl'].includes(child);
    if(!allowed)throw new Error('Unsupported sidecar entry or active writer');
    const bytes=await add(dir+'/'+child),text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
    present.add(dir+'/'+child);if(dir==='memory-v1')memoryCount++;
    const rows=dir==='memory-v1'?[JSON.parse(text) as unknown]:text.split('\n').filter(Boolean).map(line=>JSON.parse(line) as unknown);
    const expected=dir==='memory-v1'?envelope.memory??[]:
     child==='verification-v1.jsonl'?envelope.verification?.entries??[]:
     child==='verification-history-links-v1.jsonl'?envelope.verification?.links??[]:envelope.verification?.evidence??[];
    if(dir==='memory-v1'&&deletionMemoryValidation){
     // The deletion planner validates selected references against its locked
     // activity and history inventory before publishing any mutation.
     const note=validateNote(rows[0],config.workspaceId,child.slice(0,-5));
     if(JSON.stringify(note)!==text)throw new Error('Noncanonical memory note');
    }else if(dir==='memory-v1'?JSON.stringify(rows[0])!==text||!expected.some(row=>object(row)&&row.id+'.json'===child&&JSON.stringify(row)===text):
     canonical(rows)!==text||canonical(rows)!==canonical(expected))
     throw new Error('Sidecar contains unvalidated or changed records');
    for(const row of rows){
     inspect(row);
     if(dir==='memory-v1'&&object(row)&&object(row.evidence)&&object(row.evidence.file)&&
      typeof row.evidence.file.contentHash==='string')sidecarRequired.add(row.evidence.file.contentHash);
    }
   }
   const after=await fs.lstat(full,{bigint:true});
   if(after.dev!==info.dev||after.ino!==info.ino||!after.isDirectory()||after.isSymbolicLink())throw new Error('Sidecar directory changed');
  }
  if(!deletionMemoryValidation&&memoryCount!==(envelope.memory?.length??0)||
   (envelope.verification?.entries.length&&!present.has('verification/verification-v1.jsonl'))||
   (envelope.verification?.links.length&&!present.has('verification/verification-history-links-v1.jsonl'))||
   (envelope.verification?.evidence.length&&!present.has('verification/verification-evidence-v1.jsonl')))
   throw new Error('Sidecar records changed during inspection');
 }
 // Generic reports occupy fixed immutable slots, with replacement serialized
 // by the generic writer lock. Preserve slot names and exact bytes.
 if(copySidecars&&names.includes('generic-agent-reports-v1')){
  const dir=path.join(root,'generic-agent-reports-v1'),info=await fs.lstat(dir,{bigint:true});
  assertStableStorageIdentity(info);
  if(!info.isDirectory()||info.isSymbolicLink()||!same(await fs.realpath(dir),dir))throw new Error('Unsafe generic report directory');
  const children=await boundedNames(dir,2001),ids=new Set<string>(),evidence:GenericAgentEvidence[]=[];
  for(const child of children.sort()){
   if(child==='.write-lock'&&sidecarWriter){await maintenanceCheck?.();continue;}
   if(!/^(?:0|[1-9][0-9]{0,3})\.json$/.test(child)||Number(child.slice(0,-5))>=2000)
    throw new Error('Unsupported generic report entry or active writer');
   const bytes=await add('generic-agent-reports-v1/'+child,false,1024);
   const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes),row:unknown=JSON.parse(text);
   validateGenericAgentReport(row,config.workspaceId);
   if(JSON.stringify(row)!==text||ids.has(row.observationId))throw new Error('Invalid or duplicate generic report');
   ids.add(row.observationId);
   if(row.evidence)evidence.push(row.evidence);
   inspect(row);
  }
  if((await verifyGenericAgentEvidenceBatch(config,evidence,cancelled)).some(valid=>!valid))
   throw new Error('Generic report evidence is unavailable or excluded');
  const after=await fs.lstat(dir,{bigint:true});
  if(!after.isDirectory()||after.isSymbolicLink()||!sameStableStorageIdentity(after,info))
   throw new Error('Generic report directory changed');
 }
 for(const [name,validate] of [
  ['cline-task-boundaries-v1',validateClineTaskBoundary],
  ['copilot-session-boundaries-v1',validateCopilotSessionBoundary],
  ['cursor-session-boundaries-v1',validateCursorSessionBoundary],['grok-terminal-session-boundaries-v1',validateGrokTerminalBoundary]
 ] as const){
  if(!copySidecars||!names.includes(name))continue;
  const dir=path.join(root,name),info=await fs.lstat(dir,{bigint:true});
  assertStableStorageIdentity(info);
  if(!info.isDirectory()||info.isSymbolicLink()||!same(await fs.realpath(dir),dir))throw new Error('Unsafe agent boundary directory');
  const children=await boundedNames(dir,2001),ids=new Set<string>();
  for(const child of children.sort()){
   if(child==='.write-lock'&&sidecarWriter){await maintenanceCheck?.();continue;}
   if(!/^(?:0|[1-9][0-9]{0,3})\.json$/.test(child)||Number(child.slice(0,-5))>=2000)
    throw new Error('Unsupported agent boundary entry or active writer');
   const bytes=await add(name+'/'+child,false,1024);
   const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes),row:unknown=JSON.parse(text);
   validate(row,config.workspaceId);
   if(!object(row)||typeof row.observationId!=='string'||JSON.stringify(row)!==text||ids.has(row.observationId))throw new Error('Invalid or duplicate agent boundary');
   ids.add(row.observationId);inspect(row);
  }
  const after=await fs.lstat(dir,{bigint:true});
  if(!after.isDirectory()||after.isSymbolicLink()||!sameStableStorageIdentity(after,info))
   throw new Error('Agent boundary directory changed');
 }
 // Causal results are advisory records. Preserve only complete, canonical
 // reports whose verification endpoints remain linked to retained history.
 if(copySidecars&&names.includes('causal-results-v1')){
  const name='causal-results-v1',dir=path.join(root,name),info=await fs.lstat(dir,{bigint:true});
  assertStableStorageIdentity(info);
  if(!info.isDirectory()||info.isSymbolicLink()||!same(await fs.realpath(dir),dir))throw new Error('Unsafe causal result directory');
  const children=(await boundedNames(dir,33)).sort().filter(child=>{
   if(child==='.write-lock'&&sidecarWriter){return false;}return true;
  });
  if(sidecarWriter)await maintenanceCheck?.();
  if(children.length>32)throw new Error('Causal result limit exceeded');
  if(children.length){
   if(!names.includes('verification'))throw new Error('Causal results require linked verification');
   const prepared=await prepareHistorySidecarArchive(config,{verification:true,memory:false},cancelled,!sidecarWriter,sidecarWriter);
   inspectHistorySidecarArchive(prepared.bytes,config,config.workspaceId);
   const envelope=JSON.parse(prepared.bytes.toString('utf8')) as {history:unknown;verification:{entries:VerificationEntry[];links:VerificationHistoryLink[]};omitted:{verification:number}};
   if(envelope.omitted.verification)throw new Error('Causal verification cannot be retained completely');
   const archive=inspectHistoryArchive(Buffer.from(JSON.stringify(envelope.history)),config,config.workspaceId).archive;
   const sessions=new Map(archive.sessions.map(session=>[session.session.id,session]));
   const planBudget=createCausalArchiveWorkBudget();
   const runs=new Map(summarizeVerificationEntries(envelope.verification.entries).map(run=>[run.runId,run]));
   const links=envelope.verification.links,ids=new Set<string>();
   for(const child of children){
    const match=/^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\.json$/.exec(child);
    if(!match)throw new Error('Unsupported causal result entry or active writer');
    const bytes=await add(name+'/'+child,false,MAX_CAUSAL_REPORT_BYTES),text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    const report=validateStoredCausalResult(JSON.parse(text) as unknown,config.workspaceId,match[1]!);
    if(JSON.stringify(report)!==text||ids.has(report.id))throw new Error('Invalid or duplicate causal result');
    ids.add(report.id);
    const good=runs.get(report.passingRunId),bad=runs.get(report.failingRunId);
    const linked=(run:typeof good)=>{
     if(!run||run.sessionId!==report.sessionId||run.stateRelation!=='exact'||!run.before.complete||!run.after?.complete||
      run.before.omitted||run.after.omitted||run.before.fingerprint!==run.after.fingerprint)return undefined;
     const before=links.find(link=>link.runId===run.runId&&link.phase==='before');
     const after=links.find(link=>link.runId===run.runId&&link.phase==='after');
     return before&&after&&before.rootCount===1&&after.rootCount===1&&before.sessionId===report.sessionId&&
      after.sessionId===report.sessionId&&before.fingerprint===run.before.fingerprint&&after.fingerprint===run.after.fingerprint&&
      before.sequence<=after.sequence?after:undefined;
    };
    const a=linked(good),b=linked(bad);
    if(!good||!bad||!a||!b||good.runId===bad.runId||good.status!=='passed-same-endpoints'||
     bad.status!=='failed'||good.profileId!==bad.profileId||!good.profileFingerprint||good.profileFingerprint!==bad.profileFingerprint||
     good.endedAt===undefined||good.endedAt>bad.startedAt||a.sequence>b.sequence||
     report.unitPlan?.units.some(unit=>!visible(unit.path)||containsLikelySecret(unit.path)||containsLikelySecret(unit.label)))
      throw new Error('Unlinked or excluded causal result');
    const session=sessions.get(report.sessionId);
    if(!session||a.sequence<session.baseline.sequence||b.sequence<session.baseline.sequence)throw new Error('Causal history is unavailable');
    const replay=(sequence:number)=>replayContentReferences(session.events,sequence,session.baseline.files,session.baseline.sequence);
    for(const link of [links.find(l=>l.runId===good.runId&&l.phase==='before'),links.find(l=>l.runId===bad.runId&&l.phase==='before')]){
     if(!link||link.sequence<session.baseline.sequence||canonicalManifestFingerprint(Object.fromEntries(replay(link.sequence)))!==link.fingerprint)
      throw new Error('Causal verification does not match history');
    }
    const before=replay(a.sequence),after=replay(b.sequence);
    if(before.size!==good.after!.files||after.size!==bad.after!.files||
     canonicalManifestFingerprint(Object.fromEntries(before))!==a.fingerprint||canonicalManifestFingerprint(Object.fromEntries(after))!==b.fingerprint||
     [...before.keys(),...after.keys()].some(file=>/^@[a-f0-9]{12}\//i.test(file)))throw new Error('Causal endpoints do not match history');
    const {changes,excludedChanges}=compareRegressionReferences(config.workspaceId,report.sessionId,a.sequence,b.sequence,before,after,config.patterns);
    if(excludedChanges||!changes.length||regressionReferenceFingerprint(good.runId,bad.runId,a.fingerprint,b.fingerprint,changes,excludedChanges)!==report.fingerprint)
     throw new Error('Causal investigation does not match history');
    const investigation:RegressionInvestigation={schemaVersion:1,fingerprint:report.fingerprint,sessionId:report.sessionId,profileId:good.profileId,
     passingRunId:good.runId,failingRunId:bad.runId,passingSequence:a.sequence,failingSequence:b.sequence,profileMatch:'same',changes,excludedChanges};
    if(report.unitPlan&&!validateArchivedCausalPlan(report.unitPlan,investigation,archive.contents,planBudget))
     throw new Error('Causal plan cannot be verified within the maintenance budget');
    if(!report.unitPlan&&[...report.result.units,...report.result.observations.flatMap(row=>row.units)].some(id=>!changes.some(change=>change.id===id)))
     throw new Error('Unknown causal result change');
    inspect(report);
   }
  }
  const after=await fs.lstat(dir,{bigint:true});
  if(!after.isDirectory()||after.isSymbolicLink()||!sameStableStorageIdentity(after,info))throw new Error('Causal result directory changed');
 }
 if(copySidecars&&names.includes('black-box')){
  const directory=path.join(root,'black-box'),identity=await fs.lstat(directory,{bigint:true});
  assertStableStorageIdentity(identity);
  if(!identity.isDirectory()||identity.isSymbolicLink()||!same(await fs.realpath(directory),directory))
   throw new Error('Unsafe Black Box directory');
  const children=await boundedNames(directory,2100);
  const readers:Record<string,()=>Promise<unknown[]>>={
   'agent-observations-v1.jsonl':()=>new AgentActivityStore(directory,config.workspaceId).entries(),
   'task-events-v1.jsonl':()=>new TaskActivityStore(directory,config.workspaceId).entries(),
   'terminal-events-v1.jsonl':()=>new TerminalActivityStore(directory,config.workspaceId).entries(),
   'diagnostic-observations-v1.jsonl':()=>new DiagnosticActivityStore(directory,config.workspaceId).observations(),
   'debug-observations-v1.jsonl':()=>new DebugActivityStore(directory,config.workspaceId).observations(),
   'codex-tool-observations-v1.jsonl':()=>new CodexToolActivityStore(directory,config.workspaceId).observations(),
  };
  for(const child of children.sort()){
   check();
   if(child==='.claude-boundary-maintenance.lock'&&sidecarWriter){await maintenanceCheck?.();continue;}
   if(child.endsWith('.jsonl.lock')&&Object.prototype.hasOwnProperty.call(readers,child.slice(0,-5))&&sidecarWriter){
    await maintenanceCheck?.();continue;
   }
   const reader=Object.prototype.hasOwnProperty.call(readers,child)?readers[child]:undefined;
   if(reader){
    const bytes=await add('black-box/'+child,false,4*1024*1024);
    const rows=await reader();
    const canonical=rows.map(row=>JSON.stringify(row)).join('\n')+(rows.length?'\n':'');
    if(!bytes.equals(Buffer.from(canonical)))throw new Error('Black Box records changed or are noncanonical');
    for(const row of rows)inspect(row);
    continue;
   }
   const configNames:Record<string,string>={'codex-hook-config-v1.json':'codex','claude-hook-config-v1.json':'claude-code',
    'cline-hook-config-v1.json':'cline','copilot-hook-config-v1.json':'copilot-cli','cursor-hook-config-v1.json':'cursor',
    'grok-terminal-hook-config-v1.json':'grok-terminal'};
   const temporary=/^((?:codex|claude|cline|copilot|cursor|grok-terminal)-hook-config-v1\.json|agent-hook-control-v1\.json|codex-tool-control-v1\.json)\.[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.tmp$/.exec(child);
   if(temporary){
    const info=await fs.lstat(path.join(directory,child),{bigint:true}).catch(error=>{
     if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw error;
    });
    if(info&&(!info.isFile()||info.isSymbolicLink()||info.nlink!==1n||info.size>4096n))
     throw new Error('Unsafe Black Box configuration temporary file');
    continue;
   }
   if(Object.prototype.hasOwnProperty.call(configNames,child)||child==='agent-hook-control-v1.json'||child==='codex-tool-control-v1.json'){
    // Authorization and machine paths are local configuration and never copied.
    const value=json(await readFile(root,'black-box/'+child,4096));
    if(!object(value)||value.schemaVersion!==1||value.workspaceId!==config.workspaceId)
     throw new Error('Invalid Black Box configuration');
    if(child==='agent-hook-control-v1.json'||child==='codex-tool-control-v1.json'){
     if(Object.keys(value).sort().join(',')!=='enabled,schemaVersion,updatedAt,workspaceId'||
       value.enabled!==true||!time(value.updatedAt))throw new Error('Invalid Black Box control');
    }else if(Object.keys(value).sort().join(',')!=='adapter,rootPathHash,schemaVersion,workspaceId'||
     value.adapter!==configNames[child]||typeof value.rootPathHash!=='string'||!HASH.test(value.rootPathHash))
      throw new Error('Invalid Black Box hook configuration');
    continue;
   }
   if(child==='claude-session-boundaries-v1'){
    const dir=path.join(directory,child),info=await fs.lstat(dir,{bigint:true});assertStableStorageIdentity(info);
    if(!info.isDirectory()||info.isSymbolicLink()||!same(await fs.realpath(dir),dir))throw new Error('Unsafe Claude boundary directory');
    const ids=new Set<string>();
    for(const slot of (await boundedNames(dir,2000)).sort()){
     if(!/^(?:0|[1-9][0-9]{0,3})\.json$/.test(slot)||Number(slot.slice(0,-5))>=2000)
      throw new Error('Invalid Claude boundary slot');
     const bytes=await add('black-box/'+child+'/'+slot,false,1024);
     const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes),row:unknown=JSON.parse(text);
     validateClaudeSessionBoundary(row,config.workspaceId);
     if(JSON.stringify(row)!==text||ids.has(row.observationId))throw new Error('Invalid or duplicate Claude boundary');
     ids.add(row.observationId);inspect(row);
    }
    const after=await fs.lstat(dir,{bigint:true});
    if(!after.isDirectory()||after.isSymbolicLink()||!sameStableStorageIdentity(after,info))throw new Error('Claude boundary directory changed');
    continue;
   }
   throw new Error('Unsupported Black Box entry or active writer');
  }
  const after=await fs.lstat(directory,{bigint:true});
  if(!after.isDirectory()||after.isSymbolicLink()||!sameStableStorageIdentity(after,identity))throw new Error('Black Box directory changed');
 }
 if(copySidecars&&names.includes('manual-agent-tasks-v1')){
  const name='manual-agent-tasks-v1';
  if(sidecarWriter)await maintenanceCheck?.();
  manualTasks=await inspectManualTaskRecords(path.join(root,name),config.workspaceId,
   child=>add(name+'/'+child,false,4096),!!sidecarWriter);
  for(const {task,end} of manualTasks){inspect(task);if(end)inspect(end);}
  if(sidecarWriter)await maintenanceCheck?.();
 }
 for (const name of names.sort()) {
  check();
  if(copySidecars&&sidecarNames.includes(name))continue;
  if(copySidecars&&name==='generic-agent-reports-v1')continue;
  if(copySidecars&&name==='causal-results-v1')continue;
  if(copySidecars&&name==='manual-agent-tasks-v1')continue;
  if(copySidecars&&name==='black-box')continue;
  if(copySidecars&&['cline-task-boundaries-v1','copilot-session-boundaries-v1','cursor-session-boundaries-v1','grok-terminal-session-boundaries-v1'].includes(name))continue;
  if(name==='recorder.lock'&&maintenanceCheck){await maintenanceCheck();continue;}
  if (name === 'content' || name === 'catalog-v1') {
   const stat = await fs.lstat(path.join(root, name));
   if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Unsafe storage directory');
   if (name === 'catalog-v1') {
    const children = await boundedNames(path.join(root, name),catalogLocked?3:2);
    if(catalogLocked)await maintenanceCheck?.();
    if (children.some(child => child !== 'state.json'&&!(catalogLocked&&child==='catalog.lock'))) throw new Error('Unsupported catalog entry or active writer');
    if (children.includes('state.json')) {
     const value = json(await add('catalog-v1/state.json'));
     validateCatalog(value); catalog = value as Record<string, unknown>; inspect(value);
    }
   }
   continue;
  }
  const session = /^session-([\w-]{1,128})\.json$/.exec(name);
  const event = /^events-([\w-]{1,128})\.jsonl$/.exec(name);
  const snapshot = /^snapshot-([\w-]{1,128})-(\d+)\.json$/.exec(name);
  const metadata = /^(?:schema\.json|checkpoint-[\w-]{1,128}\.json|events-[\w-]{1,128}\.idx)$/.test(name);
  if (!session && !event && !snapshot && !metadata) throw new Error('Unsupported storage entry or active writer');
  const bytes = await add(name);
  if (name.endsWith('.idx')) {
   if (!/^(?:\d+ \d+\n)*$/.test(bytes.toString('utf8'))) throw new Error('Invalid event index');
  } else if (event) {
   const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
   if (!text.endsWith('\n')) throw new Error('Incomplete event history');
   let sequence = 0, first = 0, firstKind = '', lastKind = '';
   for (const line of text.split('\n').filter(Boolean)) {
    const record: unknown = JSON.parse(line);
    if (!object(record) || Object.keys(record).some(k => !['schemaVersion','id','workspaceId','sessionId','sequence',
        'timestamp','kind','path','oldPath','contentHash','previousHash','name','metadata'].includes(k)) ||
        record.schemaVersion !== 1 || !id(record.id) || record.workspaceId !== config.workspaceId ||
        record.sessionId !== event[1] || typeof record.kind !== 'string' || !KINDS.has(record.kind) ||
        !time(record.timestamp) || !Number.isSafeInteger(record.sequence) || Number(record.sequence) < 1 ||
        (sequence !== 0 && Number(record.sequence) !== sequence + 1) || lastKind === 'session-end' ||
        (record.name !== undefined && typeof record.name !== 'string') ||
        (record.metadata !== undefined && (!object(record.metadata) ||
         Object.values(record.metadata).some(item => typeof item !== 'string'))))
     throw new Error('Invalid event history');
    sequence = Number(record.sequence);
    if (!first) { first = sequence; firstKind = record.kind; }
    lastKind = record.kind;
    if(manualTasks.length&&record.kind==='checkpoint'&&object(record.metadata)&&typeof record.metadata.checkpointId==='string'){
     if(manualCheckpointEvents.has(record.metadata.checkpointId))throw new Error('Duplicate checkpoint event');
     manualCheckpointEvents.set(record.metadata.checkpointId,record as unknown as HistoryEvent);
    }
    checkPath(record.path); checkPath(record.oldPath);
    inspect(record);
   }
   if (!first || (first === 1 && firstKind !== 'session-start') || lastKind !== 'session-end')
    throw new Error('Incomplete closed session history');
   ranges.set(event[1]!, {first, last:sequence, firstKind, lastKind});
  } else {
   const value = json(bytes) as Record<string, unknown>;
   if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid metadata');
   if (name === 'schema.json' && (typeof value.version !== 'number' || ![1, 2].includes(value.version)))
    throw new Error('Unsupported storage schema');
   if (session) {
    if (value.id !== session[1] || value.workspaceId !== config.workspaceId || !time(value.startedAt) ||
        !time(value.endedAt) || value.endedAt < value.startedAt ||
        Object.keys(value).some(k => !['id','workspaceId','startedAt','endedAt'].includes(k)))
     throw new Error('Close all recording sessions before compaction');
    sessions.add(session[1]!);
    sessionTimes.set(session[1]!, value.startedAt);
   }
   const checkpoint = /^checkpoint-([\w-]{1,128})\.json$/.exec(name);
   if (checkpoint) {
    if (value.id !== checkpoint[1] || value.workspaceId !== config.workspaceId || !id(value.sessionId) ||
        !time(value.timestamp) || !Number.isSafeInteger(value.sequence) || Number(value.sequence) < 0 ||
        typeof value.name !== 'string' || value.name.length > 4096 ||
        Object.keys(value).some(k => !['id','workspaceId','sessionId','timestamp','sequence','name'].includes(k)))
     throw new Error('Invalid checkpoint');
    checkpointSessions.push(value.sessionId);
    if(manualTasks.length)manualCheckpoints.set(checkpoint[1]!,value as unknown as Checkpoint);
    checkpointPositions.push({session:value.sessionId, sequence:Number(value.sequence)});
    checkpointTimes.set(checkpoint[1]!, value.timestamp);
   }
   if (snapshot) {
    if (value.schemaVersion !== 1 || value.sessionId !== snapshot[1] || value.sequence !== Number(snapshot[2]) ||
        !value.files || typeof value.files !== 'object' || Array.isArray(value.files) ||
        value.fingerprint !== snapshotHash(value.files as Record<string, string>, value.inventoryComplete === true,
         value.omittedPaths as string[] | undefined, value.omissionsTruncated === true))
     throw new Error('Invalid snapshot');
    const positions = snapshotPositions.get(snapshot[1]!) ?? new Set<number>();
    positions.add(Number(snapshot[2])); snapshotPositions.set(snapshot[1]!, positions);
    for (const file of Object.keys(value.files as Record<string, unknown>)) checkPath(file);
    if (Array.isArray(value.omittedPaths)) for (const file of value.omittedPaths) checkPath(file);
   }
   inspect(value);
  }
 }
 assertManualTaskHistory(manualTasks,manualCheckpoints,manualCheckpointEvents);
 for (const entry of entries) {
  const match = /^events-([\w-]+)\.(?:jsonl|idx)$/.exec(entry.name) ??
   /^snapshot-([\w-]+)-\d+\.json$/.exec(entry.name);
  if (match && !sessions.has(match[1]!)) throw new Error('History references an unknown session');
 }
 if (checkpointSessions.some(session => !sessions.has(session))) throw new Error('Checkpoint references an unknown session');
 for (const session of sessions) {
  const range = ranges.get(session), positions = snapshotPositions.get(session);
  if (!range || (range.first > 1 && !positions?.has(range.first - 1)))
   throw new Error('Session history has no retained boundary');
  if (positions && [...positions].some(sequence => sequence < 0 || sequence > range.last))
   throw new Error('Snapshot is outside session history');
 }
 for (const checkpoint of checkpointPositions) {
  const range = ranges.get(checkpoint.session);
  if (!range || checkpoint.sequence > range.last ||
      (checkpoint.sequence < range.first - 1 && !snapshotPositions.get(checkpoint.session)?.has(checkpoint.sequence)))
   throw new Error('Checkpoint is outside retained history');
 }
 if (catalog) {
  for (const [bucket, times] of [[catalog.sessions, sessionTimes], [catalog.checkpoints, checkpointTimes]] as const) {
   const rows = (bucket as {rows: {id: string; timestamp: number}[]}).rows;
   const seen = new Set<string>();
   for (const row of rows) {
    if (seen.has(row.id) || times.get(row.id) !== row.timestamp) throw new Error('Foreign or stale catalog row');
    seen.add(row.id);
   }
  }
 }
 const content = path.join(root, 'content');
 const contentInfo = await fs.lstat(content);
 if (!contentInfo.isDirectory() || contentInfo.isSymbolicLink() || !same(await fs.realpath(content), content))
  throw new Error('Unsafe content directory');
 for (const name of (await boundedNames(content,100000-entries.length)).sort()) {
  if (!HASH.test(name)) throw new Error('Unsupported content entry');
  await add('content/' + name, true);
 }
 const available = new Set(blobs.map(item => item.name.slice(8)));
 // Hash-shaped metadata may include workspace IDs and fingerprints. Require actual
 // content references separately in the source format before publishing a copy.
 const required = new Set<string>(sidecarRequired);
 for (const entry of entries) {
  if (!/^(?:events-.*\.jsonl|snapshot-.*\.json)$/.test(entry.name)) continue;
  const bytes = await readFile(root, entry.name);
  if (digest(bytes) !== entry.hash) throw new Error('Storage changed during scan');
  const values = entry.name.endsWith('.jsonl') ? bytes.toString('utf8').split('\n').filter(Boolean).map(line => JSON.parse(line) as unknown) : [json(bytes)];
  for (const value of values) {
   const record = value as Record<string, unknown>;
   for (const key of ['contentHash', 'previousHash']) if (typeof record[key] === 'string') required.add(record[key]);
   if (record.files && typeof record.files === 'object') for (const hash of Object.values(record.files))
    if (typeof hash === 'string') required.add(hash);
  }
 }
 if ([...required].some(hash => !available.has(hash))) throw new Error('Referenced content is missing');
 const omitted = blobs.filter(item => !references.has(item.name.slice(8)));
 const retained = [...entries, ...blobs.filter(item => references.has(item.name.slice(8)))].sort((a, b) => a.name.localeCompare(b.name));
 omitted.sort((a, b) => a.name.localeCompare(b.name));
 const confirmation = digest(JSON.stringify(['parallax-compaction-v1', root, rootInfo.dev.toString(), rootInfo.ino.toString(),
  config.workspaceId, config.patterns, config.rootPrefixes, output, parentInfo.dev.toString(), parentInfo.ino.toString(), retained, omitted]));
 await maintenanceCheck?.();
 return { entries: retained, omitted, confirmation, references, parentIdentity:parentInfo };
}

/** Inventory for a maintenance operation while its shared recorder lease is held. */
export async function inspectClosedStorage(config:InspectionConfig,quarantine:string,exists:boolean,
 checkLease:()=>Promise<void>,cancelled:()=>boolean=()=>false,sidecarWriter?:HistoryStore,catalogLocked=false,deletionMemoryValidation=false){
 await checkLease();
 return plan(config,quarantine,cancelled,exists,checkLease,!!sidecarWriter,sidecarWriter,catalogLocked,deletionMemoryValidation);
}

export async function compactStorage(config: InspectionConfig, output: string, confirmation?: string,
 cancelled: () => boolean = () => false, ensurePolicy?: () => Promise<void>) {
 if (confirmation !== undefined && !HASH.test(confirmation)) throw new Error('Invalid confirmation');
 await ensurePolicy?.();
 const prepared = await plan(config, output, cancelled,false,undefined,true);
 const summary = { output, retainedFiles: prepared.entries.length, reclaimableFiles: prepared.omitted.length,
  reclaimableBytes: prepared.omitted.reduce((sum, entry) => sum + entry.size, 0), confirmation: prepared.confirmation };
 if (confirmation === undefined) return summary;
 if (confirmation !== prepared.confirmation || cancelled()) throw new Error('Compaction preview changed');
 const outputParent=path.dirname(output),parentIdentity=await fs.lstat(outputParent,{bigint:true});
 assertStableStorageIdentity(parentIdentity);
 if(!sameStableStorageIdentity(parentIdentity,prepared.parentIdentity))throw new Error('Compaction destination parent changed');
 const checkOutputParent=async()=>{
  const current=await fs.lstat(outputParent,{bigint:true});
  if(!current.isDirectory()||current.isSymbolicLink()||!sameStableStorageIdentity(current,parentIdentity)||
   !same(await fs.realpath(outputParent),outputParent))throw new Error('Compaction destination parent changed');
 };
 await checkOutputParent();
 await withCompactionDirectory(outputParent,parentIdentity,async base=>{
  await fs.mkdir(path.join(base,path.basename(output)),{mode:0o700});
  await checkOutputParent();
 });
 const identity = await fs.lstat(output,{bigint:true});
 assertStableStorageIdentity(identity);
 const check = async () => {
  if (cancelled()) throw new Error('Compaction cancelled');
  await checkOutputParent();
  const current = await fs.lstat(output,{bigint:true});
  if (!current.isDirectory() || current.isSymbolicLink() || current.dev !== identity.dev || current.ino !== identity.ino ||
      !same(await fs.realpath(output), output)) throw new Error('Compaction destination changed');
 };
 const write = async (name: string, bytes: Buffer) => {
  await check();
  const file = path.join(output, ...name.split('/'));
  const parent=path.dirname(file),parentInfo=await fs.lstat(parent,{bigint:true});
  assertStableStorageIdentity(parentInfo);
  const checkParent=async()=>{
   const current=await fs.lstat(parent,{bigint:true});
   if(!current.isDirectory()||current.isSymbolicLink()||!sameStableStorageIdentity(current,parentInfo)||
    !same(await fs.realpath(parent),parent))throw new Error('Unsafe destination directory');
   await check();
  };
  await checkParent();
  await withCompactionDirectory(parent,parentInfo,async base=>{
  const handle = await fs.open(path.join(base,path.basename(file)), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL |
   (process.platform !== 'win32' ? constants.O_NOFOLLOW ?? 0 : 0), 0o600);
  try {
   const opened=await handle.stat({bigint:true}),located=await fs.lstat(file,{bigint:true});
   await checkParent();
   if(!opened.isFile()||!located.isFile()||located.isSymbolicLink()||opened.nlink!==1n||
    !sameStableStorageIdentity(opened,located)||!same(await fs.realpath(file),file)||
    process.platform==='linux'&&!same(await fs.realpath('/proc/self/fd/'+handle.fd),file))
    throw new Error('Compaction destination file changed');
   await handle.writeFile(bytes); await handle.sync(); await checkParent();
  } finally { await handle.close(); }
  });
 };
 // A failed or interrupted copy remains unusable until manually inspected and removed.
 await write(MARKER, Buffer.from(prepared.confirmation));
 const makeDirectory=async(name:string)=>{
  await check();
  const destination=path.join(output,name),parent=path.dirname(destination),parentInfo=await fs.lstat(parent,{bigint:true});
  assertStableStorageIdentity(parentInfo);
  if(!parentInfo.isDirectory()||parentInfo.isSymbolicLink()||!same(await fs.realpath(parent),parent))
   throw new Error('Unsafe compaction directory parent');
  await withCompactionDirectory(parent,parentInfo,async base=>{
   await fs.mkdir(path.join(base,path.basename(destination)),{mode:0o700});
   await check();
  });
 };
 await makeDirectory('content');
 if (prepared.entries.some(entry => entry.name === 'catalog-v1/state.json'))
  await makeDirectory('catalog-v1');
 for(const directory of ['verification','memory-v1','generic-agent-reports-v1','cline-task-boundaries-v1','copilot-session-boundaries-v1','cursor-session-boundaries-v1','grok-terminal-session-boundaries-v1','causal-results-v1','manual-agent-tasks-v1'])if(prepared.entries.some(entry=>entry.name.startsWith(directory+'/')))
  await makeDirectory(directory);
 if(prepared.entries.some(entry=>entry.name.startsWith('black-box/')))await makeDirectory('black-box');
 if(prepared.entries.some(entry=>entry.name.startsWith('black-box/claude-session-boundaries-v1/')))
  await makeDirectory('black-box/claude-session-boundaries-v1');
 for (const entry of prepared.entries) {
  const bytes = await readFile(config.directory, entry.name);
  if (digest(bytes) !== entry.hash) throw new Error('Source changed while copying');
  await write(entry.name, bytes);
  if (digest(await readFile(output, entry.name)) !== entry.hash) throw new Error('Copy integrity check failed');
 }
 // Re-scan the source against the reviewed plan before publishing the copy.
 if ((await plan(config, output, cancelled, true,undefined,true)).confirmation !== prepared.confirmation)
  throw new Error('Source changed while copying');
 await ensurePolicy?.();
 const marker = await readFile(output, MARKER);
 if (marker.toString('utf8') !== prepared.confirmation) throw new Error('Compaction marker changed');
 await check();
 await withCompactionDirectory(output,identity,async base=>{
  await check();
  await fs.unlink(path.join(base,MARKER));
 });
 return { ...summary, changed: true };
}
