import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { hashContent } from '../src/core/content';
import { HistoryStore } from '../src/core/store';
import { TerminalActivityStore } from '../src/core/terminalActivity';
import { DebugActivityStore, DebugObservation } from '../src/core/debugActivity';
import { DevelopmentMemoryStore, validateMemoryDraft } from '../src/core/developmentMemory';
import { createMemoryActivityResolver } from '../src/core/developmentMemoryEvidence';
import { manageMemory } from '../src/core/managedMemory';
import { inspectHistorySidecarArchive, prepareHistorySidecarArchive } from '../src/core/historySidecarArchive';

describe('activity-linked development memory',()=>{
 it('validates local observations, preview and archive omission without storing commands',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-memory-activity-'));
  try{
   const workspaceId=hashContent('activity workspace'),history=new HistoryStore(root,workspaceId);
   await history.acquireWriterLease();
   const session=await history.startSession();
   try{
    const common={schemaVersion:1 as const,workspaceId,sessionId:session.id,timestamp:1};
    for(const [sequence,kind] of [[1,'session-start'],[2,'workspace-baseline'],[3,'session-end']] as const)
     await history.append({...common,sequence,kind,id:randomUUID()},100);
    await history.snapshot(session.id,2,{},true);await history.endSession(session);
   }finally{await history.releaseWriterLease();}
   const dir=path.join(root,'black-box'),terminal=new TerminalActivityStore(dir,workspaceId),debug=new DebugActivityStore(dir,workspaceId);
   const runId=randomUUID(),debugRun=randomUUID(),observationId=randomUUID();
   await terminal.append({schemaVersion:1,kind:'started',workspaceId,sessionId:session.id,runId,startedAt:session.startedAt});
   await terminal.append({schemaVersion:1,kind:'completed',workspaceId,runId,endedAt:session.startedAt+20,exitCode:0});
   const observation:DebugObservation={schemaVersion:1,kind:'boundary',workspaceId,sessionId:session.id,
    runId:debugRun,observationId,phase:'started',observedAt:session.startedAt};
   await debug.append(observation);
   const terminalRef={kind:'terminal' as const,runId,sessionId:session.id};
   const debugRef={kind:'debug' as const,runId:debugRun,sessionId:session.id,observationId};
   const resolve=createMemoryActivityResolver(history);
   assert.equal(await resolve(terminalRef),true);assert.equal(await resolve(debugRef),true);
   assert.equal(await resolve({...debugRef,observationId:randomUUID()}),false);
   assert.equal(await resolve({...terminalRef,sessionId:randomUUID()}),false);
   const outsideRun=randomUUID();
   await terminal.append({schemaVersion:1,kind:'started',workspaceId,sessionId:session.id,runId:outsideRun,startedAt:session.startedAt-1});
   await terminal.append({schemaVersion:1,kind:'completed',workspaceId,runId:outsideRun,endedAt:session.startedAt,exitCode:0});
   assert.equal(await resolve({...terminalRef,runId:outsideRun}),false);
   assert.throws(()=>validateMemoryDraft(workspaceId,{text:'note',evidence:{...terminalRef,command:'private'}}));
   assert.throws(()=>validateMemoryDraft(workspaceId,{text:'note',evidence:{...debugRef,output:'private'}}));
   const config={directory:root,workspaceId,patterns:[],rootPrefixes:[]};
   const draft={text:'Terminal observation',evidence:terminalRef};
   const preview=await manageMemory(config,'add',draft);
   assert.equal((await new DevelopmentMemoryStore(root,workspaceId).list()).notes.length,0);
   if(!('confirmation' in preview)||!preview.confirmation)throw new Error('Missing preview');
   await manageMemory(config,'add',draft,preview.confirmation);
   const memory=new DevelopmentMemoryStore(root,workspaceId);
   const note=await memory.add('Debug observation',debugRef,async()=>true);
   assert.equal(note.schemaVersion,7);
   const archive=await prepareHistorySidecarArchive(config,{verification:false,memory:true});
   assert.equal(archive.summary.memory?.length,0);assert.equal(archive.summary.omitted.memory,2);
   const forged=JSON.parse(archive.bytes.toString()) as {memory:unknown[]};forged.memory.push(note);
   assert.throws(()=>inspectHistorySidecarArchive(Buffer.from(JSON.stringify(forged)),config,workspaceId),/unlinked/);
   await debug.append({...observation,observationId:randomUUID(),phase:'terminated',observedAt:session.startedAt+40});
   assert.equal(await resolve(debugRef),true);
   await debug.append({...observation,observationId:randomUUID(),observedAt:session.startedAt+50});
   assert.equal(await resolve(debugRef),false);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
});
