import * as fs from 'fs/promises';
import { constants as flags } from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';
import { DevelopmentMemoryNote, DevelopmentMemoryStore, MEMORY_CATEGORIES, validateMemoryDraft } from './developmentMemory';
import { createHistoryArchivePathVisibility, importHistoryArchive, inspectHistoryArchive, prepareHistoryArchive, previewHistoryArchiveImport } from './historyArchive';
import type { HistoryStore } from './store';
import { InspectionConfig } from './localInspection';
import { containsLikelySecret } from './secretDetection';
import { checkpointMatchesEvent } from './checkpointEvidence';
import { memoryEventKindEligible, visibleMemoryCausalReport } from './developmentMemoryEvidence';
import { canonicalManifestFingerprint, summarizeVerificationEntries, validateVerificationEntry, validateVerificationHistoryLink, VerificationEntry,
 VerificationHistoryLink, VerificationStore } from './verification';
import { sameVerificationFileIdentity, validateVerificationEvidence, VerificationEvidence } from './verificationEvidence';
import { CausalResultStore, MAX_CAUSAL_REPORT_BYTES, StoredCausalResult, validateStoredCausalResult } from './causalResults';
import { compareRegressionReferences, regressionReferenceFingerprint } from './regressionInvestigation';
import { replayContentReferences } from './reconstruct';
import { CausalArchiveWorkBudget, createCausalArchiveWorkBudget, validateArchivedCausalPlan } from './causalArchivePlan';
import type { RegressionInvestigation } from './regressionInvestigation';
import { TaskActivityEntry, summarizeTaskActivity, validateTaskActivityEntry, TaskActivityStore } from './taskActivity';
import { TerminalActivityEntry, TerminalActivityStore, validateTerminalActivityEntry } from './terminalActivity';
import { DebugActivityStore, DebugObservation, validateDebugObservation } from './debugActivity';
import { archiveActivityIndex } from './historyArchiveActivity';
import { GenericAgentReport, GenericAgentReportStore, genericReportMatchesArchive, validateGenericAgentReport } from './genericAgentReports';

const MAX_BYTES=32*1024*1024, MAX_VERIFICATION=8*1024*1024;
const MAX_CAUSAL=8*1024*1024;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const digest=(v:Buffer)=>createHash('sha256').update(v).digest('hex');
const exact=(v:Record<string,unknown>,keys:string[])=>{
 if(Object.keys(v).length!==keys.length||Object.keys(v).some(k=>!keys.includes(k)))throw new Error('Invalid sidecar archive fields');
};
const privateText=(text:string)=>containsLikelySecret(text)||/\b(?:authorization|proxy-authorization|cookie|set-cookie)\s*:|\bbearer\s+\S+/i.test(text);
const RECOVERY_LINK_LIMITATION='History bundles omit selective recovery associations. Verification results remain available without those labels.';

