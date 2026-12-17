import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { EventEmitter } from 'events';
import { Writable } from 'stream';
import { spawn, ChildProcess, SpawnOptions } from 'child_process';
import { hashContent } from '../src/core/content';
import { inventoryWorkspace } from '../src/core/inventory';
import { canonicalManifestFingerprint, createVerificationState, summarizeVerificationEntries, VerificationHistoryLink, VerificationRunCompleted, VerificationRunStarted, VerificationStore, verificationStateRelation } from '../src/core/verification';
import { compareVerificationManifestPaths, compareWithLastKnownWorkingState, latestPassingState } from '../src/core/lastKnownWorkingState';
import { isLastKnownWorkingStatePreviewWorkspace, isManagedLastKnownWorkingStatePreviewRoot, LAST_KNOWN_WORKING_STATE_PREVIEW_MARKER, MAX_LAST_KNOWN_WORKING_STATE_PREVIEW_MARKER_BYTES, parseLastKnownWorkingStatePreviewMarker, readLastKnownWorkingStatePreviewMarker, workspaceRecordingEnabled } from '../src/core/lastKnownWorkingStatePreview';
import { parseVerificationProfiles, resolveVerificationWorkingDirectory, runVerificationProcess, VerificationCancellationToken } from '../src/core/verificationExecution';
import { spawnWindowsJobController } from '../src/core/windowsJobRunner';

class CancellationToken implements VerificationCancellationToken{
 isCancellationRequested=false;
 private listeners=new Set<()=>void>();
 onCancellationRequested(listener:()=>void):{dispose():void}{this.listeners.add(listener);return{dispose:()=>this.listeners.delete(listener)};}
 cancel():void{this.isCancellationRequested=true;for(const listener of [...this.listeners])listener();}
}

class FakeUtilityProcess extends EventEmitter{
 kill():boolean{this.emit('close',null,'SIGKILL');return true;}
}

async function waitForFileText(file:string,timeoutMs=5000):Promise<string>{const deadline=Date.now()+timeoutMs;while(Date.now()<deadline){try{return await fs.readFile(file,'utf8');}catch{await new Promise(resolve=>setTimeout(resolve,10));}}throw new Error(`Timed out waiting for ${file}`);}

function testState(content='workspace'):ReturnType<typeof createVerificationState>{return createVerificationState({'src/index.ts':hashContent(content)},true,0);}
function started(workspaceId:string,runId=randomUUID(),state=testState(),startedAt=100):VerificationRunStarted{return{schemaVersion:1,kind:'started',runId,workspaceId,profileId:'unit',startedAt,before:state};}
function completed(start:VerificationRunStarted,after=testState(),result:'passed'|'failed'|'cancelled'|'timed-out'|'error'='passed'):VerificationRunCompleted{return{schemaVersion:1,kind:'completed',runId:start.runId,workspaceId:start.workspaceId,profileId:start.profileId,endedAt:start.startedAt+10,durationMs:10,result,...(result==='passed'?{exitCode:0}:{exitCode:1}),after,stateRelation:verificationStateRelation(start.before,after)};}
function summarizeForTest(start:VerificationRunStarted,end:VerificationRunCompleted):ReturnType<typeof summarizeVerificationEntries>[number]{return summarizeVerificationEntries([start,end])[0]!;}

