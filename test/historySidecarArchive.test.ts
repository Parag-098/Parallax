import * as assert from 'assert';
import * as fs from 'fs/promises';
import { existsSync } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { HistoryStore } from '../src/core/store';
import { DevelopmentMemoryStore } from '../src/core/developmentMemory';
import { hashContent } from '../src/core/content';
import { createVerificationState, VerificationStore } from '../src/core/verification';
import { TaskActivityStore } from '../src/core/taskActivity';
import { TerminalActivityEntry, TerminalActivityStore } from '../src/core/terminalActivity';
import { DebugActivityStore, DebugObservation } from '../src/core/debugActivity';
import { createMemoryActivityResolver } from '../src/core/developmentMemoryEvidence';
import { createMemoryTaskResolver } from '../src/core/developmentMemoryEvidence';
import { CausalResultStore } from '../src/core/causalResults';
import { verificationMutationPathId } from '../src/core/verificationMutationPath';
import { createFileCausalChangePlan, deriveCausalHunks } from '../src/core/causalChangePlan';
import { buildRegressionInvestigation } from '../src/core/regressionInvestigation';
import { importHistorySidecarArchive, inspectHistorySidecarArchive, prepareHistorySidecarArchive,
 previewHistorySidecarImport } from '../src/core/historySidecarArchive';
import { inspectHistoryArchive } from '../src/core/historyArchive';
import { GenericAgentReportStore, manageGenericAgentReport } from '../src/core/genericAgentReports';
const exec=promisify(execFile);