type Run=ReturnType<typeof summarizeVerificationEntries>[number];
type ArchivedSession=ReturnType<typeof inspectHistoryArchive>['archive']['sessions'][number];
function causalLinked(report:StoredCausalResult,runs:Map<string,Run>,links:readonly VerificationHistoryLink[],
 sessions:Map<string,ArchivedSession>,contents:Record<string,string>,policy:Policy,budget:CausalArchiveWorkBudget):boolean{
 const good=runs.get(report.passingRunId),bad=runs.get(report.failingRunId);
 if(!good||!bad||good.runId===bad.runId||good.sessionId!==report.sessionId||bad.sessionId!==report.sessionId||
  good.status!=='passed-same-endpoints'||bad.status!=='failed'||good.profileId!==bad.profileId||
  !good.profileFingerprint||good.profileFingerprint!==bad.profileFingerprint||good.endedAt===undefined||good.endedAt>bad.startedAt)return false;
 const endpoint=(run:Run)=>{
  if(run.stateRelation!=='exact'||!run.before.complete||!run.after?.complete||run.before.omitted||run.after.omitted||
   run.before.fingerprint!==run.after.fingerprint)return undefined;
  const before=links.find(link=>link.runId===run.runId&&link.phase==='before');
  const after=links.find(link=>link.runId===run.runId&&link.phase==='after');
  return before&&after&&before.rootCount===1&&after.rootCount===1&&before.sessionId===report.sessionId&&
   after.sessionId===report.sessionId&&before.fingerprint===run.before.fingerprint&&
   after.fingerprint===run.after.fingerprint&&before.sequence<=after.sequence?{before,after}:undefined;
 };
 const a=endpoint(good),b=endpoint(bad);
 const visible=createHistoryArchivePathVisibility(policy),session=sessions.get(report.sessionId);
 if(!a||!b||a.after.sequence>b.after.sequence||!session||
  [a.before,a.after,b.before,b.after].some(link=>link.sequence<session.baseline.sequence)||
  report.unitPlan?.units.some(unit=>privateText(unit.path)||privateText(unit.label)||!visible(unit.path)))return false;
 try{
  const read=(sequence:number)=>replayContentReferences(session.events,sequence,session.baseline.files,session.baseline.sequence);
  const matches=(link:VerificationHistoryLink,run:Run)=>{
   const refs=read(link.sequence);
   return refs.size===run.after!.files&&canonicalManifestFingerprint(Object.fromEntries(refs))===link.fingerprint;
  };
  if(!matches(a.before,good)||!matches(a.after,good)||!matches(b.before,bad)||!matches(b.after,bad))return false;
  const before=read(a.after.sequence),after=read(b.after.sequence);
  if(policy.singleRoot!==true&&[...before.keys(),...after.keys()].some(name=>/^@[a-f0-9]{12}\//i.test(name)))return false;
  const {changes,excludedChanges}=compareRegressionReferences(report.workspaceId,report.sessionId,a.after.sequence,b.after.sequence,before,after,policy.patterns);
  if(excludedChanges||!changes.length||
   regressionReferenceFingerprint(good.runId,bad.runId,a.after.fingerprint,b.after.fingerprint,changes,excludedChanges)!==report.fingerprint)return false;
  const investigation:RegressionInvestigation={schemaVersion:1,fingerprint:report.fingerprint,sessionId:report.sessionId,
   profileId:good.profileId,passingRunId:good.runId,failingRunId:bad.runId,passingSequence:a.after.sequence,
   failingSequence:b.after.sequence,profileMatch:'same',changes,excludedChanges};
  const allowed=new Set(changes.map(change=>change.id));
  if(report.unitPlan){
   if(!validateArchivedCausalPlan(report.unitPlan,investigation,contents,budget))return false;
   return [...report.result.units,...report.result.observations.flatMap(row=>row.units)].every(id=>report.unitPlan!.units.some(unit=>unit.id===id));
  }
  return [...report.result.units,...report.result.observations.flatMap(row=>row.units)].every(id=>allowed.has(id));
 }catch{return false;}
}
type Policy=Pick<InspectionConfig,'patterns'|'rootPrefixes'|'singleRoot'>;
export interface SidecarSelection { verification:boolean; memory:boolean; verificationEvidence?:boolean; causal?:boolean; taskEvidence?:boolean; activityEvidence?:boolean; genericAgentReports?:boolean; }
interface VerificationSidecar { entries:VerificationEntry[]; links:VerificationHistoryLink[]; evidence?:VerificationEvidence[]; }
interface Envelope {schemaVersion:2|3|4|5|6|7;kind:'parallax-history-sidecars';history:unknown;
 verification:VerificationSidecar|null;memory:DevelopmentMemoryNote[]|null;causal?:StoredCausalResult[];
 tasks?:TaskActivityEntry[];
 terminals?:TerminalActivityEntry[]; debug?:DebugObservation[];genericAgentReports?:GenericAgentReport[];
 omitted:{verification:number;memory:number;causal?:number;genericAgentReports?:number};}

/** Read the exact regular file opened, with bounded bytes and no links. */
async function readVerificationLines<T>(directory:string,name:string,maxRows:number,
 validate:(value:unknown)=>asserts value is T):Promise<T[]>{
 const file=path.join(directory,name),same=(a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
 let before;
 try{before=await fs.lstat(file,{bigint:true});}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return[];throw error;}
 if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1n||before.size>BigInt(MAX_VERIFICATION))
  throw new Error('Unsafe verification sidecar file');
 const handle=await fs.open(file,flags.O_RDONLY|(flags.O_NOFOLLOW??0));
 try{
  const opened=await handle.stat({bigint:true});
  if(!opened.isFile()||opened.nlink!==1n||!sameVerificationFileIdentity(opened,before)||opened.size!==before.size||
   !same(await fs.realpath(file),file)||process.platform==='linux'&&!same(await fs.realpath('/proc/self/fd/'+handle.fd),file))
   throw new Error('Verification sidecar file changed');
  const bytes=Buffer.alloc(Number(opened.size));let offset=0;
  while(offset<bytes.length){const read=await handle.read(bytes,offset,bytes.length-offset,offset);
   if(!read.bytesRead)throw new Error('Verification sidecar file changed');offset+=read.bytesRead;}
  const after=await handle.stat({bigint:true});
  if(after.size!==opened.size||after.mtimeNs!==opened.mtimeNs||after.ctimeNs!==opened.ctimeNs||
   (await handle.read(Buffer.alloc(1),0,1,bytes.length)).bytesRead)throw new Error('Verification sidecar file changed');
  const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes),lines=text?text.split('\n'):[];
  if(lines.at(-1)==='')lines.pop();
  if(lines.length>maxRows||lines.some(line=>!line))throw new Error('Invalid verification sidecar records');
  return lines.map(line=>{const value:unknown=JSON.parse(line);validate(value);return value;});
 }finally{await handle.close();}
}

