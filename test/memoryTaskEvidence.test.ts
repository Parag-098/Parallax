import { strict as assert } from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { hashContent } from '../src/core/content';
import { HistoryStore } from '../src/core/store';
import { TaskActivityStore } from '../src/core/taskActivity';
import { DevelopmentMemoryStore, validateMemoryDraft } from '../src/core/developmentMemory';
import { createMemoryTaskResolver, workspaceMemoryTaskRuns } from '../src/core/developmentMemoryEvidence';
import { manageMemory } from '../src/core/managedMemory';

describe('observed task memory evidence',()=>{
 it('validates completed workspace/session task links and supports confirmed CLI notes',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-task-memory-')),workspaceId=hashContent('task memory');
  const history=new HistoryStore(root,workspaceId),tasks=new TaskActivityStore(path.join(root,'black-box'),workspaceId);
  try{
   const session=await history.startSession(),other=await history.startSession(),runId=randomUUID(),open=randomUUID();
   await tasks.append({schemaVersion:1,kind:'started',workspaceId,runId,sessionId:session.id,taskCategory:'npm',startedAt:100});
   await tasks.append({schemaVersion:1,kind:'completed',workspaceId,runId,endedAt:120,durationMs:20,outcome:'passed',exitCode:0});
   await tasks.append({schemaVersion:1,kind:'started',workspaceId,runId:open,sessionId:session.id,taskCategory:'shell',startedAt:130});
   const evidence={kind:'task' as const,runId,sessionId:session.id},resolve=createMemoryTaskResolver(history);
   assert.equal(await resolve(evidence),true);assert.equal(await resolve({...evidence,sessionId:other.id}),false);
   assert.equal(await resolve({...evidence,runId:open}),false);assert.equal((await workspaceMemoryTaskRuns(history)).length,1);
   assert.throws(()=>validateMemoryDraft(workspaceId,{text:'Note',evidence:{...evidence,output:'private'}}));
   assert.throws(()=>validateMemoryDraft(workspaceId,{text:'Note',evidence:{...evidence,runId:'bad'}}));
   const config={directory:root,workspaceId,patterns:[],rootPrefixes:[]},draft={text:'Task passed',category:'task',evidence};
   const preview=await manageMemory(config,'add',draft);assert.ok('confirmation' in preview);
   const added=await manageMemory(config,'add',draft,preview.confirmation);assert.ok('id' in added);
   const notes=(await new DevelopmentMemoryStore(root,workspaceId).list()).notes;
   assert.equal(notes[0]?.schemaVersion,5);assert.deepEqual(notes[0]?.evidence,evidence);
   const policy=path.join(root,'policy.json'),request=path.join(root,'request.json');
   await fs.writeFile(policy,JSON.stringify({excludePatterns:[],rootPrefixes:[]}));await fs.writeFile(request,JSON.stringify(draft));
   const cli=await promisify(execFile)(process.execPath,[path.join(__dirname,'../src/manage.js'),'memory-add-preview','--store',root,'--workspace',workspaceId,'--policy',policy,'--request',request]);
   assert.match((JSON.parse(cli.stdout) as {confirmation:string}).confirmation,/^[a-f0-9]{64}$/);
   await fs.rm(path.join(root,'black-box','task-events-v1.jsonl'));
   assert.equal(await resolve(evidence),false);await assert.rejects(()=>manageMemory(config,'add',draft,preview.confirmation),/unavailable/);
  }finally{await history.releaseWriterLease();await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
 });
});
