import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as path from 'path';
import { createHash, randomUUID } from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { HistoryStore } from '../src/core/store';
import { createMaintenanceDirectoryGuard, directoryIdentity, manageStorageGarbageCollection as manage, unlinkVerified, withVerifiedMaintenanceDirectory } from '../src/core/storageGarbageCollection';
import { VerificationStore, createVerificationState } from '../src/core/verification';
import { DevelopmentMemoryStore } from '../src/core/developmentMemory';
import { withExclusiveSidecarMaintenance } from '../src/core/sidecarMaintenanceLease';
import { WindowsMaintenanceSession } from '../src/core/windowsMaintenanceNative';
import { createMaintenanceFixtureDirectory, maintenanceFixtureParent } from './maintenanceFixture';

describe('closed-store garbage collection',function(){
 this.timeout(120000);
 const itMutates=process.platform==='linux'||process.platform==='win32'?it:it.skip;
 const workspaceId='a'.repeat(64);
 let temp:string,root:string,quarantine:string,used:string,orphan:string,other:string;
 let config:{directory:string;workspaceId:string;patterns:string[];rootPrefixes:string[]};
 const content=(hash:string)=>path.join(root,'content',hash);
 const blob=(hash:string)=>path.join(quarantine,'blobs',hash);
 const exists=async(file:string)=>fs.access(file).then(()=>true,()=>false);
 beforeEach(async()=>{
  temp=await fs.realpath(await fs.mkdtemp(path.join(maintenanceFixtureParent(),'parallax-gc-')));
  root=path.join(temp,'store');quarantine=path.join(temp,'quarantine');await createMaintenanceFixtureDirectory(root);
  config={directory:root,workspaceId,patterns:[],rootPrefixes:[]};
  const store=new HistoryStore(root,workspaceId);
  await store.acquireWriterLease();
  try{
   const session=await store.startSession();
   used=await store.storeContent('used');orphan=await store.storeContent('orphan');other=await store.storeContent('other');
   for(const [sequence,kind] of [[1,'session-start'],[2,'workspace-baseline'],[3,'session-end']] as const)
    await store.append({schemaVersion:1,id:randomUUID(),workspaceId,sessionId:session.id,sequence,timestamp:Date.now(),kind},100);
   await store.snapshot(session.id,2,{'src/a.ts':used},true);await store.endSession(session);
  }finally{await store.releaseWriterLease();}
 });
 afterEach(async()=>{await fs.rm(temp,{recursive:true,force:true});});
 const preview=async(operation:'quarantine'|'restore'|'purge')=>manage(config,quarantine,operation);
 const execute=async(operation:'quarantine'|'restore'|'purge')=>{
  const p=await preview(operation);return manage(config,quarantine,operation,p.confirmation);
 };
 it('refuses to unlink a replacement with identical bytes and a different identity',async()=>{
  const name='owned-test',file=path.join(root,name),saved=path.join(root,'original-test'),bytes=Buffer.from('same content');
  await fs.writeFile(file,bytes);
  const original=await fs.lstat(file,{bigint:true});
  await fs.rename(file,saved);await fs.writeFile(file,bytes);
  const replacement=await fs.lstat(file,{bigint:true});
  assert.notEqual(replacement.ino,original.ino);
  const native=process.platform==='win32'?new WindowsMaintenanceSession():undefined;
  try{
   await assert.rejects(unlinkVerified(root,await directoryIdentity(root),name,createHash('sha256').update(bytes).digest('hex'),
    bytes.length,undefined,native,original),/identity changed/);
   assert.deepEqual(await fs.readFile(file),bytes);assert.deepEqual(await fs.readFile(saved),bytes);
  }finally{native?.dispose();}
 });
 it('rejects a directory whose identity changed before mutation',async()=>{
  const directory=path.join(temp,'directory');await fs.mkdir(directory);
  const info=await fs.lstat(directory,{bigint:true});
  const identity={dev:info.dev.toString(),ino:info.ino.toString()};
  await fs.rename(directory,directory+'-old');await fs.mkdir(directory);
  let called=false;
  await assert.rejects(withVerifiedMaintenanceDirectory(directory,identity,async()=>{called=true;}),/changed/);
  assert.equal(called,false);
 });
 it('pins Linux directories across a symlink swap during mutation',async function(){
  if(process.platform!=='linux')this.skip();
  const directory=path.join(temp,'directory'),moved=directory+'-old',outside=path.join(temp,'outside');
  await fs.mkdir(directory);await fs.mkdir(outside);
  const info=await fs.lstat(directory,{bigint:true});
  const identity={dev:info.dev.toString(),ino:info.ino.toString()};
  await assert.rejects(withVerifiedMaintenanceDirectory(directory,identity,async base=>{
   await fs.rename(directory,moved);await fs.symlink(outside,directory,'dir');
   await fs.writeFile(path.join(base,'probe'),'pinned');
  }),/Unsafe maintenance directory|changed/);
  assert.equal(await exists(path.join(outside,'probe')),false);
  assert.equal(await fs.readFile(path.join(moved,'probe'),'utf8'),'pinned');
 });
 it('refuses writable mutation directories and writable ancestors',async function(){
  if(process.platform!=='linux')this.skip();
  const parent=path.join(temp,'shared'),directory=path.join(parent,'private');
  await fs.mkdir(parent);await fs.mkdir(directory,{mode:0o700});
  const identity=async(name:string)=>{const info=await fs.lstat(name,{bigint:true});
   return {dev:info.dev.toString(),ino:info.ino.toString()};};
  let called=false;
  await fs.chmod(directory,0o777);
  await assert.rejects(withVerifiedMaintenanceDirectory(directory,await identity(directory),async()=>{called=true;}),/protected/);
  await fs.chmod(directory,0o700);await fs.chmod(parent,0o777);
  await assert.rejects(withVerifiedMaintenanceDirectory(directory,await identity(directory),async()=>{called=true;}),/ancestry/);
  assert.equal(called,false);
  await fs.chmod(parent,0o1777);
  await withVerifiedMaintenanceDirectory(directory,await identity(directory),async()=>{called=true;});
  assert.equal(called,true);
  await assert.rejects(withVerifiedMaintenanceDirectory(parent,await identity(parent),async()=>undefined),/protected/);
  await withVerifiedMaintenanceDirectory(parent,await identity(parent),async()=>undefined,true);
 });
 it('allows preview and refuses mutations without Linux directory handles',async function(){
  if(process.platform==='linux'||process.platform==='win32')this.skip();
  const p=await preview('quarantine');assert.equal(p.files,2);
  await assert.rejects(manage(config,quarantine,'quarantine',p.confirmation),/require Linux directory handles/);
  assert.equal(await exists(quarantine),false);assert.equal(await exists(content(orphan)),true);
 });
 it('quarantines, restores and purges on Windows with native handles',async function(){
  if(process.platform!=='win32')this.skip();
  this.timeout(120000);
  const p=await preview('quarantine');await manage(config,quarantine,'quarantine',p.confirmation);
  assert.equal(await exists(content(orphan)),false);assert.equal(await fs.readFile(blob(orphan),'utf8'),'orphan');
  await execute('restore');assert.equal(await fs.readFile(content(orphan),'utf8'),'orphan');
  const second=quarantine+'-second',q=await manage(config,second,'quarantine');
  await manage(config,second,'quarantine',q.confirmation);
  const purge=await manage(config,second,'purge');await manage(config,second,'purge',purge.confirmation);
  assert.equal(await exists(path.join(second,'blobs',orphan)),false);
 });
 itMutates('quarantines only unreferenced blobs and restores exact bytes',async()=>{
  const p=await preview('quarantine');assert.equal(p.files,2);assert.equal(await exists(quarantine),false);
  await assert.rejects(manage(config,quarantine,'quarantine','0'.repeat(64)),/preview changed/);
  await manage(config,quarantine,'quarantine',p.confirmation);
  assert.equal(await exists(content(used)),true);assert.equal(await exists(content(orphan)),false);
  assert.equal(await fs.readFile(blob(orphan),'utf8'),'orphan');
  await execute('restore');
  assert.equal(await fs.readFile(content(orphan),'utf8'),'orphan');
  assert.equal(await fs.readFile(content(other),'utf8'),'other');
  assert.equal(await exists(blob(orphan)),false);
  await assert.rejects(preview('purge'),/not eligible/);
 });
 it('retains a replacement moved during the Linux deletion race',async function(){
  if(process.platform!=='linux')this.skip();
  const native=require('fs/promises') as typeof import('fs/promises'),rename=native.rename;
  let swapped:string|undefined;
  Object.defineProperty(native,'rename',{configurable:true,writable:true,value:async(from:string,to:string)=>{
   if(!swapped&&to.startsWith('/proc/self/fd/')&&to.endsWith('/content')&&
    (from.endsWith('/'+orphan)||from.endsWith('/'+other))){
    swapped=from;await rename(from,from+'-saved');await fs.writeFile(from,'replacement');
   }
   await rename(from,to);
  }});
  try{
   const p=await preview('quarantine');
   await assert.rejects(manage(config,quarantine,'quarantine',p.confirmation),/retained staging directory/);
   assert.ok(swapped);
   const stages=(await fs.readdir(path.join(root,'content'))).filter(name=>name.startsWith('.gc-removing-'));
   assert.equal(stages.length,1);
   assert.equal(await fs.readFile(path.join(root,'content',stages[0]!,'content'),'utf8'),'replacement');
  }finally{Object.defineProperty(native,'rename',{configurable:true,writable:true,value:rename});}
 });
 itMutates('rejects content publication after collection between legacy writes',async()=>{
  const store=new HistoryStore(root,workspaceId);
  const hash=await store.storeContent('unleased content');
  await execute('quarantine');
  assert.equal(await exists(content(hash)),false);
  const session=await store.startSession();
  const event={schemaVersion:1 as const,id:randomUUID(),workspaceId,sessionId:session.id,sequence:1,timestamp:Date.now(),kind:'create' as const,path:'a.ts',contentHash:hash};
  await assert.rejects(store.append(event,100),/Referenced content is missing/);
  await assert.rejects(store.snapshot(session.id,1,{'a.ts':hash}),/Referenced content is missing/);
  assert.deepEqual(await store.events(session.id),[]);
 });
 it('rejects corrupt references, including changes during a held lease',async()=>{
  const store=new HistoryStore(root,workspaceId);await store.acquireWriterLease();
  try{
   const session=await store.startSession(),hash=await store.storeContent('abc');
   const event={schemaVersion:1 as const,id:randomUUID(),workspaceId,sessionId:session.id,sequence:1,timestamp:Date.now(),kind:'create' as const,path:'a.ts',contentHash:hash};
   await store.append(event,100);
   await fs.writeFile(content(hash),'xyz');
   await assert.rejects(store.append({...event,id:randomUUID(),sequence:2},100),/integrity/);
   await assert.rejects(store.snapshot(session.id,1,{'a.ts':hash}),/integrity/);
   assert.equal((await store.events(session.id)).length,1);
  }finally{await store.releaseWriterLease();}
 });
 itMutates('coordinates supported sidecars and preserves their bytes and references',async()=>{
  const store=new HistoryStore(root,workspaceId),session=(await store.sessionsPage()).items[0]!;
  const dir=path.join(root,'verification'),verification=new VerificationStore(dir,workspaceId);
  const runId=randomUUID(),state=createVerificationState({},true,0);
  await verification.append({schemaVersion:1,kind:'started',runId,workspaceId,sessionId:session.id,profileId:'unit',startedAt:10,before:state});
  await verification.append({schemaVersion:1,kind:'completed',runId,workspaceId,profileId:'unit',endedAt:20,durationMs:10,result:'passed',exitCode:0,after:state,stateRelation:'exact'});
  const memory=new DevelopmentMemoryStore(root,workspaceId);
  await memory.add('Verified decision',{kind:'verification',runId},async()=>true);
  const verificationFile=path.join(dir,'verification-v1.jsonl'),original=await fs.readFile(verificationFile);
  const before=await memory.list(),p=await preview('quarantine');
  assert.equal(p.files,2);
  await manage(config,quarantine,'quarantine',p.confirmation);
  assert.deepEqual(await fs.readFile(verificationFile),original);assert.deepEqual(await memory.list(),before);
  await execute('purge');assert.equal(await exists(content(used)),true);
  assert.deepEqual(await fs.readFile(verificationFile),original);
 });
 it('refuses active sidecar locks and unsupported sidecar formats',async()=>{
  const dir=path.join(root,'verification');await fs.mkdir(dir);
  const lock=path.join(dir,'verification-v1.jsonl.lock');await fs.writeFile(lock,'{}');
  await assert.rejects(preview('quarantine'),/Verification writer/);
  await fs.unlink(lock);await fs.mkdir(path.join(root,'memory-v1'));
  const memoryLock=path.join(root,'memory-v1','.write-lock');await fs.mkdir(memoryLock);
  await assert.rejects(preview('quarantine'),/Memory writer/);
  await fs.rmdir(memoryLock);
  await fs.writeFile(path.join(dir,'verification-recovery-links-v1.jsonl'),'{}\n');
  await assert.rejects(preview('quarantine'),/Unsupported sidecar/);
 });
 it('blocks real sidecar writers while maintenance owns their locks',async function(){
  this.timeout(15000);
  const verification=new VerificationStore(path.join(root,'verification'),workspaceId);
  const memory=new DevelopmentMemoryStore(root,workspaceId),runId=randomUUID();
  const native=process.platform==='win32'?new WindowsMaintenanceSession():undefined;
  const guard=createMaintenanceDirectoryGuard(native),info=await fs.lstat(root,{bigint:true});
  const pin=await guard.pin(root,{dev:info.dev.toString(),ino:info.ino.toString()});
  try{await withExclusiveSidecarMaintenance(root,async()=>undefined,async check=>{
   const results=await Promise.allSettled([
    verification.append({schemaVersion:1,kind:'started',runId,workspaceId,profileId:'unit',startedAt:10,before:createVerificationState({},true,0)}),
    memory.add('Blocked',{kind:'verification',runId},async()=>true),
   ]);
   assert.ok(results.every(result=>result.status==='rejected'));await check();
  },guard);}finally{try{await pin.dispose();}finally{native?.dispose();}}
  assert.equal((await memory.list()).notes.length,0);assert.equal((await verification.runs()).length,0);
 });
 itMutates('purges only after a separate preview and rejects stale confirmations',async()=>{
  await execute('quarantine');
  const p=await preview('purge');
  await assert.rejects(manage(config,quarantine,'purge','0'.repeat(64)),/preview changed/);
  assert.equal(await exists(blob(orphan)),true);
  await manage(config,quarantine,'purge',p.confirmation);
  assert.equal(await exists(blob(orphan)),false);assert.equal(await exists(content(used)),true);
  await assert.rejects(preview('restore'),/already finished/);
 });
 it('rejects active writers, unknown sidecars, changed previews and policy failures',async()=>{
  const p=await preview('quarantine');
  const writer=new HistoryStore(root,workspaceId);await writer.acquireWriterLease();
  try{await assert.rejects(preview('quarantine'),/recording/);}finally{await writer.releaseWriterLease();}
  await fs.writeFile(path.join(root,'unknown.json'),'{}');
  await assert.rejects(preview('quarantine'),/Unsupported/);
  await fs.unlink(path.join(root,'unknown.json'));
  await fs.writeFile(content(orphan),'changed');
  await assert.rejects(manage(config,quarantine,'quarantine',p.confirmation),/integrity/);
  await fs.writeFile(content(orphan),'orphan');
  await assert.rejects(manage(config,quarantine,'quarantine',p.confirmation,async()=>{throw new Error('policy changed');}),/policy changed/);
  assert.equal(await exists(quarantine),false);
 });
 itMutates('recovers interrupted writes and partial moves using the durable journal',async()=>{
  await execute('quarantine');
  await fs.unlink(path.join(quarantine,'quarantined'));
  await fs.writeFile(path.join(quarantine,'blobs','.gc-pending-'+orphan),'partial');
  await fs.writeFile(path.join(root,'content','.gc-pending-'+other),'partial');
  await fs.writeFile(path.join(quarantine,'.gc-pending-quarantined'),'partial');
  const p=await preview('restore');assert.equal(await exists(path.join(root,'content','.gc-pending-'+other)),true);
  await manage(config,quarantine,'restore',p.confirmation);
  assert.equal(await fs.readFile(content(orphan),'utf8'),'orphan');
  assert.equal(await fs.readFile(content(other),'utf8'),'other');
  assert.equal(await exists(path.join(root,'content','.gc-pending-'+other)),false);
 });
 itMutates('reports already-purged bytes when recovering an interrupted purge',async()=>{
  await execute('quarantine');
  const journal=JSON.parse(await fs.readFile(path.join(quarantine,'journal.json'),'utf8')) as {sha256:string};
  await fs.writeFile(path.join(quarantine,'purging'),journal.sha256);await fs.unlink(blob(orphan));
  const p=await preview('restore');
  assert.equal((p as {unrecoverableFiles?:number}).unrecoverableFiles,1);
  await manage(config,quarantine,'restore',p.confirmation);
  assert.equal(await exists(content(orphan)),false);assert.equal(await fs.readFile(content(other),'utf8'),'other');
 });
 itMutates('refuses to purge content referenced by a later closed session',async()=>{
  await execute('quarantine');
  const store=new HistoryStore(root,workspaceId);await store.acquireWriterLease();
  try{
   const session=await store.startSession();
   const restored=await store.storeContent('orphan');assert.equal(restored,orphan);
   for(const [sequence,kind] of [[1,'session-start'],[2,'session-end']] as const)
    await store.append({schemaVersion:1,id:randomUUID(),workspaceId,sessionId:session.id,sequence,timestamp:Date.now(),kind},100);
   await store.snapshot(session.id,1,{'src/new.ts':orphan},true);await store.endSession(session);
  }finally{await store.releaseWriterLease();}
  await assert.rejects(preview('purge'),/now referenced/);
  assert.equal(await exists(blob(orphan)),true);
 });
 itMutates('rejects altered journals, missing blobs, and unsafe paths',async()=>{
  await assert.rejects(manage(config,path.join(root,'nested'),'quarantine'),/outside/);
  await execute('quarantine');
  const journal=path.join(quarantine,'journal.json'),bytes=await fs.readFile(journal);
  await fs.writeFile(journal,'{}');await assert.rejects(preview('restore'),/journal/);
  await fs.writeFile(journal,bytes);await fs.unlink(blob(orphan));
  await assert.rejects(preview('restore'),/missing/);
 });
 itMutates('exposes preview-bound CLI operations',async()=>{
  const policy=path.join(temp,'policy.json');await fs.writeFile(policy,JSON.stringify({excludePatterns:[],rootPrefixes:[]}));
  const run=promisify(execFile),cli=path.resolve(__dirname,'../src/manage.js');
  const args=['--store',root,'--workspace',workspaceId,'--policy',policy,'--quarantine',quarantine];
  const p=JSON.parse((await run(process.execPath,[cli,'storage-quarantine-preview',...args])).stdout) as {confirmation:string};
  await run(process.execPath,[cli,'storage-quarantine',...args,'--confirm',p.confirmation]);
  assert.equal(await exists(blob(orphan)),true);
 });
});