function validateNote(value:unknown,workspaceId:string):asserts value is DevelopmentMemoryNote{
 if(!object(value))throw new Error('Invalid archived memory');
 const n=value as unknown as DevelopmentMemoryNote;
 const keys=['schemaVersion','id','workspaceId','createdAt','text','evidence',...(n.category===undefined?[]:['category']),...(n.decision===undefined?[]:['decision'])];
 exact(value,keys);
 if(typeof n.id!=='string'||!UUID.test(n.id)||n.workspaceId!==workspaceId||!Number.isSafeInteger(n.createdAt)||n.createdAt<0||
  n.category!==undefined&&!MEMORY_CATEGORIES.includes(n.category)||n.decision!==undefined&&!object(n.decision)||
  typeof n.text!=='string'||privateText(n.text)||n.decision&&Object.values(n.decision).some(v=>typeof v!=='string'||privateText(v))||
  n.schemaVersion!==(n.evidence?.kind==='terminal'||n.evidence?.kind==='debug'?7:n.evidence?.kind==='causal'?6:n.evidence?.kind==='task'?5:n.evidence?.kind==='event'&&(n.evidence.file!==undefined||n.evidence.checkpointId!==undefined)?4:n.decision?3:n.category?2:1)||Buffer.byteLength(JSON.stringify(n),'utf8')>16*1024)
  throw new Error('Invalid or private archived memory');
 const draft=validateMemoryDraft(workspaceId,{text:n.text,evidence:n.evidence,...(n.category?{category:n.category}:{}),...(n.decision?{decision:n.decision}:{})});
 if(draft.text!==n.text)throw new Error('Noncanonical archived memory');
}

