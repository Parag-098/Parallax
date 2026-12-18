import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { hashContent } from '../src/core/content';
import { deriveDevelopmentKnowledge, deriveProjectKnowledge } from '../src/core/developmentKnowledge';
import { visibleMemoryEventKeys, memoryEventKey } from '../src/core/developmentMemoryEvidence';
import { DevelopmentMemoryStore, MemoryEvidence } from '../src/core/developmentMemory';
import { HistoryStore } from '../src/core/store';
import { LocalInspection } from '../src/core/localInspection';
import { createVerificationState, VerificationStore } from '../src/core/verification';

describe('automatic development knowledge',()=>{
 it('fails closed for unknown root namespaces while permitting a verified literal single-root directory',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-knowledge-roots-'));
  try{
   const workspaceId=hashContent('roots'),history=new HistoryStore(root,workspaceId),session=await history.startSession();
   const hash=await history.storeContent('recorded'),common={schemaVersion:1 as const,workspaceId,sessionId:session.id,timestamp:1};
   const from='@012345abcdef/private/a.ts',to='@012345abcdef/public.ts';
   await history.append({...common,id:'start',sequence:1,kind:'session-start'},1000);
   await history.append({...common,id:'baseline',sequence:2,kind:'workspace-baseline'},1000);
   await history.snapshot(session.id,2,{[from]:hash},true);
   await history.append({...common,id:'rename',sequence:3,kind:'rename',oldPath:from,path:to},1000);
   await history.append({...common,id:'save',sequence:4,kind:'save',path:to,contentHash:hash},1000);
   const evidence={kind:'event' as const,sessionId:session.id,sequence:4,eventId:'save'};
   assert.equal((await visibleMemoryEventKeys(history,[evidence],['private/**'],[])).size,0);
   const inspection=new LocalInspection({directory:root,workspaceId,patterns:['private/**'],rootPrefixes:[]});
   try{
    const result=await inspection.execute('knowledge',{sessionId:session.id});
    assert.ok(!JSON.stringify(result).includes(to),'unscoped CLI policy cannot disclose a renamed root-relative exclusion');
   }finally{inspection.dispose();}
   const literal=await visibleMemoryEventKeys(history,[evidence],[],[],()=>false,true);
   assert.ok(literal.has(memoryEventKey(evidence)),'verified single-root paths are literal');
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
 it('links exact historical file content and checkpoint records without accepting forged evidence',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-memory-evidence-'));
  try{
   const workspaceId=hashContent('evidence'),history=new HistoryStore(root,workspaceId),session=await history.startSession();
   const hash=await history.storeContent('export const value = 1;');
   const common={schemaVersion:1 as const,workspaceId,sessionId:session.id,timestamp:100};
   await history.append({...common,id:'start',sequence:1,kind:'session-start'},1000);
   await history.append({...common,id:'baseline',sequence:2,kind:'workspace-baseline'},1000);
   await history.snapshot(session.id,2,{'src/a.ts':hash},true);
   await history.append({...common,id:'change',sequence:3,kind:'modify',path:'src/a.ts',contentHash:hash},1000);
   const checkpoint=await history.checkpoint(session.id,'ready',2);
   await history.append({...common,id:'checkpoint',sequence:4,kind:'checkpoint',name:'ready',metadata:{checkpointId:checkpoint.id}},1000);
   const file:Extract<MemoryEvidence,{kind:'event'}>={kind:'event',sessionId:session.id,sequence:3,eventId:'change',file:{path:'src/a.ts',contentHash:hash}};
   const point:Extract<MemoryEvidence,{kind:'event'}>={kind:'event',sessionId:session.id,sequence:4,eventId:'checkpoint',checkpointId:checkpoint.id};
   const forgedFile={...file,file:{path:'src/b.ts',contentHash:hash}},forgedPoint={...point,checkpointId:'other'};
   const keys=await visibleMemoryEventKeys(history,[file,point,forgedFile,forgedPoint],[],[]);
   assert.ok(keys.has(memoryEventKey(file))&&keys.has(memoryEventKey(point)));
   assert.ok(!keys.has(memoryEventKey(forgedFile))&&!keys.has(memoryEventKey(forgedPoint)));
   assert.equal((await visibleMemoryEventKeys(history,[file],['src/**'],[])).size,0);
   const memory=new DevelopmentMemoryStore(root,workspaceId);
   const note=await memory.add('Keep this state',point,async e=>(await visibleMemoryEventKeys(history,[e],[],[])).has(memoryEventKey(e as typeof point)));
   assert.equal(note.schemaVersion,4);assert.deepEqual((await memory.list()).notes[0]?.evidence,point);
   const knowledge=await deriveDevelopmentKnowledge(history,new VerificationStore(path.join(root,'verification'),workspaceId),session.id,[],[]);
   assert.deepEqual(knowledge.observations.find(o=>o.kind==='file-change')?.evidence,file);
   assert.deepEqual(knowledge.observations.find(o=>o.kind==='checkpoint')?.evidence,point);
   await fs.writeFile(path.join(root,'content',hash),'corrupted');
   assert.equal((await visibleMemoryEventKeys(history,[file],[],[])).size,0);
   const eventFile=path.join(root,`events-${session.id}.jsonl`),lines=(await fs.readFile(eventFile,'utf8')).trimEnd().split('\n');
   const altered=JSON.parse(lines[3]!) as {metadata:{checkpointId:string}};altered.metadata.checkpointId='missing';
   lines[3]=JSON.stringify(altered);await fs.writeFile(eventFile,lines.join('\n')+'\n');
   assert.equal((await visibleMemoryEventKeys(history,[point,{kind:'event',sessionId:session.id,sequence:4,eventId:'checkpoint'}],[],[])).size,0);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
 it('omits checkpoints outside the resolvable provenance window',async()=>{
  const workspaceId=hashContent('long knowledge'),sessionId='session-1';
  const events=Array.from({length:5001},(_,i)=>({schemaVersion:1,workspaceId,sessionId,id:`e-${i+1}`,
   sequence:i+1,timestamp:i+1,kind:i===0?'session-start':i===1?'workspace-baseline':i===4998||i===5000?'checkpoint':'snapshot'}));
  const history={workspaceId,getSession:async()=>({id:sessionId,workspaceId}),
   eventPage:async(_id:string,before:number,limit:number)=>events.filter(e=>e.sequence<before).slice(-limit)} as unknown as HistoryStore;
  const verification={workspaceId,runs:async()=>[]} as unknown as VerificationStore;
  const result=await deriveDevelopmentKnowledge(history,verification,sessionId,[],[]);
  assert.equal(result.incomplete,true);
  assert.deepStrictEqual(result.observations.map(item=>item.evidence),[{kind:'event',sessionId,sequence:4999,eventId:'e-4999'}]);
 });
 it('derives evidence-linked observations without exposing excluded origins or writing history',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-knowledge-'));
  try{
   const id=hashContent('knowledge'),history=new HistoryStore(root,id),session=await history.startSession();
   const hash=await history.storeContent('source never included in summaries');
   const common={schemaVersion:1 as const,workspaceId:id,sessionId:session.id,timestamp:100};
   await history.append({...common,id:'start',sequence:1,kind:'session-start'},1000);
   await history.append({...common,id:'baseline',sequence:2,kind:'workspace-baseline'},1000);
   await history.snapshot(session.id,2,{'src/a.ts':hash,'private/a.ts':hash},true);
   await history.append({...common,id:'visible',sequence:3,kind:'modify',path:'src/a.ts',contentHash:hash},1000);
   await history.append({...common,id:'hidden',sequence:4,kind:'rename',oldPath:'private/a.ts',path:'src/copied.ts'},1000);
   await history.append({...common,id:'checkpoint',sequence:5,kind:'checkpoint',name:'private name'},1000);
   const verification=new VerificationStore(path.join(root,'verification'),id),runId=randomUUID();
   const state=createVerificationState({'src/a.ts':hash},true,0);
   await verification.append({schemaVersion:1,kind:'started',runId,workspaceId:id,sessionId:session.id,profileId:'tests',startedAt:100,before:state});
   await verification.append({schemaVersion:1,kind:'completed',runId,workspaceId:id,profileId:'tests',endedAt:110,durationMs:10,result:'failed',exitCode:1,after:state,stateRelation:'exact'});
   const before=await history.events(session.id);
   const result=await deriveDevelopmentKnowledge(history,verification,session.id,['private/**'],[]);
   assert.deepStrictEqual(result.observations.map(item=>item.kind).sort(),['checkpoint','file-change','verification']);
   assert.ok(result.incomplete);
   const output=JSON.stringify(result);assert.ok(!output.includes('src/copied.ts')&&!output.includes('private name')&&!output.includes('source never'));
   assert.ok(output.includes('failed'));
   const checkpoint=result.observations.find(item=>item.kind==='checkpoint')!.evidence;
   assert.equal(checkpoint.kind,'event');
   const keys=await visibleMemoryEventKeys(history,[checkpoint],['private/**'],[]);
   if(checkpoint.kind==='event')assert.ok(keys.has(memoryEventKey(checkpoint)));
   assert.deepStrictEqual(await history.events(session.id),before);
   const inspection=new LocalInspection({directory:root,workspaceId:id,patterns:['private/**'],rootPrefixes:[]});
   try{
    assert.deepStrictEqual((await inspection.execute('knowledge',{sessionId:session.id})).data,result);
    const project=await deriveProjectKnowledge(history,verification,['private/**'],[]);
    assert.equal(project.sessionsReviewed,1);assert.deepStrictEqual(project.observations,result.observations);
    assert.deepStrictEqual((await inspection.execute('knowledge')).data,project);
   }
   finally{inspection.dispose();}
   await assert.rejects(deriveDevelopmentKnowledge(history,verification,session.id,[],[],()=>true),/cancelled/);
   await assert.rejects(deriveDevelopmentKnowledge(history,new VerificationStore(root,hashContent('other')),session.id,[],[]),/different workspaces/);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
});
