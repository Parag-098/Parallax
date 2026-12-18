import { strict as assert } from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { regressionMutationAttribution } from '../src/core/mutationAttributionSources';
import { GenericAgentReportStore } from '../src/core/genericAgentReports';
import type { HistoryStore } from '../src/core/store';
import { attributeMutation, describeMutationAttribution, prepareMutationAttribution } from '../src/core/mutationAttribution';
import type { HistoryEvent } from '../src/core/model';
import type { GenericAgentReport } from '../src/core/genericAgentReports';
import type { AgentTurnSummary } from '../src/core/agentActivity';
import type { CopilotSessionBoundary } from '../src/core/copilotSessionBoundaries';
import type { CursorSessionBoundary } from '../src/core/cursorSessionBoundaries';
import type { ClineTaskBoundary } from '../src/core/clineTaskBoundaries';

const event:HistoryEvent={schemaVersion:1,id:'event',workspaceId:'workspace',sessionId:'session',
 sequence:4,timestamp:150,kind:'save',path:'src/file.ts'};
const report=(agent:string,taskKey:string):GenericAgentReport=>({schemaVersion:1,source:'generic-reporter',
 workspaceId:'workspace',observationId:taskKey,agent,taskKey,kind:'change-reported',observedAt:160,
 evidence:{sessionId:'session',eventId:'event',sequence:4,path:'src/file.ts'}});
const turn=(key:string,start:number,end?:number):AgentTurnSummary=>({providerSessionKey:'provider',turnKey:key,
 startedAt:start, ...(end===undefined?{}:{endedAt:end}),state:end===undefined?'open':'interrupted'});
const boundary=(agent:string,taskKey:string,kind:'started'|'completed'|'failed'|'interrupted',observedAt:number):GenericAgentReport=>({
 schemaVersion:1,source:'generic-reporter',workspaceId:'workspace',observationId:kind,agent,taskKey,kind,observedAt
});
const empty={reports:[],codex:[],claude:[],manual:[]};