/** Validate the envelope and every cross-reference against the unchanged v1 history. */
export function inspectHistorySidecarArchive(bytes:Buffer,policy:Policy,workspaceId:string){
 if(!bytes.length||bytes.length>MAX_BYTES)throw new Error('Sidecar archive exceeds its limit');
 const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes),value:unknown=JSON.parse(text);
 if(!object(value))throw new Error('Invalid sidecar archive');
 const modern=Number(value.schemaVersion)>=5;
 const activityVersion=value.schemaVersion===6||value.schemaVersion===7;
 const hasCausal=value.schemaVersion===4||modern&&Object.hasOwn(value,'causal');
 exact(value,['schemaVersion','kind','history','verification','memory','omitted',...(hasCausal?['causal']:[]),
  ...(modern?['tasks']:[]),...(activityVersion?['terminals','debug']:[]),...(value.schemaVersion===7?['genericAgentReports']:[])]);
 if((value.schemaVersion!==2&&value.schemaVersion!==3&&value.schemaVersion!==4&&value.schemaVersion!==5&&value.schemaVersion!==6&&value.schemaVersion!==7)||value.kind!=='parallax-history-sidecars'||JSON.stringify(value)!==text||!object(value.omitted))
  throw new Error('Unsupported sidecar archive');
 exact(value.omitted,['verification','memory',...(hasCausal?['causal']:[]),...(value.schemaVersion===7?['genericAgentReports']:[])]);
 for(const n of Object.values(value.omitted))if(!Number.isSafeInteger(n)||Number(n)<0||Number(n)>10000)throw new Error('Invalid omission count');
 const historyBytes=Buffer.from(JSON.stringify(value.history),'utf8');
 const history=inspectHistoryArchive(historyBytes,policy,workspaceId);
 const sessions=new Map(history.archive.sessions.map(s=>[s.session.id,s]));
 const eventMatches=(sessionId:string,sequence:number,eventId?:string)=>{
  const event=sessions.get(sessionId)?.events[sequence-1];
  return !!event&&event.sequence===sequence&&(eventId===undefined||event.id===eventId);
 };
 const memoryEventMatches=(e:Extract<DevelopmentMemoryNote['evidence'],{kind:'event'}>)=>{
  if(!eventMatches(e.sessionId,e.sequence,e.eventId))return false;
  const session=sessions.get(e.sessionId)!,event=session.events[e.sequence-1]!;
  if(!memoryEventKindEligible(event))return false;
  if(e.file&&(!['create','modify','save'].includes(event.kind)||event.path!==e.file.path||event.contentHash!==e.file.contentHash))return false;
  if(e.checkpointId){const checkpoint=session.checkpoints.find(c=>c.id===e.checkpointId);
   if(!checkpoint||!checkpointMatchesEvent(checkpoint,event))return false;}
  return true;
 };
 const runs=new Map<string,ReturnType<typeof summarizeVerificationEntries>[number]>();
 if(value.verification!==null){
  if(!object(value.verification))throw new Error('Invalid verification sidecar');
  exact(value.verification,value.schemaVersion===3||(Number(value.schemaVersion)>=4)&&Object.hasOwn(value.verification,'evidence')?['entries','links','evidence']:['entries','links']);
  const {entries,links,evidence}=value.verification;
  if(!Array.isArray(entries)||entries.length>5000||!Array.isArray(links)||links.length>10000||
   Buffer.byteLength(JSON.stringify(value.verification),'utf8')>MAX_VERIFICATION)throw new Error('Verification sidecar exceeds its limit');
  for(const entry of entries){validateVerificationEntry(entry);if(entry.workspaceId!==workspaceId||privateText(entry.profileId)||
   entry.kind==='started'&&entry.sessionId!==undefined&&!sessions.has(entry.sessionId))throw new Error('Unlinked or private verification');}
  for(const run of summarizeVerificationEntries(entries as VerificationEntry[]))runs.set(run.runId,run);
  const seen=new Set<string>(),linked=new Set<string>();
  for(const link of links){
   validateVerificationHistoryLink(link);
   const run=runs.get(link.runId),key=link.runId+':'+link.phase;
   const state=link.phase==='before'?run?.before:run?.after;
   if(link.workspaceId!==workspaceId||!run||run.sessionId!==link.sessionId||!state||state.fingerprint!==link.fingerprint||
    !eventMatches(link.sessionId,link.sequence)||seen.has(key))throw new Error('Unlinked verification endpoint');
   seen.add(key);linked.add(link.runId);
  }
  for(const run of runs.values())if(!run.sessionId&&!linked.has(run.runId))throw new Error('Verification has no archived history link');
  if(value.schemaVersion===3||Number(value.schemaVersion)>=4&&evidence!==undefined){
   if(!Array.isArray(evidence)||evidence.length>2500)throw new Error('Invalid archived verification evidence');
   const completed=new Set((entries as VerificationEntry[]).filter(e=>e.kind==='completed').map(e=>e.runId)),seenEvidence=new Set<string>();
   for(const item of evidence){validateVerificationEvidence(item);if(item.workspaceId!==workspaceId||!completed.has(item.runId)||seenEvidence.has(item.runId))throw new Error('Unlinked archived verification evidence');seenEvidence.add(item.runId);}
  }
 }
 if((value.schemaVersion===3||hasCausal)&&value.verification===null)throw new Error('Selected sidecars require verification history');
 const causalIds=new Set<string>();
 if(hasCausal){
  if(!Array.isArray(value.causal)||value.causal.length>32||Buffer.byteLength(JSON.stringify(value.causal),'utf8')>MAX_CAUSAL)
   throw new Error('Causal sidecar exceeds its limit');
  const seen=new Set<string>(),links=(value.verification as unknown as VerificationSidecar).links,budget=createCausalArchiveWorkBudget();
  for(const item of value.causal){
   if(!object(item)||typeof item.id!=='string')throw new Error('Invalid archived causal report');
   if(Buffer.byteLength(JSON.stringify(item),'utf8')>MAX_CAUSAL_REPORT_BYTES)throw new Error('Causal report exceeds its limit');
   const report=validateStoredCausalResult(item,workspaceId,item.id);
   if(seen.has(report.id)||!causalLinked(report,runs,links,sessions,history.archive.contents,policy,budget))throw new Error('Duplicate or unlinked private causal report');
   seen.add(report.id);
   if(visibleMemoryCausalReport(report,policy.patterns,policy.rootPrefixes,policy.singleRoot===true))causalIds.add(report.id);
  }
 }
 const taskLinks=new Map<string,string>();
 if(modern){
  if(value.memory===null&&(value.schemaVersion!==7||!Array.isArray(value.tasks)||value.tasks.length>0)||!Array.isArray(value.tasks)||value.tasks.length>1000||Buffer.byteLength(JSON.stringify(value.tasks),'utf8')>4*1024*1024)
   throw new Error('Invalid archived task sidecar');
  for(const entry of value.tasks){validateTaskActivityEntry(entry);if(entry.workspaceId!==workspaceId||
   entry.kind==='started'&&(!entry.sessionId||!sessions.has(entry.sessionId)))throw new Error('Unlinked archived task');}
  for(const run of summarizeTaskActivity(value.tasks as TaskActivityEntry[])){
   if(!run.sessionId||run.outcome==='incomplete')throw new Error('Incomplete archived task');
   taskLinks.set(run.runId,run.sessionId);
  }
 }
 let activity:ReturnType<typeof archiveActivityIndex>|undefined;
 if(activityVersion){
  if(!Array.isArray(value.terminals)||!Array.isArray(value.debug)||value.terminals.length>1000||value.debug.length>1000||
   Buffer.byteLength(JSON.stringify(value.terminals),'utf8')>4*1024*1024||Buffer.byteLength(JSON.stringify(value.debug),'utf8')>4*1024*1024)
   throw new Error('Invalid archived activity sidecar');
  for(const row of value.terminals)validateTerminalActivityEntry(row);
  for(const row of value.debug)validateDebugObservation(row);
  activity=archiveActivityIndex(value.terminals,value.debug,sessions,workspaceId);
 }
 const ids=new Set<string>();
 const referencedTasks=new Set<string>(),referencedTerminals=new Set<string>(),referencedDebug=new Set<string>();
 if(value.memory!==null){
  if(!Array.isArray(value.memory)||value.memory.length>500)throw new Error('Memory sidecar exceeds its limit');
  for(const note of value.memory){
   validateNote(note,workspaceId);
   if(ids.has(note.id)||!(note.evidence.kind==='event'?memoryEventMatches(note.evidence):
    note.evidence.kind==='verification'?runs.has(note.evidence.runId):
    note.evidence.kind==='causal'?causalIds.has(note.evidence.reportId):
    note.evidence.kind==='task'?taskLinks.get(note.evidence.runId)===note.evidence.sessionId:
    note.evidence.kind==='terminal'?activity?.terminalRuns.get(note.evidence.runId)?.sessionId===note.evidence.sessionId:
    note.evidence.kind==='debug'&&activity?.debugLinks.get(note.evidence.observationId)?.runId===note.evidence.runId&&
     activity?.debugLinks.get(note.evidence.observationId)?.sessionId===note.evidence.sessionId))throw new Error('Duplicate or unlinked memory');
   if(note.evidence.kind==='task')referencedTasks.add(note.evidence.runId);
   if(note.evidence.kind==='terminal')referencedTerminals.add(note.evidence.runId);
   if(note.evidence.kind==='debug'){
    referencedDebug.add(note.evidence.observationId);
    referencedDebug.add(activity!.starts.get(note.evidence.runId)!.observationId);
   }
   ids.add(note.id);
  }
 }
 if(referencedTasks.size!==taskLinks.size)throw new Error('Unreferenced archived task');
 if(activity&&(referencedTerminals.size!==activity.terminalRuns.size||referencedDebug.size!==activity.debugLinks.size||
  (value.terminals as unknown[]).length!==referencedTerminals.size*2||(value.debug as unknown[]).length!==referencedDebug.size))
  throw new Error('Unreferenced or incomplete archived activity');
 if(value.schemaVersion===7){
  if(!Array.isArray(value.genericAgentReports)||value.genericAgentReports.length>2000)throw new Error('Invalid generic report sidecar');
  const seen=new Set<string>();
  for(const report of value.genericAgentReports){
   validateGenericAgentReport(report,workspaceId);
   if(Buffer.byteLength(JSON.stringify(report),'utf8')>1024||seen.has(report.observationId)||
    !genericReportMatchesArchive(report,sessions))throw new Error('Duplicate or unlinked generic report');
   seen.add(report.observationId);
  }
 }
 const envelope=value as unknown as Envelope;
 return {envelope,historyBytes,summary:{schemaVersion:value.schemaVersion as 2|3|4|5|6|7,digest:digest(bytes),history:history.summary,
  limitations:envelope.verification?[RECOVERY_LINK_LIMITATION]:[],
  verification:envelope.verification?{runs:[...runs.values()].map(r=>({runId:r.runId,profileId:r.profileId,result:r.result,status:r.status})),
   entries:envelope.verification.entries,links:envelope.verification.links,...(envelope.verification.evidence?{evidence:envelope.verification.evidence}:{})}:null,
  memory:envelope.memory,...(envelope.causal?{causal:envelope.causal}:{}),...(envelope.tasks?{tasks:envelope.tasks}:{}),
  ...(envelope.terminals?{terminals:envelope.terminals}:{}),...(envelope.debug?{debug:envelope.debug}:{}),
  ...(envelope.genericAgentReports?{genericAgentReports:envelope.genericAgentReports}:{}),omitted:envelope.omitted}};
}