describe('opt-in history sidecar archives',()=>{
 const workspaceId='a'.repeat(64);
 let root:string,source:string,config:{directory:string;workspaceId:string;patterns:string[];rootPrefixes:string[]};
 let sessionId:string,eventId:string,runId:string;
 beforeEach(async()=>{
  root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-sidecar-'));source=path.join(root,'source');await fs.mkdir(source);
  config={directory:source,workspaceId,patterns:[],rootPrefixes:[]};
  const store=new HistoryStore(source,workspaceId);await store.acquireWriterLease();
  try{
   const session=await store.startSession();sessionId=session.id;
   const hash=await store.storeContent('initial\n');
   const append=async(sequence:number,kind:'session-start'|'workspace-baseline'|'create'|'session-end',extra:object={})=>{
    const id=randomUUID();await store.append({schemaVersion:1,id,workspaceId,sessionId,sequence,timestamp:Date.now(),kind,...extra},100);return id;
   };
   await append(1,'session-start');await append(2,'workspace-baseline',{metadata:{files:'1',complete:'true'}});
   await store.snapshot(sessionId,2,{'src/a.ts':hash},true);
   const next=await store.storeContent('changed\n');eventId=await append(3,'create',{path:'src/b.ts',contentHash:next});
   await append(4,'session-end');await store.endSession(session);
  }finally{await store.releaseWriterLease();}
  const verification=new VerificationStore(path.join(source,'verification'),workspaceId),state=createVerificationState({},true,0);
  runId=randomUUID();
  await verification.append({schemaVersion:1,kind:'started',runId,workspaceId,sessionId,profileId:'unit',startedAt:10,before:state});
  await verification.append({schemaVersion:1,kind:'completed',runId,workspaceId,profileId:'unit',endedAt:20,durationMs:10,
   result:'passed',exitCode:0,after:state,stateRelation:'exact'});
  await verification.appendHistoryLink({schemaVersion:1,kind:'endpoint-link',workspaceId,runId,phase:'before',sessionId,
   sequence:2,rootCount:1,fingerprint:state.fingerprint,linkedAt:10});
  const memory=new DevelopmentMemoryStore(source,workspaceId);
  await memory.add('A verified decision',{kind:'verification',runId},async()=>true,'decision',
   {rationale:'Bound memory',alternatives:'Streaming',consequences:'More reads'});
  await memory.add('A recorded event',{kind:'event',sessionId,sequence:3,eventId},async()=>true);
  await memory.add('Unavailable evidence',{kind:'verification',runId:randomUUID()},async()=>true);
 });
 afterEach(async()=>{await fs.rm(root,{recursive:true,force:true});});
 it('exports only explicitly linked generic reports on opt-in and validates exact event references',async()=>{
  const input={agent:'Local agent',taskId:'task-1',kind:'change-reported',
   evidence:{path:'src/b.ts',sessionId,eventId,sequence:3}};
  const preview=await manageGenericAgentReport(config,input);
  const linked=await manageGenericAgentReport(config,input,preview.confirmation);
  const other={agent:'Local agent',taskId:'task-1',kind:'started'};
  const unlinked=await manageGenericAgentReport(config,other);
  await manageGenericAgentReport(config,other,unlinked.confirmation);
  const legacy=await prepareHistorySidecarArchive(config,{verification:false,memory:true});
  assert.equal(legacy.summary.schemaVersion,2);
  assert.equal(legacy.summary.genericAgentReports,undefined);
  const archive=await prepareHistorySidecarArchive(config,{verification:false,memory:false,genericAgentReports:true});
  assert.equal(archive.summary.schemaVersion,7);
  assert.deepEqual(archive.summary.genericAgentReports?.map(report=>report.observationId),[linked.report!.observationId]);
  assert.equal(archive.summary.omitted.genericAgentReports,1);
  const value=JSON.parse(archive.bytes.toString()) as {genericAgentReports:Array<{evidence:{path:string;eventId:string}} >};
  value.genericAgentReports[0]!.evidence.path='src/a.ts';
  assert.throws(()=>inspectHistorySidecarArchive(Buffer.from(JSON.stringify(value)),config,workspaceId),/unlinked/);
  const output=path.join(root,'imported');
  const importPreview=await previewHistorySidecarImport(archive.bytes,config,workspaceId,output,source);
  await importHistorySidecarArchive(archive.bytes,config,workspaceId,output,source,importPreview.confirmation);
  assert.deepEqual((await new GenericAgentReportStore(output,workspaceId).entries()).map(r=>r.observationId),[linked.report!.observationId]);
 });
 it('round trips exact file evidence and rejects altered content references',async()=>{
  const memory=new DevelopmentMemoryStore(source,workspaceId);
  await memory.add('File evidence',{kind:'event',sessionId,sequence:3,eventId,file:{path:'src/b.ts',contentHash:hashContent('changed\n')}},async()=>true);
  const prepared=await prepareHistorySidecarArchive(config,{verification:false,memory:true});
  assert.equal(prepared.summary.memory?.length,2);
  const parsed=JSON.parse(prepared.bytes.toString()) as {memory:{text:string;evidence:{file?:{contentHash:string}}}[]};
  parsed.memory.find(n=>n.text==='File evidence')!.evidence.file!.contentHash='b'.repeat(64);
  assert.throws(()=>inspectHistorySidecarArchive(Buffer.from(JSON.stringify(parsed)),config,workspaceId),/unlinked/);
 });
 it('links retrospective checkpoints and omits ineligible generic events',async()=>{
  const history=new HistoryStore(source,workspaceId),checkpoint=await history.checkpoint(sessionId,'Earlier state',2);
  const file=path.join(source,`events-${sessionId}.jsonl`),lines=(await fs.readFile(file,'utf8')).trimEnd().split('\n');
  const end=JSON.parse(lines[3]!) as {id:string;sequence:number;kind:string;name?:string;metadata?:Record<string,string>};
  const checkpointEventId=randomUUID();
  lines[3]=JSON.stringify({...end,id:checkpointEventId,kind:'checkpoint',name:checkpoint.name,metadata:{checkpointId:checkpoint.id}});
  lines.push(JSON.stringify({...end,id:randomUUID(),sequence:5}));
  await fs.writeFile(file,lines.join('\n')+'\n');
  const memory=new DevelopmentMemoryStore(source,workspaceId);
  await memory.add('Earlier checkpoint',{kind:'event',sessionId,sequence:4,eventId:checkpointEventId,checkpointId:checkpoint.id},async()=>true);
  await memory.add('Ineligible start',{kind:'event',sessionId,sequence:1,eventId:JSON.parse(lines[0]!).id as string},async()=>true);
  const prepared=await prepareHistorySidecarArchive(config,{verification:false,memory:true});
  assert.ok(prepared.summary.memory?.some(note=>note.text==='Earlier checkpoint'));
  assert.ok(!prepared.summary.memory?.some(note=>note.text==='Ineligible start'));
  const parsed=JSON.parse(prepared.bytes.toString()) as {memory:{text:string;evidence:{eventId:string;sequence:number}}[]};
  const note=parsed.memory.find(n=>n.text==='A recorded event')!;
  note.evidence.eventId=JSON.parse(lines[0]!).id as string;note.evidence.sequence=1;
  assert.throws(()=>inspectHistorySidecarArchive(Buffer.from(JSON.stringify(parsed)),config,workspaceId),/unlinked/);
  const invalid=JSON.parse(lines[3]!) as {metadata:{checkpointId:string}};invalid.metadata.checkpointId=randomUUID();
  lines[3]=JSON.stringify(invalid);await fs.writeFile(file,lines.join('\n')+'\n');
  await assert.rejects(prepareHistorySidecarArchive(config,{verification:false,memory:true}),/checkpoint event/);
 });
 it('round trips selected sidecars into a new staged store and preserves v1 history',async()=>{
  const prepared=await prepareHistorySidecarArchive(config,{verification:true,memory:true});
  assert.equal(prepared.summary.verification?.runs.length,1);assert.equal(prepared.summary.memory?.length,2);
  assert.ok(prepared.summary.limitations.some(item=>item.includes('omit selective recovery associations')));
  assert.equal(prepared.summary.omitted.memory,1);
  const inspected=inspectHistorySidecarArchive(prepared.bytes,config,workspaceId);
  assert.equal(inspectHistoryArchive(inspected.historyBytes,config,workspaceId).summary.sessions,1);
  const output=path.join(root,'staged'),preview=await previewHistorySidecarImport(prepared.bytes,config,workspaceId,output,source);
  assert.ok(preview.limitations.some(item=>item.includes('omit selective recovery associations')));
  await assert.rejects(importHistorySidecarArchive(prepared.bytes,config,workspaceId,output,source,'0'.repeat(64)),/confirmation/);
  await importHistorySidecarArchive(prepared.bytes,config,workspaceId,output,source,preview.confirmation);
  const staged=new VerificationStore(path.join(output,'verification'),workspaceId);
  assert.equal((await staged.runs())[0]?.runId,runId);assert.equal((await staged.historyLinks()).length,1);
  assert.equal((await new DevelopmentMemoryStore(output,workspaceId).list()).notes.length,2);
  assert.ok(!(await fs.readdir(output)).includes('.parallax-history-import-incomplete'));
  await assert.rejects(previewHistorySidecarImport(prepared.bytes,config,workspaceId,output,source),/already exists/);
 });
 it('exports only opted-in linked terminal and debug evidence and validates the staged round trip',async()=>{
  const session=await new HistoryStore(source,workspaceId,true).getSession(sessionId);assert.ok(session);
  const run=randomUUID(),unused=randomUUID(),debugRun=randomUUID(),startId=randomUUID(),endId=randomUUID();
  const terminal=new TerminalActivityStore(path.join(source,'black-box'),workspaceId);
  await terminal.append({schemaVersion:1,kind:'started',workspaceId,sessionId,runId:run,startedAt:session.startedAt});
  await terminal.append({schemaVersion:1,kind:'completed',workspaceId,runId:run,endedAt:session.startedAt+1,exitCode:0});
  await terminal.append({schemaVersion:1,kind:'started',workspaceId,sessionId,runId:unused,startedAt:session.startedAt});
  await terminal.append({schemaVersion:1,kind:'completed',workspaceId,runId:unused,endedAt:session.startedAt+1});
  const debug=new DebugActivityStore(path.join(source,'black-box'),workspaceId);
  await debug.append({schemaVersion:1,kind:'boundary',workspaceId,sessionId,runId:debugRun,observationId:startId,phase:'started',observedAt:session.startedAt});
  await debug.append({schemaVersion:1,kind:'boundary',workspaceId,sessionId,runId:debugRun,observationId:endId,phase:'terminated',observedAt:session.startedAt+1});
  const memory=new DevelopmentMemoryStore(source,workspaceId);
  await memory.add('Terminal evidence',{kind:'terminal',runId:run,sessionId},async()=>true);
  await memory.add('Debug evidence',{kind:'debug',runId:debugRun,sessionId,observationId:endId},async()=>true);
  await memory.add('Missing terminal',{kind:'terminal',runId:randomUUID(),sessionId},async()=>true);
  const outside=randomUUID();
  await terminal.append({schemaVersion:1,kind:'started',workspaceId,sessionId,runId:outside,startedAt:session.startedAt-1});
  await terminal.append({schemaVersion:1,kind:'completed',workspaceId,runId:outside,endedAt:session.startedAt});
  await memory.add('Outside session',{kind:'terminal',runId:outside,sessionId},async()=>true);
  const defaultExport=await prepareHistorySidecarArchive(config,{verification:false,memory:true});
  assert.equal(defaultExport.summary.schemaVersion,2);
  assert.ok(!defaultExport.summary.memory?.some(n=>n.evidence.kind==='terminal'||n.evidence.kind==='debug'));
  const prepared=await prepareHistorySidecarArchive(config,{verification:true,memory:true,activityEvidence:true,taskEvidence:true});
  assert.equal(prepared.summary.schemaVersion,6);
  assert.equal(prepared.summary.terminals?.length,2);assert.equal(prepared.summary.debug?.length,2);
  assert.ok(!JSON.stringify(prepared.summary.terminals).includes(unused));
  assert.ok(prepared.summary.memory?.some(n=>n.text==='Terminal evidence'));
  assert.ok(prepared.summary.memory?.some(n=>n.text==='Debug evidence'));
  assert.ok(!prepared.summary.memory?.some(n=>n.text==='Missing terminal'));
  assert.ok(!prepared.summary.memory?.some(n=>n.text==='Outside session'));
  assert.throws(()=>inspectHistorySidecarArchive(prepared.bytes,{...config,patterns:['src/b.ts']},workspaceId),/excluded|policy|visibility|visible/i);
  await assert.rejects(prepareHistorySidecarArchive(config,{verification:true,memory:false,activityEvidence:true}),/Select/);
  const parsed=JSON.parse(prepared.bytes.toString()) as {terminals:{workspaceId:string;command?:string}[];debug:{observationId:string;runId:string;sessionId:string}[]};
  const changed=()=>Buffer.from(JSON.stringify(parsed));
  parsed.terminals[0]!.workspaceId='b'.repeat(64);
  assert.throws(()=>inspectHistorySidecarArchive(changed(),config,workspaceId),/Foreign terminal/);
  parsed.terminals[0]!.workspaceId=workspaceId;parsed.terminals[0]!.command='private command';
  assert.throws(()=>inspectHistorySidecarArchive(changed(),config,workspaceId),/terminal/);
  delete parsed.terminals[0]!.command;
  const old=parsed.debug[1]!.runId;parsed.debug[1]!.runId=randomUUID();
  assert.throws(()=>inspectHistorySidecarArchive(changed(),config,workspaceId),/debug/);
  parsed.debug[1]!.runId=old;
  const fresh=()=>JSON.parse(prepared.bytes.toString()) as {terminals:TerminalActivityEntry[];debug:DebugObservation[]};
  const extraTerminal=fresh();
  extraTerminal.terminals.push(...(await terminal.entries()).filter(row=>row.runId===unused));
  assert.throws(()=>inspectHistorySidecarArchive(Buffer.from(JSON.stringify(extraTerminal)),config,workspaceId),/Unreferenced/);
  const extraDebug=fresh();
  extraDebug.debug.push({...extraDebug.debug[0]!,runId:randomUUID(),observationId:randomUUID(),phase:'started'});
  assert.throws(()=>inspectHistorySidecarArchive(Buffer.from(JSON.stringify(extraDebug)),config,workspaceId),/Unreferenced/);
  const outsideTerminal=fresh(),terminalStart=outsideTerminal.terminals.find(row=>row.kind==='started');
  assert.ok(terminalStart?.kind==='started');terminalStart.startedAt=session.startedAt-1;
  assert.throws(()=>inspectHistorySidecarArchive(Buffer.from(JSON.stringify(outsideTerminal)),config,workspaceId),/unlinked memory/);
  const outsideDebug=fresh(),debugStart=outsideDebug.debug.find(row=>row.phase==='started');
  assert.ok(debugStart);debugStart.observedAt=session.startedAt-1;
  assert.throws(()=>inspectHistorySidecarArchive(Buffer.from(JSON.stringify(outsideDebug)),config,workspaceId),/unlinked memory/);
  const rejectedOutput=path.join(root,'rejected-activity');
  for(const forged of [extraTerminal,extraDebug,outsideTerminal,outsideDebug]){
   const bytes=Buffer.from(JSON.stringify(forged));
   await assert.rejects(previewHistorySidecarImport(bytes,config,workspaceId,rejectedOutput,source));
   await assert.rejects(importHistorySidecarArchive(bytes,config,workspaceId,rejectedOutput,source,'0'.repeat(64)));
  }
  await assert.rejects(fs.lstat(rejectedOutput),{code:'ENOENT'});
  const output=path.join(root,'activity-import'),preview=await previewHistorySidecarImport(prepared.bytes,config,workspaceId,output,source);
  await importHistorySidecarArchive(prepared.bytes,config,workspaceId,output,source,preview.confirmation);
  const listed=await new DevelopmentMemoryStore(output,workspaceId).list();
  const resolve=createMemoryActivityResolver(new HistoryStore(output,workspaceId,true));
  for(const note of listed.notes)if(note.evidence.kind==='terminal'||note.evidence.kind==='debug')assert.equal(await resolve(note.evidence),true);
  assert.equal((await new TerminalActivityStore(path.join(output,'black-box'),workspaceId).runs()).length,1);
  assert.equal((await new DebugActivityStore(path.join(output,'black-box'),workspaceId).observations()).length,2);
  const policy=path.join(root,'activity-policy.json');await fs.writeFile(policy,JSON.stringify({excludePatterns:[],rootPrefixes:[]}));
  const cli=path.join(__dirname,'../src/historyArchive.js'),common=['--store',source,'--workspace',workspaceId,'--policy',policy];
  const cliPreview=JSON.parse((await exec(process.execPath,[cli,'sidecar-export-preview',...common,'--include','memory,activity-evidence'])).stdout) as {schemaVersion:number;terminals:unknown[];debug:unknown[]};
  assert.equal(cliPreview.schemaVersion,6);assert.equal(cliPreview.terminals.length,2);assert.equal(cliPreview.debug.length,2);
  await assert.rejects(exec(process.execPath,[cli,'sidecar-export-preview',...common,'--include','activity-evidence']));
  // Corrupt source evidence is omitted independently of the other activity type.
  await fs.writeFile(path.join(source,'black-box','terminal-events-v1.jsonl'),'not json\n');
  const corrupt=await prepareHistorySidecarArchive(config,{verification:false,memory:true,activityEvidence:true});
  assert.deepEqual(corrupt.summary.terminals,[]);assert.equal(corrupt.summary.debug?.length,2);
  assert.ok(!corrupt.summary.memory?.some(n=>n.evidence.kind==='terminal'));
 });
 it('exports verification evidence only with explicit consent and validates v3 on import',async()=>{
  const store=new VerificationStore(path.join(source,'verification'),workspaceId);
  const evidence={schemaVersion:1 as const,runId,workspaceId,environment:{basis:'extension-host' as const,before:hashContent('host'),after:hashContent('host')},
   tests:{basis:'configured-jest-json' as const,complete:true,cases:[{id:hashContent('test identity'),status:'passed' as const}]},
   mutations:{basis:'vscode-file-events' as const,coverage:'observed-only' as const,fileEvents:1,documentChanges:0,
    paths:{basis:'sha256-manifest-path-v1' as const,pathCase:'posix' as const,coverage:'observed-only' as const,
     entries:[{id:verificationMutationPathId('src/example.ts','posix'),fileEvents:1,documentChanges:0}]}}};
  await store.appendEvidence(evidence);
  const old=await prepareHistorySidecarArchive(config,{verification:true,memory:false});
  assert.equal(old.summary.schemaVersion,2);assert.equal(old.summary.verification?.evidence,undefined);
  await assert.rejects(()=>prepareHistorySidecarArchive(config,{verification:false,memory:true,verificationEvidence:true}),/Select/);
  const prepared=await prepareHistorySidecarArchive(config,{verification:true,memory:false,verificationEvidence:true});
  assert.equal(prepared.summary.schemaVersion,3);assert.deepStrictEqual(prepared.summary.verification?.evidence,[evidence]);
  const parsed=JSON.parse(prepared.bytes.toString()) as {verification:{evidence:typeof evidence[]}};
  parsed.verification.evidence[0]!.runId=randomUUID();
  assert.throws(()=>inspectHistorySidecarArchive(Buffer.from(JSON.stringify(parsed)),config,workspaceId),/Unlinked/);
  parsed.verification.evidence[0]!.runId=runId;Object.assign(parsed.verification.evidence[0]!,{privateText:'secret'});
  assert.throws(()=>inspectHistorySidecarArchive(Buffer.from(JSON.stringify(parsed)),config,workspaceId),/Invalid verification evidence/);
  const output=path.join(root,'evidence-staged'),preview=await previewHistorySidecarImport(prepared.bytes,config,workspaceId,output,source);
  await importHistorySidecarArchive(prepared.bytes,config,workspaceId,output,source,preview.confirmation);
  assert.deepStrictEqual(await new VerificationStore(path.join(output,'verification'),workspaceId).evidence(runId),evidence);
 });
 it('round trips explicitly selected causal reports with linked verification endpoints',async()=>{
  const history=new HistoryStore(source,workspaceId);await history.acquireWriterLease();
  try{
   const session=await history.startSession();sessionId=session.id;
   const initial=await history.storeContent('initial\n'),changed=await history.storeContent('changed\n');
   const append=async(sequence:number,kind:'session-start'|'workspace-baseline'|'modify'|'session-end',extra:object={})=>
    history.append({schemaVersion:1,id:randomUUID(),workspaceId,sessionId,sequence,timestamp:Date.now(),kind,...extra},100);
   await append(1,'session-start');await append(2,'workspace-baseline',{metadata:{files:'1',complete:'true'}});
   await history.snapshot(sessionId,2,{'src/a.ts':initial},true);
   await append(3,'modify',{path:'src/a.ts',previousHash:initial,contentHash:changed});
   await append(4,'session-end');await history.endSession(session);
  }finally{await history.releaseWriterLease();}
  const verification=new VerificationStore(path.join(source,'verification'),workspaceId);
  const passed=randomUUID(),failed=randomUUID(),otherFailed=randomUUID(),profileFingerprint=hashContent('profile');
  const before=createVerificationState({'src/a.ts':hashContent('initial\n')},true,0);
  const after=createVerificationState({'src/a.ts':hashContent('changed\n')},true,0);
  for(const [id,result,start] of [[passed,'passed',30],[failed,'failed',50],[otherFailed,'failed',70]] as const){
   const state=result==='passed'?before:after;
   await verification.append({schemaVersion:1,kind:'started',runId:id,workspaceId,sessionId,profileId:'unit',profileFingerprint,startedAt:start,before:state});
   await verification.append({schemaVersion:1,kind:'completed',runId:id,workspaceId,profileId:'unit',
    endedAt:start+10,durationMs:10,result,exitCode:result==='passed'?0:1,after:state,stateRelation:'exact'});
   for(const phase of ['before','after'] as const)await verification.appendHistoryLink({schemaVersion:1,kind:'endpoint-link',
    workspaceId,runId:id,phase,sessionId,sequence:result==='passed'?2:3,rootCount:1,fingerprint:state.fingerprint,linkedAt:start});
  }
  const investigation=await buildRegressionInvestigation(history,verification,failed,[]);
  assert.equal(investigation.passingRunId,passed);
  const causal=new CausalResultStore(source,workspaceId);
  const result={status:'inconclusive' as const,units:[],observations:[],cleanup:'complete' as const};
  const filePlan=createFileCausalChangePlan(investigation);
  await causal.add(investigation,result,filePlan);
  await causal.add(investigation,result);
  await causal.add({...investigation,failingRunId:otherFailed},result,filePlan);
  const hunks=await deriveCausalHunks(investigation.changes[0]!,'initial\n','changed\n');
  const hunkPlan={...filePlan,mode:'hunk' as const,units:hunks,
   fingerprint:hashContent(JSON.stringify([1,'hunk',filePlan.investigationFingerprint,hunks]))};
  assert.equal(hunks[0]?.kind,'hunk');
  await causal.add(investigation,result,hunkPlan);
  const forgedUnits=hunks.map(unit=>({...unit,id:hashContent('forged')}));
  await causal.add(investigation,result,{...hunkPlan,units:forgedUnits,
   fingerprint:hashContent(JSON.stringify([1,'hunk',filePlan.investigationFingerprint,forgedUnits]))});
  const privateInvestigation={...investigation,changes:[{...investigation.changes[0]!,path:'Private/hidden.ts'}]};
  await causal.add(privateInvestigation,result,createFileCausalChangePlan(privateInvestigation));
  const report=(await causal.list()).reports.find(row=>row.failingRunId===failed&&row.unitPlan?.fingerprint===filePlan.fingerprint)!;
  const legacy=(await causal.list()).reports.find(row=>row.schemaVersion===1)!;
  assert.ok(report);
  assert.ok(legacy);
  const note=await new DevelopmentMemoryStore(source,workspaceId).add('Review causal evidence',
   {kind:'causal',reportId:report.id},async()=>true,'experiment');
  assert.equal(note.schemaVersion,6);
  const legacyNote=await new DevelopmentMemoryStore(source,workspaceId).add('Legacy report reference',
   {kind:'causal',reportId:legacy.id},async()=>true,'experiment');
  config.patterns=['private/**'];
  const old=await prepareHistorySidecarArchive(config,{verification:true,memory:false});
  assert.equal(old.summary.schemaVersion,2);assert.equal(old.summary.causal,undefined);
  await assert.rejects(prepareHistorySidecarArchive(config,{verification:false,memory:true,causal:true}),/Select/);
  const withoutReports=await prepareHistorySidecarArchive(config,{verification:true,memory:true});
  assert.ok(!withoutReports.summary.memory?.some(item=>item.id===note.id));
  const prepared=await prepareHistorySidecarArchive(config,{verification:true,memory:true,causal:true,verificationEvidence:true});
  assert.equal(prepared.summary.schemaVersion,4);assert.equal(prepared.summary.causal?.length,3);
  assert.ok(prepared.summary.memory?.some(item=>item.id===note.id));
  assert.ok(!prepared.summary.memory?.some(item=>item.id===legacyNote.id));
  const tampered=JSON.parse(prepared.bytes.toString()) as {memory:{id:string;evidence:{reportId?:string}}[]};
  tampered.memory.find(item=>item.id===note.id)!.evidence.reportId=randomUUID();
  assert.throws(()=>inspectHistorySidecarArchive(Buffer.from(JSON.stringify(tampered)),config,workspaceId),/unlinked memory/);
  tampered.memory.find(item=>item.id===note.id)!.evidence.reportId=legacy.id;
  assert.throws(()=>inspectHistorySidecarArchive(Buffer.from(JSON.stringify(tampered)),config,workspaceId),/unlinked memory/);
  assert.equal(prepared.summary.omitted.causal,3);
  const data=JSON.parse(prepared.bytes.toString()) as {causal:{id:string;failingRunId:string;fingerprint:string}[]};
  data.causal.push({...data.causal[0]!});
  assert.throws(()=>inspectHistorySidecarArchive(Buffer.from(JSON.stringify(data)),config,workspaceId),/Duplicate/);
  data.causal.pop();data.causal[0]!.failingRunId=randomUUID();
  assert.throws(()=>inspectHistorySidecarArchive(Buffer.from(JSON.stringify(data)),config,workspaceId),/unlinked/);
  data.causal[0]!.failingRunId=otherFailed;
  assert.throws(()=>inspectHistorySidecarArchive(Buffer.from(JSON.stringify(data)),config,workspaceId),/unlinked/);
  const badLink=JSON.parse(prepared.bytes.toString()) as {verification:{links:{runId:string;phase:string;sequence:number}[]}};
  badLink.verification.links.find(link=>link.runId===failed&&link.phase==='before')!.sequence=2;
  assert.throws(()=>inspectHistorySidecarArchive(Buffer.from(JSON.stringify(badLink)),config,workspaceId),/unlinked/);
  const output=path.join(root,'causal-staged'),preview=await previewHistorySidecarImport(prepared.bytes,config,workspaceId,output,source);
  await assert.rejects(importHistorySidecarArchive(prepared.bytes,config,workspaceId,output,source,'0'.repeat(64)),/confirmation/);
  await importHistorySidecarArchive(prepared.bytes,config,workspaceId,output,source,preview.confirmation);
  assert.deepStrictEqual((await new CausalResultStore(output,workspaceId).list()).reports,prepared.summary.causal);
  const withoutEvidence=await prepareHistorySidecarArchive(config,{verification:true,memory:false,causal:true});
  assert.equal(withoutEvidence.summary.schemaVersion,4);assert.equal(withoutEvidence.summary.verification?.evidence,undefined);
 });
 it('exports only explicitly selected completed tasks linked to included notes',async()=>{
  const taskStore=new TaskActivityStore(path.join(source,'black-box'),workspaceId),taskId=randomUUID();
  await taskStore.append({schemaVersion:1,kind:'started',workspaceId,runId:taskId,sessionId,taskCategory:'npm',startedAt:10});
  await taskStore.append({schemaVersion:1,kind:'completed',workspaceId,runId:taskId,endedAt:20,durationMs:10,outcome:'passed',exitCode:0});
  const unused=randomUUID(),incomplete=randomUUID();
  await taskStore.append({schemaVersion:1,kind:'started',workspaceId,runId:unused,sessionId,taskCategory:'shell',startedAt:30});
  await taskStore.append({schemaVersion:1,kind:'completed',workspaceId,runId:unused,endedAt:40,durationMs:10,outcome:'failed',exitCode:1});
  await taskStore.append({schemaVersion:1,kind:'started',workspaceId,runId:incomplete,sessionId,taskCategory:'other',startedAt:50});
  await new DevelopmentMemoryStore(source,workspaceId).add('Task note',{kind:'task',sessionId,runId:taskId},async()=>true,'task');
  await new DevelopmentMemoryStore(source,workspaceId).add('Incomplete task note',{kind:'task',sessionId,runId:incomplete},async()=>true,'task');
  const prepared=await prepareHistorySidecarArchive(config,{verification:true,memory:true});
  assert.ok(!prepared.summary.memory?.some(note=>note.text==='Task note'));
  const selected=await prepareHistorySidecarArchive(config,{verification:false,memory:true,taskEvidence:true});
  assert.equal(selected.summary.schemaVersion,5);assert.equal(selected.summary.tasks?.length,2);
  assert.ok(selected.summary.memory?.some(note=>note.text==='Task note'));
  assert.ok(!selected.summary.memory?.some(note=>note.text==='Incomplete task note'));
  const tampered=JSON.parse(selected.bytes.toString()) as {tasks:{runId:string;workspaceId:string}[];memory:{evidence:{kind:string;runId?:string;sessionId?:string}}[]};
  tampered.tasks[0]!.workspaceId='b'.repeat(64);
  assert.throws(()=>inspectHistorySidecarArchive(Buffer.from(JSON.stringify(tampered)),config,workspaceId),/Unlinked/);
  tampered.tasks[0]!.workspaceId=workspaceId;tampered.tasks.pop();
  assert.throws(()=>inspectHistorySidecarArchive(Buffer.from(JSON.stringify(tampered)),config,workspaceId),/Incomplete/);
  tampered.tasks=JSON.parse(selected.bytes.toString()).tasks as typeof tampered.tasks;tampered.tasks.push(...tampered.tasks);
  assert.throws(()=>inspectHistorySidecarArchive(Buffer.from(JSON.stringify(tampered)),config,workspaceId),/Duplicate/);
  tampered.tasks=JSON.parse(selected.bytes.toString()).tasks as typeof tampered.tasks;
  tampered.memory.find(n=>n.evidence.kind==='task')!.evidence.sessionId=randomUUID();
  assert.throws(()=>inspectHistorySidecarArchive(Buffer.from(JSON.stringify(tampered)),config,workspaceId),/unlinked memory/);
  const extra=JSON.parse(selected.bytes.toString()) as {tasks:{runId:string}[]};
  extra.tasks.push(...(await taskStore.entries()).filter(e=>e.runId===unused));
  assert.throws(()=>inspectHistorySidecarArchive(Buffer.from(JSON.stringify(extra)),config,workspaceId),/Unreferenced/);
  await assert.rejects(prepareHistorySidecarArchive(config,{verification:true,memory:false,taskEvidence:true}),/Select/);
  const output=path.join(root,'task-staged'),preview=await previewHistorySidecarImport(selected.bytes,config,workspaceId,output,source);
  await importHistorySidecarArchive(selected.bytes,config,workspaceId,output,source,preview.confirmation);
  assert.equal((await new TaskActivityStore(path.join(output,'black-box'),workspaceId).runs())[0]?.runId,taskId);
  assert.ok((await new DevelopmentMemoryStore(output,workspaceId).list()).notes.some(note=>note.text==='Task note'));
  assert.equal(await createMemoryTaskResolver(new HistoryStore(output,workspaceId,true))({kind:'task',sessionId,runId:taskId}),true);
  const policy=path.join(root,'task-policy.json');await fs.writeFile(policy,JSON.stringify({excludePatterns:[],rootPrefixes:[]}));
  const cli=path.join(__dirname,'../src/historyArchive.js'),common=['--store',source,'--workspace',workspaceId,'--policy',policy];
  const previewCli=JSON.parse((await exec(process.execPath,[cli,'sidecar-export-preview',...common,'--include','memory,task-evidence'])).stdout) as {schemaVersion:number;tasks:unknown[];digest:string};
  assert.equal(previewCli.schemaVersion,5);assert.equal(previewCli.tasks.length,2);
  await assert.rejects(exec(process.execPath,[cli,'sidecar-export-preview',...common,'--include','task-evidence']));
  const archive=path.join(root,'task-export.json'),cliArgs=[cli,'sidecar-export',...common,'--include','memory,task-evidence','--output',archive,'--confirm'];
  await assert.rejects(exec(process.execPath,[...cliArgs,'0'.repeat(64)]));
  await exec(process.execPath,[...cliArgs,previewCli.digest]);
  assert.equal(inspectHistorySidecarArchive(await fs.readFile(archive),config,workspaceId).summary.tasks?.length,2);
  const taskFile=path.join(source,'black-box','task-events-v1.jsonl'),original=await fs.readFile(taskFile);
  try{
   await fs.appendFile(taskFile,'{broken\n');
   const invalid=await prepareHistorySidecarArchive(config,{verification:false,memory:true,taskEvidence:true});
   assert.equal(invalid.summary.tasks?.length,0);assert.ok(!invalid.summary.memory?.some(n=>n.evidence.kind==='task'));
   assert.ok(invalid.summary.memory?.some(n=>n.evidence.kind==='event'),'unrelated evidence remains available');
  }finally{await fs.writeFile(taskFile,original);}
 });
 it('omits unselected sidecars and rejects tampered references, private notes and foreign workspaces',async()=>{
  const {bytes,summary}=await prepareHistorySidecarArchive(config,{verification:false,memory:true});
  assert.equal(summary.verification,null);assert.equal(summary.memory?.length,1);assert.equal(summary.omitted.memory,2);
  const parsed=JSON.parse(bytes.toString()) as {memory:{text:string;evidence:{eventId:string}}[]};
  parsed.memory[0]!.evidence.eventId='wrong';
  assert.throws(()=>inspectHistorySidecarArchive(Buffer.from(JSON.stringify(parsed)),config,workspaceId),/unlinked/);
  parsed.memory[0]!.evidence.eventId=eventId;parsed.memory[0]!.text='Authorization: Bearer abcdefghijklmnopqrstuvwxyz';
  assert.throws(()=>inspectHistorySidecarArchive(Buffer.from(JSON.stringify(parsed)),config,workspaceId),/private/);
  assert.throws(()=>inspectHistorySidecarArchive(bytes,config,'b'.repeat(64)));
  await assert.rejects(prepareHistorySidecarArchive(config,{verification:false,memory:false}),/Select/);
 });
 it('runs CLI preview, export, inspection and import through the compiled entry point',async()=>{
  const policy=path.join(root,'policy.json');await fs.writeFile(policy,JSON.stringify({excludePatterns:[],rootPrefixes:[]}));
  const cli=path.join(__dirname,'../src/historyArchive.js'),common=['--store',source,'--workspace',workspaceId,'--policy',policy];
  const preview=JSON.parse((await exec(process.execPath,[cli,'sidecar-export-preview',...common,'--include','verification,memory'])).stdout) as {digest:string};
  const causalPreview=JSON.parse((await exec(process.execPath,[cli,'sidecar-export-preview',...common,'--include','verification,causal'])).stdout) as {schemaVersion:number};
  assert.equal(causalPreview.schemaVersion,4);
  await assert.rejects(exec(process.execPath,[cli,'sidecar-export-preview',...common,'--include','causal']));
  const archive=path.join(root,'archive.json');
  await exec(process.execPath,[cli,'sidecar-export',...common,'--include','verification,memory','--output',archive,'--confirm',preview.digest]);
  const inspected=JSON.parse((await exec(process.execPath,[cli,'sidecar-inspect',...common,'--archive',archive])).stdout) as {digest:string};
  assert.equal(inspected.digest,preview.digest);
  const output=path.join(root,'cli-staged'),args=[...common,'--archive',archive,'--output',output];
  const staged=JSON.parse((await exec(process.execPath,[cli,'sidecar-import-preview',...args])).stdout) as {confirmation:string};
  await exec(process.execPath,[cli,'sidecar-import',...args,'--confirm',staged.confirmation]);
  assert.equal((await new DevelopmentMemoryStore(output,workspaceId).list()).notes.length,2);
 });
 it('keeps a failed sidecar import marked incomplete',async()=>{
  const prepared=await prepareHistorySidecarArchive(config,{verification:true,memory:true}),output=path.join(root,'cancelled');
  const plan=await previewHistorySidecarImport(prepared.bytes,config,workspaceId,output,source);
  await assert.rejects(importHistorySidecarArchive(prepared.bytes,config,workspaceId,output,source,plan.confirmation,
   ()=>existsSync(path.join(output,'verification'))),/cancelled|context changed/);
  assert.ok(await fs.stat(path.join(output,'.parallax-history-import-incomplete')));
  await assert.rejects(new HistoryStore(output,workspaceId,true).getSession(sessionId),/incomplete/);
 });
 it('rejects oversized verification files and endpoint links before export',async()=>{
  for(const name of ['verification-v1.jsonl','verification-history-links-v1.jsonl']){
   const file=path.join(source,'verification',name),original=await fs.readFile(file);
   await fs.truncate(file,8*1024*1024+1);
   await assert.rejects(prepareHistorySidecarArchive(config,{verification:true,memory:false}),/Unsafe verification sidecar/);
   await fs.writeFile(file,original);
  }
 });
 it('rejects linked verification files and endpoint links before export',async function(){
  for(const name of ['verification-v1.jsonl','verification-history-links-v1.jsonl']){
   const file=path.join(source,'verification',name),target=path.join(root,name);
   await fs.rename(file,target);
   try{await fs.symlink(target,file,'file');}
   catch(error){if(['EPERM','EACCES'].includes((error as NodeJS.ErrnoException).code??''))this.skip();throw error;}
   await assert.rejects(prepareHistorySidecarArchive(config,{verification:true,memory:false}),/Unsafe verification sidecar/);
   await fs.unlink(file);await fs.rename(target,file);
  }
 });
 it('rejects hard-linked verification files and endpoint links before export',async()=>{
  for(const name of ['verification-v1.jsonl','verification-history-links-v1.jsonl']){
   const file=path.join(source,'verification',name),target=path.join(root,name);
   await fs.link(file,target);
   try{await assert.rejects(prepareHistorySidecarArchive(config,{verification:true,memory:false}),/Unsafe verification sidecar/);}
   finally{await fs.unlink(target);}
  }
 });
});
