import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { HistoryStore } from '../src/core/store';
import { TaskActivityStore } from '../src/core/taskActivity';
import { TerminalActivityStore } from '../src/core/terminalActivity';
import { DiagnosticActivityStore } from '../src/core/diagnosticActivity';
import { AgentActivityStore, parseCodexHookEvent } from '../src/core/agentActivity';
import { ClaudeSessionBoundaryStore, parseClaudeSessionBoundary } from '../src/core/claudeSessionBoundaries';
import { compactStorage } from '../src/core/storageCompaction';
import { manageStorageGarbageCollection } from '../src/core/storageGarbageCollection';
import { createMaintenanceFixtureDirectory, maintenanceFixtureParent } from './maintenanceFixture';

describe('Black Box storage maintenance',function(){
 this.timeout(120000);
 const workspaceId='a'.repeat(64);
 let temp:string,root:string,blackBox:string,sessionId:string;
 beforeEach(async()=>{
  temp=await fs.realpath(await fs.mkdtemp(path.join(maintenanceFixtureParent(),'parallax-black-box-maintenance-')));
  root=path.join(temp,'store');blackBox=path.join(root,'black-box');
  await createMaintenanceFixtureDirectory(root);await fs.mkdir(blackBox);
  const history=new HistoryStore(root,workspaceId);await history.acquireWriterLease();
  try{
   const session=await history.startSession();sessionId=session.id;
   const common={schemaVersion:1 as const,workspaceId,sessionId,timestamp:1};
   await history.append({...common,id:randomUUID(),sequence:1,kind:'session-start'},100);
   await history.append({...common,id:randomUUID(),sequence:2,kind:'session-end'},100);
   await history.endSession(session);await history.storeContent('orphan');
  }finally{await history.releaseWriterLease();}
 });
 afterEach(async()=>{await fs.rm(temp,{recursive:true,force:true});});
 it('copies validated activity, excludes live authorization, and preserves original sidecars on collection',async()=>{
  await new TaskActivityStore(blackBox,workspaceId).append({schemaVersion:1,kind:'started',runId:randomUUID(),
   workspaceId,sessionId,taskCategory:'npm',startedAt:1});
  await new TerminalActivityStore(blackBox,workspaceId).append({schemaVersion:1,kind:'started',runId:randomUUID(),
   workspaceId,sessionId,startedAt:1});
  await new DiagnosticActivityStore(blackBox,workspaceId).append({schemaVersion:1,kind:'observation',
   observationId:randomUUID(),workspaceId,sessionId,observedAt:1,sampledUris:1,
   diagnostics:{error:1,warning:0,information:0,hint:0},truncated:false});
  await new AgentActivityStore(blackBox,workspaceId).append(parseCodexHookEvent({
   hook_event_name:'UserPromptSubmit',session_id:'session',turn_id:'turn'},workspaceId));
  await new ClaudeSessionBoundaryStore(blackBox,workspaceId).append(parseClaudeSessionBoundary({
   hook_event_name:'SessionStart',session_id:'secret'},workspaceId),async()=>true);
  await fs.writeFile(path.join(blackBox,'claude-hook-config-v1.json'),JSON.stringify({
   schemaVersion:1,adapter:'claude-code',workspaceId,rootPathHash:'b'.repeat(64)}));
  await fs.writeFile(path.join(blackBox,'agent-hook-control-v1.json'),JSON.stringify({
   schemaVersion:1,workspaceId,enabled:true,updatedAt:1}));
  const config={directory:root,workspaceId,patterns:[],rootPrefixes:[]},output=path.join(temp,'copy');
  const preview=await compactStorage(config,output);await compactStorage(config,output,preview.confirmation);
  for(const file of ['task-events-v1.jsonl','terminal-events-v1.jsonl','diagnostic-observations-v1.jsonl','agent-observations-v1.jsonl'])
   assert.deepEqual(await fs.readFile(path.join(output,'black-box',file)),await fs.readFile(path.join(blackBox,file)));
  for(const file of ['claude-hook-config-v1.json','agent-hook-control-v1.json'])
   await assert.rejects(fs.stat(path.join(output,'black-box',file)),{code:'ENOENT'});
  assert.equal((await new ClaudeSessionBoundaryStore(path.join(output,'black-box'),workspaceId).entries()).length,1);
  const quarantine=path.join(temp,'q'),gc=await manageStorageGarbageCollection(config,quarantine,'quarantine');
  assert.equal(gc.files,1);
  if(process.platform==='linux'||process.platform==='win32')await manageStorageGarbageCollection(config,quarantine,'quarantine',gc.confirmation);
  else await assert.rejects(manageStorageGarbageCollection(config,quarantine,'quarantine',gc.confirmation),/require Linux directory handles/);
  assert.equal((await new ClaudeSessionBoundaryStore(blackBox,workspaceId).entries()).length,1);
  assert.ok(await fs.readFile(path.join(blackBox,'agent-hook-control-v1.json')));
 });
 it('refuses active locks, corrupt records, and unknown entries',async()=>{
  const config={directory:root,workspaceId,patterns:[],rootPrefixes:[]},lock=path.join(blackBox,'task-events-v1.jsonl.lock');
  await fs.writeFile(lock,'{}');
  await assert.rejects(manageStorageGarbageCollection(config,path.join(temp,'q'),'quarantine'),/Black Box writer/);
  await fs.unlink(lock);await fs.writeFile(path.join(blackBox,'task-events-v1.jsonl'),'{"bad":true}\n');
  await assert.rejects(compactStorage(config,path.join(temp,'copy')));
  await fs.unlink(path.join(blackBox,'task-events-v1.jsonl'));await fs.writeFile(path.join(blackBox,'unknown'),'x');
  await assert.rejects(compactStorage(config,path.join(temp,'copy')),/Unsupported Black Box/);
 });
});
