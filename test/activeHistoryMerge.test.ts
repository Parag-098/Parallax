import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as fsSync from 'fs';
import * as path from 'path';
import { createHash, randomUUID } from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { HistoryStore } from '../src/core/store';
import { prepareHistoryArchive } from '../src/core/historyArchive';
import { mergeActiveHistory, recoverActiveHistory } from '../src/core/activeHistoryMerge';
import { createVerificationState, VerificationStore } from '../src/core/verification';
import { DiagnosticActivityStore } from '../src/core/diagnosticActivity';
import { createMaintenanceFixtureDirectory, maintenanceFixtureParent } from './maintenanceFixture';

describe('additive active history merge',function(){
 this.timeout(120000);
 const workspaceId='a'.repeat(64);
 let root:string,first:ReturnType<typeof config>,second:ReturnType<typeof config>;
 function config(directory:string){return {directory,workspaceId,patterns:[],rootPrefixes:[]};}
 async function create(name:string,text:string){
  const directory=path.join(root,name);await createMaintenanceFixtureDirectory(directory);
  const store=new HistoryStore(directory,workspaceId);await store.acquireWriterLease();
  try{
   const session=await store.startSession(),hash=await store.storeContent(text);
   const base={schemaVersion:1 as const,workspaceId,sessionId:session.id,timestamp:Date.now()};
   await store.append({...base,id:randomUUID(),sequence:1,kind:'session-start'},100);
   await store.append({...base,id:randomUUID(),sequence:2,kind:'workspace-baseline'},100);
   await store.snapshot(session.id,2,{'src/a.ts':hash},true);
   await store.checkpoint(session.id,'baseline',2);
   await store.append({...base,id:randomUUID(),sequence:3,kind:'session-end'},100);
   await store.endSession(session);return session.id;
  }finally{await store.releaseWriterLease();}
 }
 let firstId:string,secondId:string;
 beforeEach(async()=>{
  root=await fs.realpath(await fs.mkdtemp(path.join(maintenanceFixtureParent(),'parallax-active-merge-')));
  firstId=await create('first','first');secondId=await create('second','second');
  first=config(path.join(root,'first'));second=config(path.join(root,'second'));
 });
 afterEach(async()=>{await fs.rm(root,{recursive:true,force:true});});
 it('adds closed sessions without replacing existing history or sidecars',async()=>{
  const incoming=await prepareHistoryArchive(second),sidecar=path.join(first.directory,'sidecar-private.json');
  await fs.writeFile(sidecar,'keep');
  const before=await fs.readFile(path.join(first.directory,`events-${firstId}.jsonl`));
  const preview=await mergeActiveHistory(first,incoming.bytes);
  assert.equal(preview.addedSessions,1);
  await assert.rejects(mergeActiveHistory(first,incoming.bytes,'0'.repeat(64)),/changed/);
  await mergeActiveHistory(first,incoming.bytes,preview.confirmation);
  const store=new HistoryStore(first.directory,workspaceId,true);
  assert.ok(await store.getSession(firstId));assert.ok(await store.getSession(secondId));
  assert.deepEqual(await fs.readFile(path.join(first.directory,`events-${firstId}.jsonl`)),before);
  assert.equal(await fs.readFile(sidecar,'utf8'),'keep');
  const duplicate=await mergeActiveHistory(first,incoming.bytes);assert.equal(duplicate.addedSessions,0);assert.equal(duplicate.duplicateSessions,1);
 });
 it('gates history after interruption and resumes idempotently with confirmation',async()=>{
  const incoming=await prepareHistoryArchive(second),preview=await mergeActiveHistory(first,incoming.bytes);
  await assert.rejects(mergeActiveHistory(first,incoming.bytes,preview.confirmation,()=>false,async()=>{throw new Error('injected failure');}),/injected failure/);
  const store=new HistoryStore(first.directory,workspaceId);
  await assert.rejects(store.getSession(firstId),/merge is pending/);
  await assert.rejects(store.acquireWriterLease(),/merge is pending/);
  const recovery=await recoverActiveHistory(first);assert.equal(recovery.confirmation,preview.confirmation);
  await assert.rejects(recoverActiveHistory(first,'0'.repeat(64)),/changed/);
  await recoverActiveHistory(first,recovery.confirmation);
  assert.ok(await store.getSession(secondId));
  await assert.rejects(recoverActiveHistory(first));
 });
 it('removes owned private stage files on cancellation before publication',async()=>{
  const incoming=await prepareHistoryArchive(second),preview=await mergeActiveHistory(first,incoming.bytes);
  let stage:string|undefined;
  const cancel=()=>{
   const name=fsSync.readdirSync(first.directory).find(item=>item.startsWith('.parallax-history-merge-stage-'));
   if(!name)return false;
   const candidate=path.join(first.directory,name);
   if(!fsSync.existsSync(path.join(candidate,'incoming.json')))return false;
   stage=candidate;return true;
  };
  await assert.rejects(mergeActiveHistory(first,incoming.bytes,preview.confirmation,cancel),/cancelled/);
  assert.ok(stage);await assert.rejects(fs.lstat(stage),{code:'ENOENT'});
  await assert.rejects(fs.lstat(path.join(first.directory,'.parallax-history-merge-pending')),{code:'ENOENT'});
  assert.ok(await new HistoryStore(first.directory,workspaceId,true).getSession(firstId));
 });
 it('rechecks cancellation immediately before publishing the pending journal',async()=>{
  const incoming=await prepareHistoryArchive(second),preview=await mergeActiveHistory(first,incoming.bytes);
  let checks=0;
  const cancel=()=>{
   const name=fsSync.readdirSync(first.directory).find(item=>item.startsWith('.parallax-history-merge-stage-'));
   if(!name||!fsSync.existsSync(path.join(first.directory,name,'journal.json')))return false;
   // Cancellation arrives while the final asynchronous lease check is running.
   return ++checks>=3;
  };
  await assert.rejects(mergeActiveHistory(first,incoming.bytes,preview.confirmation,cancel),/cancelled/);
  assert.ok(checks>=3);
  assert.equal(fsSync.readdirSync(first.directory).some(name=>name.startsWith('.parallax-history-merge-stage-')),false);
  await assert.rejects(fs.lstat(path.join(first.directory,'.parallax-history-merge-pending')),{code:'ENOENT'});
 });
 it('retains changed or unknown stage entries for inspection without publishing',async()=>{
  const incoming=await prepareHistoryArchive(second),preview=await mergeActiveHistory(first,incoming.bytes);
  let stage:string|undefined;
  const cancel=()=>{
   const name=fsSync.readdirSync(first.directory).find(item=>item.startsWith('.parallax-history-merge-stage-'));
   if(!name)return false;
   const candidate=path.join(first.directory,name),file=path.join(candidate,'incoming.json');
   if(!fsSync.existsSync(file))return false;
   stage=candidate;fsSync.writeFileSync(file,'changed by another writer');
   fsSync.writeFileSync(path.join(candidate,'unknown.txt'),'preserve');return true;
  };
  await assert.rejects(mergeActiveHistory(first,incoming.bytes,preview.confirmation,cancel),/retained private stage/);
  assert.ok(stage);
  assert.equal(await fs.readFile(path.join(stage,'incoming.json'),'utf8'),'changed by another writer');
  assert.equal(await fs.readFile(path.join(stage,'unknown.txt'),'utf8'),'preserve');
  await assert.rejects(fs.lstat(path.join(stage,'original.json')),{code:'ENOENT'});
  await assert.rejects(fs.lstat(path.join(first.directory,'.parallax-history-merge-pending')),{code:'ENOENT'});
 });
 it('orders sidecar writers before the pending marker and refuses recovery with an active writer',async()=>{
  const incoming=await prepareHistoryArchive(second),preview=await mergeActiveHistory(first,incoming.bytes);
  const verificationDir=path.join(first.directory,'verification'),lock=path.join(verificationDir,'verification-v1.jsonl.lock');
  await createMaintenanceFixtureDirectory(verificationDir);await fs.writeFile(lock,'active writer');
  await assert.rejects(mergeActiveHistory(first,incoming.bytes,preview.confirmation),/Verification writer/);
  assert.equal(await fs.readFile(lock,'utf8'),'active writer');
  await assert.rejects(fs.lstat(path.join(first.directory,'.parallax-history-merge-pending')),{code:'ENOENT'});
  await fs.unlink(lock);
  const verification=VerificationStore.forHistory(first.directory,workspaceId);
  let queued:Promise<unknown>|undefined;
  await assert.rejects(mergeActiveHistory(first,incoming.bytes,preview.confirmation,()=>false,async()=>{
   await fs.access(lock);
   await fs.access(path.join(first.directory,'memory-v1','.write-lock'));
   // A writer arriving after the maintenance locks must recheck the pending
   // marker when it eventually acquires its own lock.
   queued=verification.append({schemaVersion:1,kind:'started',runId:randomUUID(),workspaceId,
    profileId:'unit',startedAt:Date.now(),before:createVerificationState({},true,0)}).then(()=>undefined,error=>error);
   throw new Error('interrupted');
  }),/interrupted/);
  assert.match(String(await queued),/History merge is pending/);
  await fs.writeFile(lock,'active writer');
  await assert.rejects(recoverActiveHistory(first,preview.confirmation),/Verification writer/);
  assert.equal(await fs.readFile(lock,'utf8'),'active writer');
  await fs.unlink(lock);
  await recoverActiveHistory(first,preview.confirmation);
  assert.deepEqual(await verification.runs(),[]);
  assert.ok(await new HistoryStore(first.directory,workspaceId,true).getSession(secondId));
 });
 it('fences verification and diagnostic writes for every pending history operation',async()=>{
  const verification=VerificationStore.forHistory(first.directory,workspaceId);
  const diagnostics=DiagnosticActivityStore.forHistory(first.directory,workspaceId);
  const entry={schemaVersion:1 as const,kind:'started' as const,runId:randomUUID(),workspaceId,
   profileId:'unit',startedAt:Date.now(),before:createVerificationState({},true,0)};
  const observation={schemaVersion:1 as const,kind:'observation' as const,observationId:randomUUID(),workspaceId,
   sessionId:firstId,observedAt:Date.now(),sampledUris:1,
   diagnostics:{error:1,warning:0,information:0,hint:0},truncated:false};
  for(const [marker,reason] of [
   ['.parallax-history-merge-pending',/History merge is pending/],
   ['.parallax-history-import-incomplete',/History import is incomplete/],
   ['.parallax-history-deletion-pending',/History deletion is pending/],
  ] as const){
   const file=path.join(first.directory,marker);await fs.writeFile(file,'pending');
   try{await assert.rejects(verification.append(entry),reason);await assert.rejects(diagnostics.append(observation),reason);}
   finally{await fs.unlink(file);}
  }
  assert.deepEqual(await verification.runs(),[]);
  await verification.append(entry);
  assert.equal((await verification.runs()).length,1);
  await diagnostics.append(observation);
  assert.equal((await diagnostics.observations()).length,1);
 });
 it('stores exact filesystem identities and rejects unsafe legacy journal identities',async()=>{
  const incoming=await prepareHistoryArchive(second),preview=await mergeActiveHistory(first,incoming.bytes);
  await assert.rejects(mergeActiveHistory(first,incoming.bytes,preview.confirmation,()=>false,async()=>{throw new Error('stop');}),/stop/);
  const journal=path.join(first.directory,'.parallax-history-merge-pending','journal.json');
  const original=await fs.readFile(journal,'utf8');
  const value=JSON.parse(original) as {version:number;rootDev:number|string;rootIno:number|string;confirmation:string};
  assert.equal(value.version,2);assert.equal(typeof value.rootDev,'string');assert.equal(typeof value.rootIno,'string');
  const {confirmation:_confirmation,...body}=value;
  const unsafe={...body,version:1,rootDev:0,rootIno:Number.MAX_SAFE_INTEGER+1};
  const confirmation=createHash('sha256').update(JSON.stringify(unsafe)).digest('hex');
  await fs.writeFile(journal,JSON.stringify({...unsafe,confirmation}));
  await assert.rejects(recoverActiveHistory(first),/Invalid merge journal/);
  await fs.writeFile(journal,original);await recoverActiveHistory(first,preview.confirmation);
 });
 it('refuses active writers, conflicting identities and changed source during recovery',async()=>{
  const incoming=await prepareHistoryArchive(second),writer=new HistoryStore(first.directory,workspaceId);
  await writer.acquireWriterLease();try{await assert.rejects(mergeActiveHistory(first,incoming.bytes),/Stop recording/);}
  finally{await writer.releaseWriterLease();}
  const original=await prepareHistoryArchive(first),conflict=JSON.parse(original.bytes.toString()) as {sessions:{checkpoints:{name:string}[]}[]};
  conflict.sessions[0]!.checkpoints[0]!.name='different';
  await assert.rejects(mergeActiveHistory(first,Buffer.from(JSON.stringify(conflict))),/Conflicting session/);
  const preview=await mergeActiveHistory(first,incoming.bytes);
  await assert.rejects(mergeActiveHistory(first,incoming.bytes,preview.confirmation,()=>false,async()=>{throw new Error('stop');}),/stop/);
  const file=path.join(first.directory,`events-${firstId}.jsonl`);await fs.appendFile(file,'changed');
  await assert.rejects(recoverActiveHistory(first),/Source history changed/);
 });
 it('previews legacy storage without migrating or creating files and acquires locks before migration',async()=>{
  const incoming=await prepareHistoryArchive(second),schema=path.join(first.directory,'schema.json');
  await fs.writeFile(schema,JSON.stringify({version:1}));
  const before=await fs.readdir(first.directory),legacy=await fs.readFile(schema,'utf8');
  await mergeActiveHistory(first,incoming.bytes);
  assert.deepEqual(await fs.readdir(first.directory),before);assert.equal(await fs.readFile(schema,'utf8'),legacy);
  const writer=new HistoryStore(first.directory,workspaceId);await writer.acquireWriterLease();
  try{assert.equal(await fs.readFile(schema,'utf8'),legacy);await writer.storeContent('new content');
   assert.equal((JSON.parse(await fs.readFile(schema,'utf8')) as {version:number}).version,2);
  }finally{await writer.releaseWriterLease();}
 });
 it('rejects orphan snapshots before preview and during interrupted recovery',async()=>{
  const incoming=await prepareHistoryArchive(second),orphan=path.join(first.directory,`snapshot-${secondId}-99.json`);
  await fs.writeFile(orphan,'{}');
  await assert.rejects(mergeActiveHistory(first,incoming.bytes),/Unexpected snapshot/);
  await fs.unlink(orphan);
  const preview=await mergeActiveHistory(first,incoming.bytes);
  await assert.rejects(mergeActiveHistory(first,incoming.bytes,preview.confirmation,()=>false,async()=>{throw new Error('stop');}),/stop/);
  await fs.writeFile(orphan,'{}');
  await assert.rejects(recoverActiveHistory(first),/Unexpected snapshot/);
  await fs.unlink(orphan);await recoverActiveHistory(first,preview.confirmation);
 });
 it('runs active preview and apply through the CLI',async()=>{
  const incoming=await prepareHistoryArchive(second),archive=path.join(root,'incoming.json'),policy=path.join(root,'policy.json');
  await fs.writeFile(archive,incoming.bytes);await fs.writeFile(policy,JSON.stringify({excludePatterns:[],rootPrefixes:[]}));
  const execute=promisify(execFile),cli=path.resolve(__dirname,'../src/mergeHistory.js');
  const args=['--store',first.directory,'--workspace',workspaceId,'--policy',policy,'--archive',archive];
  const preview=JSON.parse((await execute(process.execPath,[cli,'active-preview',...args])).stdout) as {confirmation:string};
  await execute(process.execPath,[cli,'active-apply',...args,'--confirm',preview.confirmation]);
  assert.ok(await new HistoryStore(first.directory,workspaceId,true).getSession(secondId));
 });
});