/** Optional sidecars are limited to evidence linked to the selected complete history. */
export async function prepareHistorySidecarArchive(config:InspectionConfig,selection:SidecarSelection,cancelled:()=>boolean=()=>false,readOnlyPreview=false,heldWriter?:HistoryStore){
 if(!selection||typeof selection.verification!=='boolean'||typeof selection.memory!=='boolean'||
  selection.verificationEvidence!==undefined&&typeof selection.verificationEvidence!=='boolean'||selection.verificationEvidence&&!selection.verification||
  selection.causal!==undefined&&typeof selection.causal!=='boolean'||selection.causal&&!selection.verification||
  selection.taskEvidence!==undefined&&typeof selection.taskEvidence!=='boolean'||selection.taskEvidence&&!selection.memory||
  selection.activityEvidence!==undefined&&typeof selection.activityEvidence!=='boolean'||selection.activityEvidence&&!selection.memory||
  selection.genericAgentReports!==undefined&&typeof selection.genericAgentReports!=='boolean'||
  Object.keys(selection).some(k=>!['verification','memory','verificationEvidence','causal','taskEvidence','activityEvidence','genericAgentReports'].includes(k))||!selection.verification&&!selection.memory&&!selection.genericAgentReports)
  throw new Error('Select at least one sidecar');
 const check=()=>{if(cancelled())throw new Error('Sidecar archive cancelled');};
 const base=await prepareHistoryArchive(config,cancelled,heldWriter,readOnlyPreview);check();
 const {archive}=inspectHistoryArchive(base.bytes,config,config.workspaceId);
 const sessions=new Map(archive.sessions.map(s=>[s.session.id,s]));
 const matches=(id:string,seq:number,eventId?:string)=>{const e=sessions.get(id)?.events[seq-1];return !!e&&e.sequence===seq&&(eventId===undefined||e.id===eventId);};
 const matchesMemory=(e:Extract<DevelopmentMemoryNote['evidence'],{kind:'event'}>)=>{
  if(!matches(e.sessionId,e.sequence,e.eventId))return false;
  const session=sessions.get(e.sessionId)!,event=session.events[e.sequence-1]!;
  if(!memoryEventKindEligible(event))return false;
  if(e.file&&(!['create','modify','save'].includes(event.kind)||event.path!==e.file.path||event.contentHash!==e.file.contentHash))return false;
  if(e.checkpointId){const checkpoint=session.checkpoints.find(c=>c.id===e.checkpointId);
   if(!checkpoint||!checkpointMatchesEvent(checkpoint,event))return false;}
  return true;
 };
 let verification:VerificationSidecar|null=null,memory:DevelopmentMemoryNote[]|null=null,causal:StoredCausalResult[]|undefined,tasks:TaskActivityEntry[]|undefined;
 let terminals:TerminalActivityEntry[]|undefined,debug:DebugObservation[]|undefined;
 const omitted:{verification:number;memory:number;causal?:number;genericAgentReports?:number}={verification:0,memory:0};
 let genericAgentReports:GenericAgentReport[]|undefined;
 if(selection.genericAgentReports){
  const reports=await new GenericAgentReportStore(config.directory,config.workspaceId).entries();
  const seen=new Set<string>();genericAgentReports=[];omitted.genericAgentReports=0;
  for(const report of reports){
   check();
   if(seen.has(report.observationId))throw new Error('Duplicate generic report');
   seen.add(report.observationId);
   if(genericReportMatchesArchive(report,sessions))genericAgentReports.push(report);
   else omitted.genericAgentReports++;
  }
 }
 if(selection.verification){
  const dir=path.join(config.directory,'verification');
  let entries:VerificationEntry[]=[],links:VerificationHistoryLink[]=[];
  try{
   const info=await fs.lstat(dir);if(!info.isDirectory()||info.isSymbolicLink()||
    (process.platform==='win32'?(await fs.realpath(dir)).toLowerCase()!==dir.toLowerCase():await fs.realpath(dir)!==dir))
    throw new Error('Unsafe verification directory');
   entries=await readVerificationLines(dir,'verification-v1.jsonl',5000,validateVerificationEntry);
   links=await readVerificationLines(dir,'verification-history-links-v1.jsonl',10000,validateVerificationHistoryLink);
  }catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
  const runs=summarizeVerificationEntries(entries),validLinks=links.filter(l=>matches(l.sessionId,l.sequence));
  const linked=new Set(validLinks.map(l=>l.runId)),keep=new Set(runs.filter(r=>
   (!r.sessionId||sessions.has(r.sessionId))&&(!!r.sessionId||linked.has(r.runId))&&!privateText(r.profileId)).map(r=>r.runId));
  omitted.verification=runs.length-keep.size;
  verification={entries:entries.filter(e=>keep.has(e.runId)),links:validLinks.filter(l=>keep.has(l.runId))};
  if(selection.verificationEvidence){
   let evidence:VerificationEvidence[]=[];
   try{evidence=await readVerificationLines(dir,'verification-evidence-v1.jsonl',2500,validateVerificationEvidence);}
   catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
   const completed=new Set(entries.filter(e=>e.kind==='completed').map(e=>e.runId));
   if(evidence.some(e=>e.workspaceId!==config.workspaceId))throw new Error('Foreign verification evidence');
   verification.evidence=evidence.filter(e=>keep.has(e.runId)&&completed.has(e.runId));
  }
 }
 if(selection.causal&&verification){
  const listed=await new CausalResultStore(config.directory,config.workspaceId).list();
  const runs=new Map(summarizeVerificationEntries(verification.entries).map(run=>[run.runId,run]));
  causal=[];omitted.causal=listed.unavailable;let size=2;const budget=createCausalArchiveWorkBudget();
  for(const report of listed.reports){
   check();
   const bytes=Buffer.byteLength(JSON.stringify(report),'utf8')+1;
   if(!causalLinked(report,runs,verification.links,sessions,archive.contents,config,budget)||size+bytes>MAX_CAUSAL){omitted.causal++;continue;}
   causal.push(report);size+=bytes;
  }
 }
 const taskLinks=new Map<string,string>();let taskEntries:TaskActivityEntry[]=[];
 if(selection.taskEvidence){
  tasks=[];const dir=path.join(config.directory,'black-box');
  try{
   const info=await fs.lstat(dir);if(!info.isDirectory()||info.isSymbolicLink()||!((a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b)(await fs.realpath(dir),dir))throw new Error('Unsafe task directory');
   taskEntries=await readVerificationLines(dir,'task-events-v1.jsonl',1000,validateTaskActivityEntry);
   if(Buffer.byteLength(JSON.stringify(taskEntries),'utf8')>4*1024*1024||taskEntries.some(e=>e.workspaceId!==config.workspaceId))throw new Error('Invalid task sidecar');
   for(const run of summarizeTaskActivity(taskEntries))if(run.sessionId&&sessions.has(run.sessionId)&&run.outcome!=='incomplete')taskLinks.set(run.runId,run.sessionId);
  }catch{taskEntries=[];taskLinks.clear();}
 }
 let activity:ReturnType<typeof archiveActivityIndex>|undefined;
 if(selection.activityEvidence){
  terminals=[];debug=[];
  const dir=path.join(config.directory,'black-box');
  try{
   const info=await fs.lstat(dir);if(!info.isDirectory()||info.isSymbolicLink()||
    !((a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b)(await fs.realpath(dir),dir))
    throw new Error('Unsafe activity directory');
   try{const rows=await readVerificationLines(dir,'terminal-events-v1.jsonl',1000,validateTerminalActivityEntry);
    if(Buffer.byteLength(JSON.stringify(rows),'utf8')>4*1024*1024)throw new Error('Terminal activity exceeds limit');
    activity=archiveActivityIndex(rows,[],sessions,config.workspaceId);terminals=rows;
   }catch{/* An unavailable terminal sidecar omits its linked notes. */}
   try{const rows=await readVerificationLines(dir,'debug-observations-v1.jsonl',1000,validateDebugObservation);
    if(Buffer.byteLength(JSON.stringify(rows),'utf8')>4*1024*1024)throw new Error('Debug activity exceeds limit');
    const index=archiveActivityIndex(terminals,rows,sessions,config.workspaceId);
    activity=index;debug=rows;
   }catch{/* An unavailable debug sidecar omits its linked notes. */}
  }catch{/* Missing or unsafe activity storage cannot contribute evidence. */}
 }
 if(selection.memory){
  const listed=await new DevelopmentMemoryStore(config.directory,config.workspaceId).list();
  const runIds=new Set(verification?.entries.filter(e=>e.kind==='started').map(e=>e.runId)??[]);
  const causalIds=new Set(causal?.filter(report=>visibleMemoryCausalReport(report,config.patterns,config.rootPrefixes,config.singleRoot===true)).map(report=>report.id)??[]);
  memory=[];
  for(const note of listed.notes){
   check();
   try{
    validateNote(note,config.workspaceId);
    const e=note.evidence,linked=e.kind==='event'?matchesMemory(e):
     e.kind==='verification'?runIds.has(e.runId):e.kind==='causal'?causalIds.has(e.reportId):
     e.kind==='task'?taskLinks.get(e.runId)===e.sessionId:
     e.kind==='terminal'?activity?.terminalRuns.get(e.runId)?.sessionId===e.sessionId:
     e.kind==='debug'&&activity?.debugLinks.get(e.observationId)?.runId===e.runId&&
      activity?.debugLinks.get(e.observationId)?.sessionId===e.sessionId;
    if(linked)memory.push(note);else omitted.memory++;
   }catch{omitted.memory++;}
  }
  omitted.memory+=listed.unavailable;
 }
 if(tasks){const used=new Set(memory?.flatMap(n=>n.evidence.kind==='task'?[n.evidence.runId]:[])??[]);
  tasks=taskEntries.filter(entry=>used.has(entry.runId));}
 if(terminals&&debug){
  const used=new Set(memory?.flatMap(n=>n.evidence.kind==='terminal'?[n.evidence.runId]:[])??[]);
  const observed=new Set(memory?.flatMap(n=>n.evidence.kind==='debug'?[n.evidence.observationId,
   activity!.starts.get(n.evidence.runId)!.observationId]:[])??[]);
  terminals=terminals.filter(row=>used.has(row.runId));debug=debug.filter(row=>observed.has(row.observationId));
 }
 check();
 const envelope:Envelope={schemaVersion:selection.genericAgentReports?7:selection.activityEvidence?6:selection.taskEvidence?5:selection.causal?4:selection.verificationEvidence?3:2,kind:'parallax-history-sidecars',
  history:JSON.parse(base.bytes.toString('utf8')),verification,memory,...(causal?{causal}:{}),
  ...(tasks||selection.activityEvidence||selection.genericAgentReports?{tasks:tasks??[]}:{}),
  ...(terminals||selection.genericAgentReports?{terminals:terminals??[]}:{}),...(debug||selection.genericAgentReports?{debug:debug??[]}:{}),
  ...(genericAgentReports?{genericAgentReports}:{}),omitted};
 const bytes=Buffer.from(JSON.stringify(envelope),'utf8');
 return {bytes,summary:inspectHistorySidecarArchive(bytes,config,config.workspaceId).summary};
}

export async function previewHistorySidecarImport(bytes:Buffer,policy:Policy,workspaceId:string,output:string,protectedStore:string){
 const inspected=inspectHistorySidecarArchive(bytes,policy,workspaceId);
 const base=await previewHistoryArchiveImport(inspected.historyBytes,policy,workspaceId,output,protectedStore);
 const confirmation=digest(Buffer.from(JSON.stringify(['history-sidecar-import-v2',inspected.summary.digest,base.confirmation])));
 return {...inspected.summary,output,confirmation,limitations:[...base.limitations,...inspected.summary.limitations]};
}

/** The history import marker stays in place until all staged sidecars have been checked. */
export async function importHistorySidecarArchive(bytes:Buffer,policy:Policy,workspaceId:string,output:string,protectedStore:string,
 confirmation:string,cancelled:()=>boolean=()=>false){
 const preview=await previewHistorySidecarImport(bytes,policy,workspaceId,output,protectedStore);
 if(confirmation!==preview.confirmation||cancelled())throw new Error('Sidecar import confirmation does not match or context changed');
 const inspected=inspectHistorySidecarArchive(bytes,policy,workspaceId);
 const base=await previewHistoryArchiveImport(inspected.historyBytes,policy,workspaceId,output,protectedStore);
 if(digest(Buffer.from(JSON.stringify(['history-sidecar-import-v2',inspected.summary.digest,base.confirmation])))!==confirmation)
  throw new Error('Sidecar import destination changed');
 const same=(a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
 const beforeComplete=async(root:string)=>{
  const rootInfo=await fs.lstat(root,{bigint:true});
  const check=async(dir:string)=>{
   if(cancelled())throw new Error('Sidecar import cancelled');
   const r=await fs.lstat(root,{bigint:true}),d=await fs.lstat(dir,{bigint:true});
   if(!r.isDirectory()||r.isSymbolicLink()||!sameVerificationFileIdentity(r,rootInfo)||
    !d.isDirectory()||d.isSymbolicLink()||!same(await fs.realpath(dir),dir))throw new Error('Sidecar destination changed');
  };
  const write=async(dir:string,name:string,data:Buffer)=>{
   await check(dir);const file=path.join(dir,name);
   const handle=await fs.open(file,flags.O_WRONLY|flags.O_CREAT|flags.O_EXCL|(flags.O_NOFOLLOW??0),0o600);
   try{
    const opened=await handle.stat({bigint:true}),located=await fs.lstat(file,{bigint:true});await check(dir);
    if(!opened.isFile()||!located.isFile()||located.isSymbolicLink()||opened.nlink!==1n||
     !sameVerificationFileIdentity(opened,located)||!same(await fs.realpath(file),file)||
     process.platform==='linux'&&!same(await fs.realpath('/proc/self/fd/'+handle.fd),file))throw new Error('Sidecar file changed');
    await handle.writeFile(data);await handle.sync();
   }finally{await handle.close();}
  };
  const {verification,memory,causal,tasks,terminals,debug,genericAgentReports}=inspected.envelope;
  if(verification){
   await check(root);const dir=path.join(root,'verification');await fs.mkdir(dir,{mode:0o700});await check(dir);
   const lines=(values:readonly unknown[])=>Buffer.from(values.map(v=>JSON.stringify(v)+'\n').join(''),'utf8');
   await write(dir,'verification-v1.jsonl',lines(verification.entries));
   await write(dir,'verification-history-links-v1.jsonl',lines(verification.links));
   if(verification.evidence)await write(dir,'verification-evidence-v1.jsonl',lines(verification.evidence));
   const store=new VerificationStore(dir,workspaceId);
   if(JSON.stringify(await store.entries())!==JSON.stringify(verification.entries)||
    JSON.stringify(await store.historyLinks())!==JSON.stringify(verification.links)||
    verification.evidence&&JSON.stringify(await store.evidenceRecords())!==JSON.stringify(verification.evidence))throw new Error('Staged verification validation failed');
  }
  if(memory){
   await check(root);const dir=path.join(root,'memory-v1');await fs.mkdir(dir,{mode:0o700});await check(dir);
   for(const note of memory)await write(dir,note.id+'.json',Buffer.from(JSON.stringify(note),'utf8'));
   const listed=await new DevelopmentMemoryStore(root,workspaceId).list();
   const ordered=(notes:readonly DevelopmentMemoryNote[])=>[...notes].sort((a,b)=>a.id.localeCompare(b.id));
   if(listed.unavailable||JSON.stringify(ordered(listed.notes))!==JSON.stringify(ordered(memory)))
    throw new Error('Staged memory validation failed');
  }
  if(causal){
   await check(root);const dir=path.join(root,'causal-results-v1');await fs.mkdir(dir,{mode:0o700});await check(dir);
   for(const report of causal)await write(dir,report.id+'.json',Buffer.from(JSON.stringify(report),'utf8'));
   const listed=await new CausalResultStore(root,workspaceId).list();
   const ordered=(reports:readonly StoredCausalResult[])=>[...reports].sort((a,b)=>a.id.localeCompare(b.id));
   if(listed.unavailable||JSON.stringify(ordered(listed.reports))!==JSON.stringify(ordered(causal)))
    throw new Error('Staged causal validation failed');
  }
  if(genericAgentReports?.length){
   await check(root);const dir=path.join(root,'generic-agent-reports-v1');await fs.mkdir(dir,{mode:0o700});await check(dir);
   for(let i=0;i<genericAgentReports.length;i++)await write(dir,String(i)+'.json',Buffer.from(JSON.stringify(genericAgentReports[i]),'utf8'));
   const staged=await new GenericAgentReportStore(root,workspaceId).entries();
   const ordered=(reports:readonly GenericAgentReport[])=>[...reports].sort((a,b)=>a.observationId.localeCompare(b.observationId));
   if(JSON.stringify(ordered(staged))!==JSON.stringify(ordered(genericAgentReports)))throw new Error('Staged generic report validation failed');
  }
  const stageTasks=!!tasks&&(tasks.length>0||inspected.envelope.schemaVersion===5);
  if(stageTasks||terminals?.length||debug?.length){
   await check(root);const dir=path.join(root,'black-box');await fs.mkdir(dir,{mode:0o700});await check(dir);
   const lines=(values:readonly unknown[])=>Buffer.from(values.map(entry=>JSON.stringify(entry)+'\n').join(''),'utf8');
   if(stageTasks&&tasks){
    await write(dir,'task-events-v1.jsonl',lines(tasks));
    if(JSON.stringify(await new TaskActivityStore(dir,workspaceId).entries())!==JSON.stringify(tasks))throw new Error('Staged task validation failed');
   }
   if(terminals?.length){
    await write(dir,'terminal-events-v1.jsonl',lines(terminals));
    if(JSON.stringify(await new TerminalActivityStore(dir,workspaceId).entries())!==JSON.stringify(terminals))throw new Error('Staged terminal validation failed');
   }
   if(debug?.length){
    await write(dir,'debug-observations-v1.jsonl',lines(debug));
    if(JSON.stringify(await new DebugActivityStore(dir,workspaceId).observations())!==JSON.stringify(debug))throw new Error('Staged debug validation failed');
   }
  }
  await check(root);
 };
 await importHistoryArchive(inspected.historyBytes,policy,workspaceId,output,protectedStore,base.confirmation,cancelled,beforeComplete);
 return preview;
}