describe('mutation attribution',()=>{
 it('keeps observed saves separate from authorship and matches exact event references',()=>{
  const evidence=prepareMutationAttribution({...empty,reports:[report('Agent','a')]});
  assert.equal(attributeMutation(event,evidence)?.status,'reported');
  assert.equal(attributeMutation({...event,id:'other'},evidence)?.status,'unknown');
  assert.equal(attributeMutation({...event,path:'other.ts'},evidence)?.status,'unknown');
  assert.equal(attributeMutation({...event,kind:'git-head'},evidence),undefined);
  assert.match(describeMutationAttribution(attributeMutation(event,evidence)!),/Recorded save.*Reported by Agent.*unverified/);
 });
 it('labels overlapping tasks ambiguous and never turns time overlap into authorship',()=>{
  const one=prepareMutationAttribution({...empty,codex:[turn('a',100,200)]});
  assert.equal(attributeMutation(event,one)?.status,'temporal');
  const overlap=prepareMutationAttribution({...empty,codex:[turn('a',100,200),turn('b',140,180)]});
  assert.equal(attributeMutation(event,overlap)?.status,'ambiguous');
  assert.equal(attributeMutation({...event,kind:'modify'},prepareMutationAttribution(empty))?.status,'unknown');
  const competing=prepareMutationAttribution({...empty,reports:[report('Agent','a'),report('Other','b')]});
  assert.equal(attributeMutation(event,competing)?.status,'ambiguous');
  const reportedOverlap=prepareMutationAttribution({...empty,reports:[report('Agent','a')],codex:[turn('a',100,200),turn('b',140,180)]});
  const attribution=attributeMutation(event,reportedOverlap)!;
  assert.equal(attribution.status,'ambiguous');assert.deepEqual(attribution.reporters,['Agent']);
  assert.match(describeMutationAttribution(attribution),/Ambiguous attribution.*unverified/);
 });
 it('marks interrupted or missing boundaries and incomplete source coverage conservatively',()=>{
  const open=prepareMutationAttribution({...empty,codex:[turn('a',100)],incomplete:true});
  assert.equal(attributeMutation(event,open)?.incomplete,true);
  assert.equal(attributeMutation({...event,timestamp:4_000_000},open)?.status,'unknown');
  const invalid=prepareMutationAttribution({...empty,codex:[turn('b',200,100)]});
  assert.equal(attributeMutation(event,invalid)?.status,'unknown');
  assert.equal(attributeMutation(event,invalid)?.incomplete,true);
 });
 it('deduplicates repeated reports from the same task',()=>{
  const evidence=prepareMutationAttribution({...empty,reports:[report('Agent','a'),report('Agent','a')]});
  assert.equal(attributeMutation(event,evidence)?.status,'reported');
 });
 it('uses unique generic task boundaries only as unverified timing evidence',()=>{
  const start=boundary('Agent','a','started',100),end=boundary('Agent','a','completed',200);
  const evidence=prepareMutationAttribution({...empty,reports:[start,end]});
  const temporal=attributeMutation(event,evidence)!;
  assert.equal(temporal.status,'temporal');assert.equal(temporal.incomplete,false);
  assert.match(describeMutationAttribution(temporal),/Time overlap.*Unverified task.*Agent/);
  assert.equal(attributeMutation({...event,timestamp:201},evidence)?.status,'unknown');
  const own=prepareMutationAttribution({...empty,reports:[start,end,report('Agent','a')]});
  assert.equal(attributeMutation(event,own)?.status,'reported');
  assert.deepEqual(attributeMutation(event,own)?.overlapping,[]);
  const other=prepareMutationAttribution({...empty,reports:[start,end,report('Other','b')]});
  const mixed=attributeMutation(event,other)!;
  assert.equal(mixed.status,'ambiguous');
  assert.match(describeMutationAttribution(mixed),/report unverified.*time overlap/);
  const provider=prepareMutationAttribution({...empty,reports:[report('Agent','a')],codex:[turn('b',100,200)]});
  assert.equal(attributeMutation(event,provider)?.status,'ambiguous');
 });
 it('withholds ambiguous generic boundaries and caps unfinished tasks',()=>{
  const start=boundary('Agent','a','started',100),end=boundary('Agent','a','failed',200);
  for(const reports of [[end],[start,start,end],[start,end,end],[start,boundary('Agent','a','interrupted',99)]]){
   const attribution=attributeMutation(event,prepareMutationAttribution({...empty,reports}))!;
   assert.equal(attribution.status,'unknown');assert.equal(attribution.incomplete,true);
  }
  const open=prepareMutationAttribution({...empty,reports:[start]});
  assert.equal(attributeMutation(event,open)?.status,'temporal');assert.equal(attributeMutation(event,open)?.incomplete,true);
  assert.equal(attributeMutation({...event,timestamp:3_600_101},open)?.status,'unknown');
 });
 it('reads generic task boundaries from the local sidecar for investigation',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-attribution-boundaries-'));
  try{
   const workspaceId='a'.repeat(64),reports=new GenericAgentReportStore(root,workspaceId);
   const start=await reports.append({agent:'Agent',taskKey:'b'.repeat(64),kind:'started'},async()=>true);
   await reports.append({agent:'Agent',taskKey:'b'.repeat(64),kind:'completed'},async()=>true);
   const mutation:HistoryEvent={...event,workspaceId,kind:'modify',timestamp:start.observedAt,contentHash:'hash'};
   const history={workspaceId,storageDirectory:root,eventPage:async()=>[mutation]} as unknown as HistoryStore;
   const changes=[{id:'change',path:'src/file.ts',kind:'modified' as const,afterHash:'hash'}];
   const attribution=(await regressionMutationAttribution(history,path.join(root,'black-box'),'session',1,4,changes,()=>true)).change;
   assert.equal(attribution?.status,'temporal');
   assert.match(describeMutationAttribution(attribution!),/Time overlap.*Unverified task.*Agent/);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
 it('distinguishes a recorded Parallax recovery from unverified reports and time overlap',()=>{
  const evidence=prepareMutationAttribution({...empty,reports:[report('Agent','a')],codex:[turn('turn',100,200)]});
  const recovery:HistoryEvent={...event,kind:'modify',contentHash:'a'.repeat(64),metadata:{operation:'parallax-recovery'}};
  const attribution=attributeMutation(recovery,evidence)!;
  assert.equal(attribution.status,'observed');
  assert.match(describeMutationAttribution(attribution),/Parallax recovery recorded.*unverified/);
  assert.equal(attributeMutation({...recovery,kind:'save'},evidence)?.status,'ambiguous');
  assert.equal(attributeMutation({...recovery,contentHash:undefined},prepareMutationAttribution(empty))?.status,'unknown');
  assert.equal(attributeMutation({...recovery,metadata:{operation:'other'}},prepareMutationAttribution(empty))?.status,'unknown');
  assert.equal(attributeMutation({...recovery,kind:'delete',contentHash:undefined},prepareMutationAttribution(empty))?.status,'observed');
 });
 it('treats overlapping provider sessions and resumed tasks as temporal evidence',()=>{
  const common={schemaVersion:1 as const,workspaceId:'workspace',observationId:'id',sessionKey:'key'};
  const copilot:CopilotSessionBoundary[]=[{...common,adapter:'copilot-cli',kind:'session-started',observedAt:100},
   {...common,adapter:'copilot-cli',kind:'session-ended',observedAt:200}];
  const cursor:CursorSessionBoundary[]=[{...common,adapter:'cursor',kind:'session-started',observedAt:120},
   {...common,adapter:'cursor',kind:'session-ended',observedAt:180}];
  const cline:ClineTaskBoundary[]=[{schemaVersion:1,adapter:'cline',workspaceId:'workspace',observationId:'id',taskKey:'task',kind:'task-resumed',observedAt:130},
   {schemaVersion:1,adapter:'cline',workspaceId:'workspace',observationId:'id2',taskKey:'task',kind:'task-cancelled',observedAt:170}];
  assert.equal(attributeMutation(event,prepareMutationAttribution({...empty,copilot}))?.status,'temporal');
  const overlap=attributeMutation(event,prepareMutationAttribution({...empty,copilot,cursor,cline}));
  assert.equal(overlap?.status,'ambiguous');assert.deepEqual(new Set(overlap?.overlapping),new Set(['Copilot CLI','Cursor','Cline']));
 });
 it('omits rename evidence when the original path is currently excluded',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-attribution-'));
  try{
   const renamed:HistoryEvent={...event,workspaceId:'a'.repeat(64),kind:'rename',oldPath:'private.ts',contentHash:'hash'};
   const history={workspaceId:'a'.repeat(64),storageDirectory:root,eventPage:async()=>[renamed]} as unknown as HistoryStore;
   const changes=[{id:'change',path:'src/file.ts',kind:'modified' as const,afterHash:'hash'}];
   assert.deepEqual(await regressionMutationAttribution(history,path.join(root,'black-box'),'session',1,4,changes,p=>p!=='private.ts'),{});
   assert.equal((await regressionMutationAttribution(history,path.join(root,'black-box'),'session',1,4,changes,()=>true)).change?.status,'unknown');
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
 it('attributes a removed source to its recorded rename without exposing excluded destinations',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-rename-attribution-'));
  try{
   const workspaceId='a'.repeat(64);
   await fs.writeFile(path.join(root,'session-session.json'),JSON.stringify({id:'session',workspaceId}));
   const renamed:HistoryEvent={...event,workspaceId,kind:'rename',oldPath:'src/old.ts',path:'src/new.ts'};
   const history={workspaceId,storageDirectory:root,eventPage:async()=>[renamed]} as unknown as HistoryStore;
   await new GenericAgentReportStore(root,workspaceId).append({agent:'Agent',taskKey:'b'.repeat(64),kind:'change-reported',
    evidence:{sessionId:'session',eventId:'event',sequence:4,path:'src/new.ts'}},async()=>true);
   const changes=[{id:'removed',path:'src/old.ts',kind:'removed' as const,beforeHash:'old'}];
   const result=await regressionMutationAttribution(history,root,'session',1,4,changes,()=>true);
   assert.equal(result.removed?.status,'reported');
   assert.deepEqual(await regressionMutationAttribution(history,root,'session',1,4,changes,p=>p!=='src/new.ts'),{});
   const added=[{id:'added',path:'src/new.ts',kind:'added' as const,afterHash:'new'}];
   assert.deepEqual(await regressionMutationAttribution(history,root,'session',1,4,added,()=>true),{});
   renamed.contentHash='new';
   const paired=await regressionMutationAttribution(history,root,'session',1,4,[...changes,...added],()=>true);
   assert.equal(paired.removed?.status,'reported');assert.equal(paired.added?.status,'reported');
   renamed.sessionId='foreign';
   assert.deepEqual(await regressionMutationAttribution(history,root,'session',1,4,[...changes,...added],()=>true),{});
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
 it('does not attribute an older matching hash after a conflicting or hidden operation',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-attribution-conflict-'));
  try{
   const workspaceId='a'.repeat(64),earlier:HistoryEvent={...event,workspaceId,sequence:3,kind:'create',contentHash:'old'};
   const later:HistoryEvent={...event,workspaceId,sequence:4,kind:'modify',contentHash:'different'};
   const history={workspaceId,storageDirectory:root,eventPage:async()=>[earlier,later]} as unknown as HistoryStore;
   const changes=[{id:'change',path:'src/file.ts',kind:'modified' as const,afterHash:'old'}];
   assert.deepEqual(await regressionMutationAttribution(history,root,'session',1,4,changes,()=>true),{});
   later.kind='rename';later.oldPath='src/file.ts';later.path='private.ts';
   assert.deepEqual(await regressionMutationAttribution(history,root,'session',1,4,changes,p=>p!=='private.ts'),{});
   later.kind='save';later.path='src/file.ts';delete later.oldPath;later.contentHash='old';later.previousHash='old';
   assert.equal((await regressionMutationAttribution(history,root,'session',1,4,changes,()=>true)).change?.status,'unknown');
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
});
