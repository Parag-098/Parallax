import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as path from 'path';
import { Readable, Writable } from 'stream';
import { randomUUID } from 'crypto';
import { runClineHook } from '../src/clineHook';
import { hashContent } from '../src/core/content';
import { ClineTaskBoundaryStore, parseClineTaskBoundary } from '../src/core/clineTaskBoundaries';
import { clineHookSetupFiles } from '../src/core/clineHookSetup';
import { compactStorage } from '../src/core/storageCompaction';
import { manageStorageGarbageCollection } from '../src/core/storageGarbageCollection';
import { HistoryStore } from '../src/core/store';
import { createMaintenanceFixtureDirectory, maintenanceFixtureParent } from './maintenanceFixture';

describe('Cline task boundary hooks',function(){
 this.timeout(120000);
 const workspaceId='a'.repeat(64);
 let root:string,workspace:string,storage:string,config:string;
 beforeEach(async()=>{
  root=await fs.realpath(await fs.mkdtemp(path.join(maintenanceFixtureParent(),'parallax-cline-')));
  workspace=path.join(root,'workspace');storage=path.join(root,'storage');config=path.join(storage,'black-box','cline-hook-config-v1.json');
  await fs.mkdir(workspace);await createMaintenanceFixtureDirectory(storage);await fs.mkdir(path.dirname(config));
  await fs.writeFile(config,JSON.stringify({schemaVersion:1,adapter:'cline',workspaceId,rootPathHash:hashContent(await fs.realpath(workspace))}));
  await fs.writeFile(path.join(path.dirname(config),'agent-hook-control-v1.json'),JSON.stringify({schemaVersion:1,workspaceId,enabled:true,updatedAt:Date.now()}));
 });
 afterEach(async()=>{await fs.rm(root,{recursive:true,force:true});});
 const payload=(hookName:string)=>{
  const key=hookName[0]!.toLowerCase()+hookName.slice(1);
  return {hookName,taskId:'private_task',workspaceRoots:[workspace],userId:'private-user',
   [key]:{taskMetadata:{taskId:'private_task',initialTask:'private prompt'}}};
 };
 async function invoke(input:unknown){
  let output='';const sink=new Writable({write(chunk,_encoding,done){output+=String(chunk);done();}});
  await runClineHook(['--config',config],Readable.from([JSON.stringify(input)]),sink);
  assert.equal(output,'{"cancel":false}\n');
 }
 it('records only consented exact-root task boundaries and hashes identity',async()=>{
  for(const name of ['TaskStart','TaskResume','TaskCancel','TaskComplete'])await invoke(payload(name));
  await invoke({...payload('TaskStart'),workspaceRoots:[root]});
  await invoke({...payload('TaskStart'),workspaceRoots:[workspace,root]});
  await invoke({...payload('TaskStart'),taskId:'different'});
  await fs.unlink(path.join(path.dirname(config),'agent-hook-control-v1.json'));await invoke(payload('TaskStart'));
  const rows=await new ClineTaskBoundaryStore(storage,workspaceId).entries();
  assert.equal(rows.length,4);assert.equal(new Set(rows.map(r=>r.taskKey)).size,1);
  assert.equal(new Set(rows.map(r=>r.kind)).size,4);
  for(const secret of ['private_task','private-user','private prompt',workspace])assert.ok(!JSON.stringify(rows).includes(secret));
  assert.notEqual(parseClineTaskBoundary(payload('TaskStart'),'b'.repeat(64)).taskKey,rows[0]!.taskKey);
 });
 it('generates platform-specific reviewable hook files',()=>{
  const files=clineHookSetupFiles(root,config);
  assert.equal(Object.keys(files).length,4);
  assert.ok(Object.values(files).every(text=>text.includes('clineHook.js')));
  assert.ok(Object.keys(files).every(name=>process.platform==='win32'?name.endsWith('.ps1'):!name.includes('.')));
  assert.throws(()=>clineHookSetupFiles('relative',config));
 });
 it('preserves boundaries in compaction and collection and refuses an active lock',async()=>{
  const history=new HistoryStore(storage,workspaceId);await history.acquireWriterLease();
  try{
   const session=await history.startSession(),common={schemaVersion:1 as const,workspaceId,sessionId:session.id,timestamp:1};
   await history.append({...common,id:randomUUID(),sequence:1,kind:'session-start'},100);
   await history.append({...common,id:randomUUID(),sequence:2,kind:'session-end'},100);
   await history.endSession(session);
  }finally{await history.releaseWriterLease();}
  await invoke(payload('TaskStart'));
  await fs.unlink(config);await fs.unlink(path.join(path.dirname(config),'agent-hook-control-v1.json'));
  await fs.rmdir(path.dirname(config));
  const dir=path.join(storage,'cline-task-boundaries-v1'),name=(await fs.readdir(dir))[0]!,bytes=await fs.readFile(path.join(dir,name));
  const policy={directory:storage,workspaceId,patterns:[],rootPrefixes:[]},output=path.join(root,'copy');
  const preview=await compactStorage(policy,output);await compactStorage(policy,output,preview.confirmation);
  assert.deepEqual(await fs.readFile(path.join(output,'cline-task-boundaries-v1',name)),bytes);
  const q=path.join(root,'q'),gc=await manageStorageGarbageCollection(policy,q,'quarantine');
  if(process.platform==='linux'||process.platform==='win32')await manageStorageGarbageCollection(policy,q,'quarantine',gc.confirmation);
  else await assert.rejects(manageStorageGarbageCollection(policy,q,'quarantine',gc.confirmation),/require Linux directory handles/);
  assert.deepEqual(await fs.readFile(path.join(dir,name)),bytes);
  await fs.mkdir(path.join(dir,'.write-lock'));
  await assert.rejects(manageStorageGarbageCollection(policy,path.join(root,'q2'),'quarantine'),/Cline boundary writer/);
  await assert.rejects(compactStorage(policy,path.join(root,'copy2')),/agent boundary|Cline boundary/);
 });
});