describe('Parallax verification recorder',()=>{
 it('handles an asynchronous controller input failure during the initial write',async()=>{
  const error=Object.assign(new Error('broken pipe'),{code:'EPIPE'});
  const stdin=new Writable({write(_chunk,_encoding,callback){setImmediate(()=>callback(error));}});
  const child=Object.assign(new EventEmitter(),{stdin,kill:()=>true}) as unknown as ChildProcess;
  const controller=spawnWindowsJobController('example.exe',[],process.cwd(),()=>child);
  const observed=await new Promise<Error>(resolve=>controller.stdin!.once('error',resolve));
  assert.strictEqual(observed,error);assert.ok(stdin.destroyed);
 });
 it('builds a canonical, content-sensitive workspace fingerprint',()=>{
  const a=canonicalManifestFingerprint({'src/b.ts':hashContent('b'),'src/a.ts':hashContent('a')}),b=canonicalManifestFingerprint({'src/a.ts':hashContent('a'),'src/b.ts':hashContent('b')});
  assert.strictEqual(a,b);assert.notStrictEqual(a,canonicalManifestFingerprint({'src/a.ts':hashContent('changed'),'src/b.ts':hashContent('b')}));assert.throws(()=>canonicalManifestFingerprint({'../secret':hashContent('x')}),/manifest entry/);assert.throws(()=>canonicalManifestFingerprint({'src/a.ts':'bad'}),/manifest entry/);
 });

 it('distinguishes exact, changed, and incomplete workspace states',()=>{
  const before=testState(),same=testState(),changed=testState('later'),incomplete=createVerificationState({},false,1);
  assert.strictEqual(verificationStateRelation(before,same),'exact');assert.strictEqual(verificationStateRelation(before,changed),'spanned');assert.strictEqual(verificationStateRelation(before,incomplete),'incomplete');assert.strictEqual(verificationStateRelation(before,undefined),'incomplete');
 });

 it('detects workspace mutations with manifest-only file scans',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-verification-manifest-'));
  try{
   await fs.mkdir(path.join(root,'src'));await fs.writeFile(path.join(root,'src','a.ts'),'before');
   const beforeInventory=await inventoryWorkspace(root,[],{includeContents:false}),before=createVerificationState(beforeInventory.files,beforeInventory.complete,beforeInventory.omittedPaths.length);
   assert.deepStrictEqual(beforeInventory.contents,{});await fs.writeFile(path.join(root,'src','a.ts'),'after');
   const afterInventory=await inventoryWorkspace(root,[],{includeContents:false}),after=createVerificationState(afterInventory.files,afterInventory.complete,afterInventory.omittedPaths.length);
   assert.strictEqual(verificationStateRelation(before,after),'spanned');assert.notStrictEqual(before.fingerprint,after.fingerprint);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('classifies failed evidence only for an exact state and marks changed passes stale',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-verification-status-')),workspaceId=hashContent('workspace');
  try{
   const store=new VerificationStore(root,workspaceId),failed=started(workspaceId),stale=started(workspaceId,randomUUID(),testState('before'),200),incomplete=started(workspaceId,randomUUID(),createVerificationState({},false,1),300);
   await store.append(failed);await store.append(completed(failed,failed.before,'failed'));
   await store.append(stale);await store.append(completed(stale,testState('after')));
   await store.append(incomplete);await store.append(completed(incomplete,createVerificationState({},false,1)));
   const runs=await store.runs();assert.strictEqual(runs.find(run=>run.runId===failed.runId)!.status,'failed');assert.strictEqual(runs.find(run=>run.runId===stale.runId)!.status,'stale');assert.strictEqual(runs.find(run=>run.runId===incomplete.runId)!.status,'inconclusive');
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('finds the latest profile-specific passing state and compares current manifests',()=>{
  const workspaceId=hashContent('workspace'),first=started(workspaceId,randomUUID(),testState('first'),100),later=started(workspaceId,randomUUID(),testState('later'),200),other={...started(workspaceId,randomUUID(),testState('other-profile'),250),profileId:'integration'},failed=started(workspaceId,randomUUID(),testState('failed'),300),changed=started(workspaceId,randomUUID(),testState('old'),400);
  const runs=[summarizeForTest(first,completed(first,first.before)),summarizeForTest(later,completed(later,later.before)),summarizeForTest(other,completed(other,other.before)),summarizeForTest(failed,completed(failed,failed.before,'failed')),summarizeForTest(changed,completed(changed,testState('new')))];
  const latest=latestPassingState(runs,'unit');assert.ok(latest);assert.strictEqual(latest.profileId,'unit');assert.strictEqual(latest.verifiedAt,later.startedAt+10);assert.strictEqual(latest.fingerprint,later.before.fingerprint);
  assert.strictEqual(latestPassingState(runs,'integration')!.fingerprint,other.before.fingerprint);
  assert.strictEqual(compareWithLastKnownWorkingState(latest!,later.before),'matches');assert.strictEqual(compareWithLastKnownWorkingState(latest!,testState('edited')),'stale');assert.strictEqual(compareWithLastKnownWorkingState(latest!,createVerificationState({},false,1)),'inconclusive');assert.strictEqual(latestPassingState(runs,'missing'),undefined);
 });

 it('selects the most recently completed passing endpoint when runs overlap',()=>{
  const workspaceId=hashContent('workspace'),slow=started(workspaceId,randomUUID(),testState('slow'),100),
   fast=started(workspaceId,randomUUID(),testState('fast'),200);
  const slowEnd={...completed(slow,slow.before),endedAt:1000,durationMs:900};
  const runs=[summarizeForTest(fast,completed(fast,fast.before)),summarizeForTest(slow,slowEnd)];
  assert.equal(latestPassingState(runs,'unit')?.run.runId,slow.runId);
  assert.equal(latestPassingState([...runs].reverse(),'unit')?.fingerprint,slow.before.fingerprint);
 });

 it('compares verification path manifests deterministically with bounded change previews',()=>{
  const diff=compareVerificationManifestPaths({'same.ts':'a','changed.ts':'before','removed.ts':'old'},{'same.ts':'a','changed.ts':'after','added.ts':'new'});
  assert.deepStrictEqual(diff.counts,{added:1,removed:1,modified:1});assert.deepStrictEqual(diff.changes,[{path:'added.ts',kind:'added'},{path:'changed.ts',kind:'modified'},{path:'removed.ts',kind:'removed'}]);assert.strictEqual(diff.truncated,false);
  const bounded=compareVerificationManifestPaths({'a.ts':'1','b.ts':'1','c.ts':'1'},{'d.ts':'1','e.ts':'1','f.ts':'1'},2);assert.deepStrictEqual(bounded.counts,{added:3,removed:3,modified:0});assert.deepStrictEqual(bounded.changes.map(change=>change.path),['a.ts','b.ts']);assert.strictEqual(bounded.truncated,true);
  assert.deepStrictEqual(compareVerificationManifestPaths({},{}),{counts:{added:0,removed:0,modified:0},changes:[],truncated:false});assert.throws(()=>compareVerificationManifestPaths({}, {},0),/Path-diff preview/);assert.throws(()=>compareVerificationManifestPaths({}, {},101),/Path-diff preview/);
 });

 it('validates isolated Last Known Working State preview markers and temp roots',()=>{
  const root=path.join(os.tmpdir(),'parallax-causal-lkw-unit'),marker={schemaVersion:1,kind:'last-known-working-state-preview',workspaceId:'a'.repeat(64),runId:'00000000-0000-4000-8000-000000000001',fingerprint:'b'.repeat(64),token:'00000000-0000-4000-8000-000000000002'};
  assert.strictEqual(LAST_KNOWN_WORKING_STATE_PREVIEW_MARKER,'.parallax-lkw-preview.json');assert.strictEqual(isManagedLastKnownWorkingStatePreviewRoot(root,os.tmpdir()),true);assert.strictEqual(isManagedLastKnownWorkingStatePreviewRoot(path.join(os.tmpdir(),'nested','parallax-causal-lkw-unit'),os.tmpdir()),false);assert.strictEqual(isManagedLastKnownWorkingStatePreviewRoot(path.join(os.tmpdir(),'other-preview'),os.tmpdir()),false);assert.deepStrictEqual(parseLastKnownWorkingStatePreviewMarker(marker),marker);assert.strictEqual(isLastKnownWorkingStatePreviewWorkspace(root,marker,os.tmpdir()),true);assert.strictEqual(isLastKnownWorkingStatePreviewWorkspace(path.join(os.tmpdir(),'not-managed'),marker,os.tmpdir()),false);assert.strictEqual(parseLastKnownWorkingStatePreviewMarker({...marker,extra:'unexpected'}),undefined);assert.strictEqual(parseLastKnownWorkingStatePreviewMarker({...marker,token:'bad'}),undefined);assert.strictEqual(workspaceRecordingEnabled(true,true),false);assert.strictEqual(workspaceRecordingEnabled(true,false),true);assert.strictEqual(workspaceRecordingEnabled(false,false),false);
 });

 it('reads only bounded regular markers from managed temporary roots',async()=>{
  const managedRoot=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-causal-marker-read-')),ordinaryRoot=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-marker-unmanaged-')),marker={schemaVersion:1,kind:'last-known-working-state-preview',workspaceId:'c'.repeat(64),runId:'00000000-0000-4000-8000-000000000003',fingerprint:'d'.repeat(64),token:'00000000-0000-4000-8000-000000000004'},markerPath=path.join(managedRoot,LAST_KNOWN_WORKING_STATE_PREVIEW_MARKER);
  try{
   await fs.writeFile(markerPath,JSON.stringify(marker));assert.deepStrictEqual(await readLastKnownWorkingStatePreviewMarker(managedRoot),marker);
   await fs.writeFile(path.join(ordinaryRoot,LAST_KNOWN_WORKING_STATE_PREVIEW_MARKER),JSON.stringify(marker));assert.strictEqual(await readLastKnownWorkingStatePreviewMarker(ordinaryRoot),undefined,'ordinary workspaces are rejected before marker reads');
   await fs.writeFile(markerPath,'x'.repeat(MAX_LAST_KNOWN_WORKING_STATE_PREVIEW_MARKER_BYTES+1));assert.strictEqual(await readLastKnownWorkingStatePreviewMarker(managedRoot),undefined,'oversized markers are rejected');
   const externalMarker=path.join(ordinaryRoot,'external-marker.json');await fs.writeFile(externalMarker,JSON.stringify(marker));await fs.rm(markerPath);let linked=false;try{await fs.symlink(externalMarker,markerPath,'file');linked=true;}catch{/* File symlinks may be unavailable in the current Windows environment. */}if(linked)assert.strictEqual(await readLastKnownWorkingStatePreviewMarker(managedRoot),undefined,'marker symlinks are rejected');
  }finally{await fs.rm(managedRoot,{recursive:true,force:true});await fs.rm(ordinaryRoot,{recursive:true,force:true});}
 });

 it('validates bounded direct-executable profiles and rejects unsafe paths',()=>{
  const [profile]=parseVerificationProfiles([{id:'unit',label:'Unit tests',program:process.execPath,args:['-e','process.exit(0)']}]);
  assert.strictEqual(profile!.cwd,'.');assert.strictEqual(profile!.timeoutMs,120000);assert.throws(()=>parseVerificationProfiles([{id:'unit',label:'Unit',program:'node',cwd:'../outside'}]),/parent traversal/);assert.throws(()=>parseVerificationProfiles([{id:'unit',label:'Unit',program:'node'},{id:'unit',label:'Duplicate',program:'node'}]),/duplicate id/);assert.throws(()=>parseVerificationProfiles([{id:'unit',label:'Unit',program:'node',timeoutMs:1}]),/timeout/);assert.throws(()=>parseVerificationProfiles([{id:'unit',label:'Unit',program:'node',args:['x\0y']}]),/arguments/);
 });

 it('resolves working directories inside the selected workspace, including symlinks',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-verification-cwd-')),outside=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-verification-outside-'));
  try{
   await fs.mkdir(path.join(root,'src'));assert.strictEqual(await resolveVerificationWorkingDirectory(root,'.'),await fs.realpath(root));assert.strictEqual(await resolveVerificationWorkingDirectory(root,'src'),await fs.realpath(path.join(root,'src')));await assert.rejects(()=>resolveVerificationWorkingDirectory(root,'../outside'),/inside|escapes/);
   let linked=false;try{await fs.symlink(outside,path.join(root,'external'),process.platform==='win32'?'junction':'dir');linked=true;}catch{/* Environment may not allow links. */}if(linked)await assert.rejects(()=>resolveVerificationWorkingDirectory(root,'external'),/outside/);
  }finally{await fs.rm(root,{recursive:true,force:true});await fs.rm(outside,{recursive:true,force:true});}
 });

 it('runs a configured executable without capturing its output or shell interpretation',async()=>{
  const profile=parseVerificationProfiles([{id:'unit',label:'Unit',program:process.execPath,args:['-e','process.stdout.write("PRIVATE_OUTPUT");process.exit(7)']}])[0]!;
  const result=await runVerificationProcess(profile,process.cwd(),new CancellationToken());assert.strictEqual(result.result,'failed');assert.strictEqual(result.exitCode,7);assert.ok(!('stdout'in result));assert.ok(!JSON.stringify(result).includes('PRIVATE_OUTPUT'));
 });


 it('stops descendants that remain in the tracked process scope',async function(){
  this.timeout(30000);
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-verification-tree-')),pidFile=path.join(root,'descendant.pid');let descendantPid:number|undefined;
  try{
   const childCode=`require('fs').writeFileSync(${JSON.stringify(pidFile)},String(process.pid));setInterval(()=>{},1000)`;
   const parentCode=`const {spawn}=require('child_process');const fs=require('fs');spawn(process.execPath,['-e',${JSON.stringify(childCode)}],{stdio:'ignore'});const wait=setInterval(()=>{if(fs.existsSync(${JSON.stringify(pidFile)})){clearInterval(wait);setTimeout(()=>process.exit(0),2500)}},10);setTimeout(()=>process.exit(2),5000)`;
   const profile={id:'tree',label:'tree',program:process.execPath,args:['-e',parentCode],cwd:'.',timeoutMs:10000},result=await runVerificationProcess(profile,root,new CancellationToken());
   descendantPid=Number(await fs.readFile(pidFile,'utf8'));assert.ok(Number.isSafeInteger(descendantPid)&&descendantPid>0);assert.strictEqual(result.result,'passed');assert.strictEqual(result.executionScopeStopped,true);
   const deadline=Date.now()+1500;while(Date.now()<deadline){try{process.kill(descendantPid,0);await new Promise(resolve=>setTimeout(resolve,25));}catch(error){if((error as NodeJS.ErrnoException).code==='ESRCH')return;throw error;}}
   assert.fail(`Descendant process ${descendantPid} remained alive after the verification run completed`);
  }finally{
   if(descendantPid){try{if(process.platform==='win32'){await new Promise<void>(resolve=>{const killer=spawnForTest('taskkill.exe',['/PID',String(descendantPid),'/T','/F']);killer.once('close',()=>resolve());killer.once('error',()=>resolve());});}else process.kill(descendantPid,'SIGKILL');}catch{/* The test process already stopped. */}}
   await fs.rm(root,{recursive:true,force:true});
  }
 });

 it('stops a detached descendant after the Windows verification root exits',async function(){
  if(process.platform!=='win32')this.skip();
  this.timeout(30000);
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-verification-recent-child-')),pidFile=path.join(root,'descendant.pid');let descendantPid:number|undefined;
  try{
   const childCode=`require('fs').writeFileSync(${JSON.stringify(pidFile)},String(process.pid));setInterval(()=>{},1000)`;
   const parentCode=`const {spawn}=require('child_process');const fs=require('fs');spawn(process.execPath,['-e',${JSON.stringify(childCode)}],{stdio:'ignore',detached:true});const wait=setInterval(()=>{if(fs.existsSync(${JSON.stringify(pidFile)})){clearInterval(wait);process.exit(0)}},10);setTimeout(()=>process.exit(2),5000)`;
   const profile={id:'recent-child',label:'recent child',program:process.execPath,args:['-e',parentCode],cwd:'.',timeoutMs:10000},result=await runVerificationProcess(profile,root,new CancellationToken());descendantPid=Number(await fs.readFile(pidFile,'utf8'));
   assert.ok(Number.isSafeInteger(descendantPid)&&descendantPid>0);let descendantAlive=true;try{process.kill(descendantPid!,0);}catch(error){if((error as NodeJS.ErrnoException).code==='ESRCH')descendantAlive=false;else throw error;}
   assert.strictEqual(result.result,'passed',JSON.stringify(result));assert.strictEqual(result.executionScopeStopped,true);assert.strictEqual(descendantAlive,false,'A passed result must confirm that the detached child is stopped');
  }finally{
   if(descendantPid){try{process.kill(descendantPid,'SIGKILL');}catch{/* Process already stopped. */}const deadline=Date.now()+3000;while(Date.now()<deadline){try{process.kill(descendantPid,0);await new Promise(resolve=>setTimeout(resolve,25));}catch(error){if((error as NodeJS.ErrnoException).code==='ESRCH')break;throw error;}}}
   await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});
  }
 });

 it('does not launch a Windows profile when the job controller cannot start',async function(){
  if(process.platform!=='win32')this.skip();
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-verification-controller-failure-')),marker=path.join(root,'started'),calls:string[]=[];
  try{
   const profile={id:'controller-failure',label:'controller failure',program:process.execPath,args:['-e',`require('fs').writeFileSync(${JSON.stringify(marker)},'started')`],cwd:'.',timeoutMs:5000};
   const spawnUtility=(program:string,args:string[],options:SpawnOptions):ChildProcess=>{calls.push(program);return program==='powershell.exe'?new FakeUtilityProcess() as unknown as ChildProcess:spawn(program,args,options);};
   const result=await runVerificationProcess(profile,root,new CancellationToken(),{spawnUtility});
   assert.strictEqual(result.result,'error');assert.strictEqual(result.executionScopeStopped,true);assert.deepStrictEqual(calls,['powershell.exe']);assert.strictEqual(await fs.access(marker).then(()=>true,()=>false),false);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('does not start a Windows profile when cancellation arrives during controller initialization',async function(){
  if(process.platform!=='win32')this.skip();
  this.timeout(30000);
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-verification-start-cancel-')),marker=path.join(root,'started');
  try{
   const profile={id:'start-cancel',label:'start cancellation',program:process.execPath,args:['-e',`require('fs').writeFileSync(${JSON.stringify(marker)},'started');setInterval(()=>{},1000)`],cwd:'.',timeoutMs:5000},token=new CancellationToken();
   const spawnUtility=(program:string,args:string[],options:SpawnOptions):ChildProcess=>{const child=spawn(program,args,options);if(program==='powershell.exe'&&child.stdout){child.stdout.pause();setTimeout(()=>child.stdout?.resume(),250);}return child;};
   const running=runVerificationProcess(profile,root,token,{spawnUtility});token.cancel();const result=await running;
   assert.strictEqual(result.result,'cancelled',JSON.stringify(result));assert.strictEqual(result.executionScopeStopped,true);assert.strictEqual(await fs.access(marker).then(()=>true,()=>false),false,'A cancelled profile must remain suspended and never execute');
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });


 it('ignores a newly orphaned process whose parent existed before verification started',async function(){
  if(process.platform!=='win32')this.skip();
  this.timeout(30000);
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-verification-unrelated-orphan-')),readyFile=path.join(root,'parent.ready'),triggerFile=path.join(root,'trigger'),pidFile=path.join(root,'orphan.pid');let parentPid:number|undefined,orphanPid:number|undefined;
  try{
   const orphanCode=`require('fs').writeFileSync(${JSON.stringify(pidFile)},String(process.pid));setInterval(()=>{},1000)`;
   const parentCode=`const {spawn}=require('child_process');const fs=require('fs');fs.writeFileSync(${JSON.stringify(readyFile)},String(process.pid));const wait=setInterval(()=>{if(fs.existsSync(${JSON.stringify(triggerFile)})){clearInterval(wait);const child=spawn(process.execPath,['-e',${JSON.stringify(orphanCode)}],{stdio:'ignore',detached:true});child.unref();const born=setInterval(()=>{if(fs.existsSync(${JSON.stringify(pidFile)})){clearInterval(born);process.exit(0)}},10)}},10);setTimeout(()=>process.exit(2),30000)`;
   const unrelatedParent=spawn(process.execPath,['-e',parentCode],{stdio:'ignore',detached:true});unrelatedParent.unref();parentPid=Number(await waitForFileText(readyFile));
   const rootCode=`const fs=require('fs');fs.writeFileSync(${JSON.stringify(triggerFile)},'start');const wait=setInterval(()=>{if(fs.existsSync(${JSON.stringify(pidFile)})){clearInterval(wait);process.exit(0)}},10);setTimeout(()=>process.exit(2),5000)`;
   const profile={id:'unrelated-orphan',label:'unrelated orphan',program:process.execPath,args:['-e',rootCode],cwd:'.',timeoutMs:10000},result=await runVerificationProcess(profile,root,new CancellationToken());orphanPid=Number(await fs.readFile(pidFile,'utf8'));
   assert.strictEqual(result.result,'passed',JSON.stringify(result));assert.strictEqual(result.executionScopeStopped,true);assert.ok(Number.isSafeInteger(orphanPid)&&orphanPid>0);assert.doesNotThrow(()=>process.kill(orphanPid!,0),'The unrelated process should remain alive outside the verification scope');
  }finally{
   for(const pid of [parentPid,orphanPid])if(pid){try{process.kill(pid,'SIGKILL');}catch{/* Process already stopped. */}}
   await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});
  }
 });


 it('stops nested Windows process descendants before confirming the scope',async function(){
  if(process.platform!=='win32')this.skip();
  this.timeout(30000);
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-verification-nested-tree-')),childPidFile=path.join(root,'child.pid'),grandchildPidFile=path.join(root,'grandchild.pid'),readyFile=path.join(root,'ready');let childPid:number|undefined,grandchildPid:number|undefined;
  try{
   const grandchildCode=`require('fs').writeFileSync(${JSON.stringify(grandchildPidFile)},String(process.pid));setInterval(()=>{},1000)`;
   const childCode=`const {spawn}=require('child_process');const fs=require('fs');spawn(process.execPath,['-e',${JSON.stringify(grandchildCode)}],{stdio:'ignore'});const wait=setInterval(()=>{if(fs.existsSync(${JSON.stringify(grandchildPidFile)})){clearInterval(wait);fs.writeFileSync(${JSON.stringify(childPidFile)},String(process.pid));fs.writeFileSync(${JSON.stringify(readyFile)},'ready')}},10);setInterval(()=>{},1000)`;
   const rootCode=`const {spawn}=require('child_process');const fs=require('fs');spawn(process.execPath,['-e',${JSON.stringify(childCode)}],{stdio:'ignore'});const wait=setInterval(()=>{if(fs.existsSync(${JSON.stringify(readyFile)})){clearInterval(wait);setTimeout(()=>process.exit(0),2500)}},10);setTimeout(()=>process.exit(2),7000)`;
   const profile={id:'nested-tree',label:'nested tree',program:process.execPath,args:['-e',rootCode],cwd:'.',timeoutMs:10000},result=await runVerificationProcess(profile,root,new CancellationToken());
   childPid=Number(await fs.readFile(childPidFile,'utf8'));grandchildPid=Number(await fs.readFile(grandchildPidFile,'utf8'));assert.strictEqual(result.result,'passed');assert.strictEqual(result.executionScopeStopped,true);
   for(const pid of [childPid,grandchildPid]){const deadline=Date.now()+1500;while(Date.now()<deadline){try{process.kill(pid,0);await new Promise(resolve=>setTimeout(resolve,25));}catch(error){if((error as NodeJS.ErrnoException).code==='ESRCH')break;throw error;}}try{process.kill(pid,0);assert.fail(`Nested process ${pid} remained alive after the verification run completed`);}catch(error){if((error as NodeJS.ErrnoException).code!=='ESRCH')throw error;}}
  }finally{
   for(const pid of [childPid,grandchildPid])if(pid){try{process.kill(pid,'SIGKILL');}catch{/* Process already stopped. */}}
   await fs.rm(root,{recursive:true,force:true});
  }
 });

 it('stops every Windows job member when verification is cancelled',async function(){
  if(process.platform!=='win32')this.skip();
  this.timeout(30000);
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-verification-job-cancel-')),rootPidFile=path.join(root,'root.pid'),childPidFile=path.join(root,'child.pid');let rootPid:number|undefined,childPid:number|undefined;
  try{
   const childCode=`require('fs').writeFileSync(${JSON.stringify(childPidFile)},String(process.pid));setInterval(()=>{},1000)`;
   const rootCode=`const {spawn}=require('child_process');const fs=require('fs');fs.writeFileSync(${JSON.stringify(rootPidFile)},String(process.pid));spawn(process.execPath,['-e',${JSON.stringify(childCode)}],{stdio:'ignore'});setInterval(()=>{},1000)`;
   const profile={id:'job-cancel',label:'job cancellation',program:process.execPath,args:['-e',rootCode],cwd:'.',timeoutMs:10000},token=new CancellationToken(),running=runVerificationProcess(profile,root,token);
   rootPid=Number(await waitForFileText(rootPidFile));childPid=Number(await waitForFileText(childPidFile));token.cancel();const result=await running;
   assert.strictEqual(result.result,'cancelled',JSON.stringify(result));assert.strictEqual(result.executionScopeStopped,true);await assertProcessStopped(rootPid);await assertProcessStopped(childPid);
  }finally{
   for(const pid of [rootPid,childPid])if(pid){try{process.kill(pid,'SIGKILL');}catch{/* Process already stopped. */}}
   await fs.rm(root,{recursive:true,force:true});
  }
 });

 it('stops every Windows job member when verification times out',async function(){
  if(process.platform!=='win32')this.skip();
  this.timeout(30000);
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-verification-job-timeout-')),rootPidFile=path.join(root,'root.pid'),childPidFile=path.join(root,'child.pid');let rootPid:number|undefined,childPid:number|undefined;
  try{
   const childCode=`require('fs').writeFileSync(${JSON.stringify(childPidFile)},String(process.pid));setInterval(()=>{},1000)`;
   const rootCode=`const {spawn}=require('child_process');const fs=require('fs');fs.writeFileSync(${JSON.stringify(rootPidFile)},String(process.pid));spawn(process.execPath,['-e',${JSON.stringify(childCode)}],{stdio:'ignore'});setInterval(()=>{},1000)`;
   const profile={id:'job-timeout',label:'job timeout',program:process.execPath,args:['-e',rootCode],cwd:'.',timeoutMs:3000},resultPromise=runVerificationProcess(profile,root,new CancellationToken());
   rootPid=Number(await waitForFileText(rootPidFile));childPid=Number(await waitForFileText(childPidFile));const result=await resultPromise;
   assert.strictEqual(result.result,'timed-out',JSON.stringify(result));assert.strictEqual(result.executionScopeStopped,true);await assertProcessStopped(rootPid);await assertProcessStopped(childPid);
  }finally{
   for(const pid of [rootPid,childPid])if(pid){try{process.kill(pid,'SIGKILL');}catch{/* Process already stopped. */}}
   await fs.rm(root,{recursive:true,force:true});
  }
 });

 it('kills Windows job members when the controller ignores cancellation',async function(){
  if(process.platform!=='win32')this.skip();
  this.timeout(30000);
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-verification-controller-kill-')),rootPidFile=path.join(root,'root.pid'),childPidFile=path.join(root,'child.pid');let rootPid:number|undefined,childPid:number|undefined;
  try{
   const childCode=`require('fs').writeFileSync(${JSON.stringify(childPidFile)},String(process.pid));setInterval(()=>{},1000)`;
   const rootCode=`const {spawn}=require('child_process');const fs=require('fs');fs.writeFileSync(${JSON.stringify(rootPidFile)},String(process.pid));spawn(process.execPath,['-e',${JSON.stringify(childCode)}],{stdio:'ignore'});setInterval(()=>{},1000)`;
   const profile={id:'controller-kill',label:'controller forced shutdown',program:process.execPath,args:['-e',rootCode],cwd:'.',timeoutMs:3000};
   const spawnUtility=(program:string,args:string[],options:SpawnOptions):ChildProcess=>{
    const controller=spawn(program,args,options);
    if(program==='powershell.exe'&&controller.stdin){
     const input=controller.stdin as unknown as {write:(chunk:unknown,...rest:unknown[])=>boolean},write=input.write.bind(input);
     input.write=(chunk,...rest)=>typeof chunk==='string'&&chunk==='CANCEL\n'?true:write(chunk,...rest);
    }
    return controller;
   };
   const running=runVerificationProcess(profile,root,new CancellationToken(),{spawnUtility,controllerShutdownTimeoutMs:1000});
   rootPid=Number(await waitForFileText(rootPidFile));childPid=Number(await waitForFileText(childPidFile));const result=await running;
   assert.strictEqual(result.result,'error',JSON.stringify(result));assert.strictEqual(result.executionScopeStopped,false);await assertProcessStopped(rootPid);await assertProcessStopped(childPid);
  }finally{
   for(const pid of [rootPid,childPid])if(pid){try{process.kill(pid,'SIGKILL');}catch{/* Process already stopped. */}}
   await fs.rm(root,{recursive:true,force:true});
  }
 });

 it('does not claim to stop a POSIX descendant that deliberately escapes its process group',async function(){
  if(process.platform==='win32')this.skip();
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-verification-detached-')),pidFile=path.join(root,'detached.pid');let descendantPid:number|undefined;
  try{
   const childCode=`require('fs').writeFileSync(${JSON.stringify(pidFile)},String(process.pid));setInterval(()=>{},1000)`;
   const parentCode=`const {spawn}=require('child_process');const fs=require('fs');spawn(process.execPath,['-e',${JSON.stringify(childCode)}],{stdio:'ignore',detached:true});const wait=setInterval(()=>{if(fs.existsSync(${JSON.stringify(pidFile)})){clearInterval(wait);process.exit(0)}},10);setTimeout(()=>process.exit(2),5000)`;
   const profile={id:'detached',label:'detached',program:process.execPath,args:['-e',parentCode],cwd:'.',timeoutMs:10000},result=await runVerificationProcess(profile,root,new CancellationToken());descendantPid=Number(await fs.readFile(pidFile,'utf8'));
   assert.strictEqual(result.result,'passed');assert.strictEqual(result.executionScopeStopped,true);assert.ok(Number.isSafeInteger(descendantPid)&&descendantPid>0);
   try{process.kill(descendantPid,0);}catch(error){if((error as NodeJS.ErrnoException).code==='ESRCH')assert.fail('The deliberately detached child did not survive its parent');throw error;}
  }finally{
   if(descendantPid){try{process.kill(descendantPid,'SIGKILL');}catch{/* Child already exited. */}}
   await fs.rm(root,{recursive:true,force:true});
  }
 });


 it('records persistent exact-state evidence and recovers an interrupted final run',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-verification-')),workspaceId=hashContent('workspace');
  try{
   const store=new VerificationStore(root,workspaceId),first=started(workspaceId),finished=completed(first);await store.append(first);await store.append(finished);
   assert.strictEqual((await store.runs())[0]!.status,'passed-same-endpoints');
   const interrupted=started(workspaceId,randomUUID(),testState('later'),200);await store.append(interrupted);assert.strictEqual((await new VerificationStore(root,workspaceId).runs())[0]!.result,'interrupted');
   await fs.appendFile(path.join(root,'verification-v1.jsonl'),' {"partial":','utf8');
   const next=started(workspaceId,randomUUID(),testState('third'),300);await store.append(next);
   const runs=await store.runs();assert.strictEqual(runs.length,3);assert.strictEqual(runs[0]!.result,'interrupted');
   const serialized=await fs.readFile(path.join(root,'verification-v1.jsonl'),'utf8');assert.ok(!serialized.includes('partial'));assert.ok(!serialized.includes('PRIVATE_OUTPUT'));
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('stores versioned endpoint-to-history links separately from v1 verification records',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-verification-links-')),workspaceId=hashContent('workspace');
  try{
   const store=new VerificationStore(root,workspaceId),sessionId=randomUUID(),start={...started(workspaceId),sessionId},end=completed(start);await store.append(start);await fs.writeFile(path.join(root,'verification-history-links-v1.jsonl.crashed.tmp'),'partial');
   const before:VerificationHistoryLink={schemaVersion:1,kind:'endpoint-link',runId:start.runId,workspaceId,phase:'before',sessionId,sequence:7,rootCount:1,fingerprint:start.before.fingerprint,linkedAt:110};await store.appendHistoryLink(before);assert.strictEqual((await fs.readdir(root)).some(name=>name.startsWith('verification-history-links-v1.jsonl.')&&name.endsWith('.tmp')),false,'the next sidecar write removes a crashed append temp');
   await store.append(end);const after:VerificationHistoryLink={...before,phase:'after',sequence:19,fingerprint:end.after!.fingerprint,linkedAt:120};await store.appendHistoryLink(after);
   assert.deepStrictEqual(await store.historyLinks(start.runId),[before,after]);assert.deepStrictEqual((await store.entries()).map(entry=>entry.schemaVersion),[1,1]);assert.ok(await fs.access(path.join(root,'verification-history-links-v1.jsonl')).then(()=>true,()=>false));
   await assert.rejects(()=>store.appendHistoryLink({...after,sequence:20}),/already has a different/);
   await assert.rejects(()=>store.appendHistoryLink({...after,runId:randomUUID()}),/no matching recorded session/);
   await assert.rejects(()=>store.appendHistoryLink({...after,rootCount:0}),/Invalid verification history link/);
   const oldRows=(await fs.readFile(path.join(root,'verification-history-links-v1.jsonl'),'utf8')).split('\n').filter(Boolean).map(line=>{const row=JSON.parse(line) as Record<string,unknown>;delete row.rootCount;return JSON.stringify(row);});await fs.writeFile(path.join(root,'verification-history-links-v1.jsonl'),`${oldRows.join('\n')}\n`);const legacy=await store.historyLinks(start.runId);assert.strictEqual(legacy.length,2);assert.ok(legacy.every(link=>link.rootCount===undefined),'prototype links without root-count metadata remain readable');
   await assert.rejects(()=>store.appendHistoryLink({...before,rootCount:undefined}),/root-count metadata/);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('serializes concurrent endpoint-link appends from separate stores without losing links',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-verification-links-concurrent-')),workspaceId=hashContent('workspace');
  try{
   const stores=Array.from({length:4},()=>new VerificationStore(root,workspaceId)),pairs=Array.from({length:8},(_,index)=>{
    const sessionId=randomUUID(),start={...started(workspaceId,randomUUID(),testState(`state-${index}`),100+index*20),sessionId},end=completed(start,start.before);
    const before:VerificationHistoryLink={schemaVersion:1,kind:'endpoint-link',runId:start.runId,workspaceId,phase:'before',sessionId,sequence:index*2,rootCount:1,fingerprint:start.before.fingerprint,linkedAt:1000+index*2};
    const after:VerificationHistoryLink={...before,phase:'after',sequence:index*2+1,fingerprint:end.after!.fingerprint,linkedAt:1001+index*2};
    return{start,end,before,after};
   });
   await Promise.all(pairs.map((pair,index)=>stores[index%stores.length]!.append(pair.start)));
   await Promise.all(pairs.map((pair,index)=>stores[index%stores.length]!.append(pair.end)));
   await Promise.all(pairs.map((pair,index)=>stores[index%stores.length]!.appendHistoryLink(pair.before)));
   await Promise.all(pairs.map((pair,index)=>stores[index%stores.length]!.appendHistoryLink(pair.after)));
   const persisted=await new VerificationStore(root,workspaceId).historyLinks(),raw=await fs.readFile(path.join(root,'verification-history-links-v1.jsonl'),'utf8'),rows=raw.split('\n').filter(Boolean).map(line=>JSON.parse(line) as VerificationHistoryLink);
   assert.strictEqual(persisted.length,16);assert.strictEqual(rows.length,16);assert.ok(raw.endsWith('\n'));assert.strictEqual(new Set(rows.map(row=>`${row.runId}:${row.phase}`)).size,16);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('retains the newest complete endpoint-link run groups within the sidecar cap',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-verification-links-cap-')),workspaceId=hashContent('workspace');
  try{
   const store=new VerificationStore(root,workspaceId,{maxEntries:4,maxBytes:8192}),runIds:string[]=[];
   for(let index=0;index<5;index++){
    const sessionId=randomUUID(),start={...started(workspaceId,randomUUID(),testState(`state-${index}`),100+index*20),sessionId},end=completed(start,start.before);runIds.push(start.runId);
    const before:VerificationHistoryLink={schemaVersion:1,kind:'endpoint-link',runId:start.runId,workspaceId,phase:'before',sessionId,sequence:index*2,rootCount:1,fingerprint:start.before.fingerprint,linkedAt:1000+index*2};
    const after:VerificationHistoryLink={...before,phase:'after',sequence:index*2+1,fingerprint:end.after!.fingerprint,linkedAt:1001+index*2};
    await store.append(start);await store.appendHistoryLink(before);await store.append(end);await store.appendHistoryLink(after);
   }
   const file=await fs.readFile(path.join(root,'verification-history-links-v1.jsonl'),'utf8'),retained=file.split('\n').filter(Boolean).map(line=>JSON.parse(line) as VerificationHistoryLink),visible=await store.historyLinks();
   assert.strictEqual(retained.length,8);assert.deepStrictEqual(new Set(retained.map(link=>link.runId)),new Set(runIds.slice(1)));assert.strictEqual(visible.length,4);assert.deepStrictEqual(new Set(visible.map(link=>link.runId)),new Set(runIds.slice(-2)));
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('retains complete endpoint-link groups within the sidecar byte limit',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-verification-links-byte-cap-')),workspaceId=hashContent('workspace');
  try{
   const store=new VerificationStore(root,workspaceId,{maxEntries:100,maxBytes:1024}),runIds:string[]=[];
   for(let index=0;index<8;index++){
    const sessionId=randomUUID(),start={...started(workspaceId,randomUUID(),testState(`state-${index}`),100+index*20),sessionId},end=completed(start,start.before);runIds.push(start.runId);
    const before:VerificationHistoryLink={schemaVersion:1,kind:'endpoint-link',runId:start.runId,workspaceId,phase:'before',sessionId,sequence:index*2,rootCount:1,fingerprint:start.before.fingerprint,linkedAt:1000+index*2};
    const after:VerificationHistoryLink={...before,phase:'after',sequence:index*2+1,fingerprint:end.after!.fingerprint,linkedAt:1001+index*2};
    await store.append(start);await store.appendHistoryLink(before);await store.append(end);await store.appendHistoryLink(after);
   }
   const raw=await fs.readFile(path.join(root,'verification-history-links-v1.jsonl'),'utf8'),retained=raw.split('\n').filter(Boolean).map(line=>JSON.parse(line) as VerificationHistoryLink),counts=new Map<string,number>();
   for(const link of retained)counts.set(link.runId,(counts.get(link.runId)??0)+1);
   assert.ok(Buffer.byteLength(raw,'utf8')<=1024);assert.ok(counts.size<runIds.length);assert.ok(counts.has(runIds.at(-1)!));assert.ok([...counts.values()].every(count=>count===2));assert.ok([...counts.keys()].every(runId=>runIds.includes(runId)));
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('retains complete run groups when the local history reaches its record limit',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-verification-cap-')),workspaceId=hashContent('workspace');
  try{
   const store=new VerificationStore(root,workspaceId,{maxEntries:2,maxBytes:4096});const first=started(workspaceId),second=started(workspaceId,randomUUID(),testState('second'),200);
   await store.append(first);await store.append(completed(first));await store.append(second);await store.append(completed(second,second.before));
   const entries=await store.entries(),runs=await store.runs();assert.strictEqual(entries.length,2);assert.strictEqual(runs.length,1);assert.strictEqual(runs[0]!.runId,second.runId);assert.strictEqual(runs[0]!.status,'passed-same-endpoints');
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('serializes concurrent appends from separate VS Code window stores',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-verification-concurrent-')),workspaceId=hashContent('workspace');
  try{
   const firstStore=new VerificationStore(root,workspaceId),secondStore=new VerificationStore(root,workspaceId),first=started(workspaceId),second=started(workspaceId,randomUUID(),testState('second'),200);
   await Promise.all([firstStore.append(first),secondStore.append(second)]);await Promise.all([firstStore.append(completed(first,first.before)),secondStore.append(completed(second,second.before))]);
   const runs=await new VerificationStore(root,workspaceId).runs();assert.strictEqual(runs.length,2);assert.ok(runs.every(run=>run.status==='passed-same-endpoints'));
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('recovers stale writer locks and removes orphaned atomic-write files',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-verification-lock-')),workspaceId=hashContent('workspace');
  try{
   await fs.writeFile(path.join(root,'verification-v1.jsonl.lock'),JSON.stringify({token:'stale',pid:2147483647,host:os.hostname()}));await fs.writeFile(path.join(root,'verification-v1.jsonl.abandoned.tmp'),'partial');const stale=new Date(Date.now()-60000);await fs.utimes(path.join(root,'verification-v1.jsonl.lock'),stale,stale);
   const store=new VerificationStore(root,workspaceId),start=started(workspaceId);await store.append(start);assert.strictEqual((await store.runs())[0]!.result,'interrupted');assert.deepStrictEqual((await fs.readdir(root)).filter(name=>name.endsWith('.tmp')),[]);assert.strictEqual((await fs.readdir(root)).includes('verification-v1.jsonl.lock'),false);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('leaves old ownerless verification locks and recovery claims intact',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-verification-ownerless-'));
  try{
   const lock=path.join(root,'verification-v1.jsonl.lock'),claim=`${lock}.reclaim`,old=new Date(Date.now()-60000);
   await fs.writeFile(lock,'{');await fs.utimes(lock,old,old);
   const store=new VerificationStore(root,hashContent('workspace')) as unknown as {reclaimStaleLock:()=>Promise<void>};
   await store.reclaimStaleLock();assert.equal(await fs.readFile(lock,'utf8'),'{');
   await fs.mkdir(claim);await fs.utimes(claim,old,old);await store.reclaimStaleLock();
   assert.ok((await fs.stat(claim)).isDirectory());assert.equal(await fs.readFile(lock,'utf8'),'{');
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('rejects oversized and corrupt verification sidecars without returning partial history',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-verification-corrupt-')),workspaceId=hashContent('workspace');
  try{
   const store=new VerificationStore(root,workspaceId,{maxEntries:10,maxBytes:1024});await fs.writeFile(path.join(root,'verification-v1.jsonl'),'x'.repeat(1025));await assert.rejects(()=>store.entries(),/storage limit/);
   await fs.writeFile(path.join(root,'verification-v1.jsonl'),'{"schemaVersion":99}\n');await assert.rejects(()=>store.entries(),/verification record identity/);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('preserves the full platform exit status range',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-verification-exit-')),workspaceId=hashContent('workspace');
  try{
   const store=new VerificationStore(root,workspaceId),start=started(workspaceId),end:VerificationRunCompleted={...completed(start,start.before,'failed'),exitCode:3221225477};await store.append(start);await store.append(end);assert.strictEqual((await store.runs())[0]!.exitCode,3221225477);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('classifies a timed-out executable and waits for its process to exit',async function(){
  this.timeout(30000);
  const profile={id:'timeout',label:'timeout',program:process.execPath,args:['-e','setInterval(()=>{},1000)'],cwd:'.',timeoutMs:1000};
  const result=await runVerificationProcess(profile,process.cwd(),new CancellationToken());assert.strictEqual(result.result,'timed-out');assert.ok(result.durationMs>=900);
 });

 it('classifies a cancelled executable without recording command output',async function(){
  this.timeout(30000);
  const token=new CancellationToken(),profile={id:'cancel',label:'cancel',program:process.execPath,args:['-e','setInterval(()=>{},1000)'],cwd:'.',timeoutMs:5000};
  const running=runVerificationProcess(profile,process.cwd(),token);setTimeout(()=>token.cancel(),100);const result=await running;assert.strictEqual(result.result,'cancelled');assert.ok(result.durationMs<18000);
 });

 it('does not start an executable after cancellation was already requested',async()=>{
  const token=new CancellationToken(),profile={id:'cancelled-before-start',label:'cancelled',program:'parallax-command-must-not-exist',args:[],cwd:'.',timeoutMs:5000};token.cancel();const result=await runVerificationProcess(profile,process.cwd(),token);assert.strictEqual(result.result,'cancelled');
 });
});

function spawnForTest(program:string,args:string[]):import('child_process').ChildProcess{return spawn(program,args,{shell:false,windowsHide:true,stdio:'ignore'});}

async function assertProcessStopped(pid:number):Promise<void>{
 const deadline=Date.now()+2000;
 while(Date.now()<deadline){try{process.kill(pid,0);}catch(error){if((error as NodeJS.ErrnoException).code==='ESRCH')return;throw error;}await new Promise(resolve=>setTimeout(resolve,25));}
 assert.fail(`Process ${pid} remained alive after its Windows job was terminated`);
}
