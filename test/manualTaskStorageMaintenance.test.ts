import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { HistoryStore } from '../src/core/store';
import { ManualAgentTaskStore } from '../src/core/manualAgentTasks';
import { compactStorage } from '../src/core/storageCompaction';
import { manageStorageGarbageCollection } from '../src/core/storageGarbageCollection';
import { createMaintenanceFixtureDirectory, maintenanceFixtureParent } from './maintenanceFixture';

describe('manual task closed-store maintenance',function(){
 this.timeout(120000);
 const workspaceId='a'.repeat(64);
 let root:string,source:string,output:string,quarantine:string,orphan:string,taskId:string;
 let config:{directory:string;workspaceId:string;patterns:string[];rootPrefixes:string[]};
 beforeEach(async()=>{
  root=await fs.realpath(await fs.mkdtemp(path.join(maintenanceFixtureParent(),'parallax-manual-maint-')));
  source=path.join(root,'store');output=path.join(root,'copy');quarantine=path.join(root,'quarantine');await createMaintenanceFixtureDirectory(source);
  config={directory:source,workspaceId,patterns:[],rootPrefixes:[]};
  const history=new HistoryStore(source,workspaceId);await history.acquireWriterLease();
  let start:{sessionId:string;sequence:number;checkpointId:string},end:typeof start;
  try{
   const session=await history.startSession(),content=await history.storeContent('recorded');orphan=await history.storeContent('orphan');
   const append=async(sequence:number,kind:'session-start'|'workspace-baseline'|'checkpoint'|'session-end',name?:string,checkpointId?:string)=>
    history.append({schemaVersion:1,id:randomUUID(),workspaceId,sessionId:session.id,sequence,timestamp:Date.now(),kind,
     ...(name?{name,metadata:{checkpointId:checkpointId!}}:{})},100);
   await append(1,'session-start');await append(2,'workspace-baseline');await history.snapshot(session.id,2,{'src/a.ts':content},true);
   const first=await history.checkpoint(session.id,'Before manual agent task',2);
   start={sessionId:session.id,sequence:2,checkpointId:first.id};await append(3,'checkpoint',first.name,first.id);
   const last=await history.checkpoint(session.id,'After manual agent task',3);
   end={sessionId:session.id,sequence:3,checkpointId:last.id};await append(4,'checkpoint',last.name,last.id);
   await append(5,'session-end');await history.endSession(session);
  }finally{await history.releaseWriterLease();}
  const tasks=new ManualAgentTaskStore(source,workspaceId),task=await tasks.start('tool','task',start!);taskId=task.id;
  await tasks.finish(taskId,'completed',end!);
 });
 afterEach(async()=>{await fs.rm(root,{recursive:true,force:true});});
 it('copies exact task records and preserves them during collection',async()=>{
  const original=await new ManualAgentTaskStore(source,workspaceId).list();
  const preview=await compactStorage(config,output);await compactStorage(config,output,preview.confirmation);
  assert.deepEqual(await new ManualAgentTaskStore(output,workspaceId).list(),original);
  for(const suffix of ['start','end']){
   const name=taskId+'.'+suffix+'.json';
   assert.deepEqual(await fs.readFile(path.join(output,'manual-agent-tasks-v1',name)),await fs.readFile(path.join(source,'manual-agent-tasks-v1',name)));
  }
  const q=await manageStorageGarbageCollection(config,quarantine,'quarantine');
  if(process.platform!=='linux'&&process.platform!=='win32'){
   await assert.rejects(manageStorageGarbageCollection(config,quarantine,'quarantine',q.confirmation),/Linux directory handles/);
   return;
  }
  await manageStorageGarbageCollection(config,quarantine,'quarantine',q.confirmation);
  assert.deepEqual(await new ManualAgentTaskStore(source,workspaceId).list(),original);
  await assert.rejects(fs.stat(path.join(source,'content',orphan)),{code:'ENOENT'});
 });
 it('refuses active locks and unlinked checkpoints without modifying records',async()=>{
  const dir=path.join(source,'manual-agent-tasks-v1'),lock=path.join(dir,'.write-lock');await fs.mkdir(lock);
  await assert.rejects(manageStorageGarbageCollection(config,quarantine,'quarantine'),/writer is active/);
  await assert.rejects(compactStorage(config,output),/Unsupported manual task/);await fs.rmdir(lock);
  const file=path.join(dir,taskId+'.start.json'),row=JSON.parse(await fs.readFile(file,'utf8')) as {start:{checkpointId:string}};
  row.start.checkpointId=randomUUID();await fs.writeFile(file,JSON.stringify(row));
  await assert.rejects(manageStorageGarbageCollection(config,quarantine,'quarantine'),/Unlinked manual task checkpoint/);
  await assert.rejects(fs.stat(quarantine),{code:'ENOENT'});
 });
});
