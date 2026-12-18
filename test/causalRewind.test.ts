import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { hashContent } from '../src/core/content';
import { CausalMaterializationError, materializeVerificationEndpoint } from '../src/core/causalRewind';
import { HistoryStore } from '../src/core/store';
import { createVerificationState, VerificationRunCompleted, VerificationRunStarted, VerificationStore } from '../src/core/verification';

const fsPromiseModule=require('fs/promises') as typeof fs;
function patchFsRm(replacement:typeof fs.rm):void{if(!Reflect.set(fsPromiseModule,'rm',replacement))throw new Error('Could not patch fs.rm for a deterministic cleanup test');}
function patchFsWriteFile(replacement:typeof fs.writeFile):void{if(!Reflect.set(fsPromiseModule,'writeFile',replacement))throw new Error('Could not patch fs.writeFile for a deterministic materialization test');}

interface CausalFixture {
 root:string;
 store:HistoryStore;
 sessionId:string;
 workspace:string;
 verificationStore:VerificationStore;
 verificationRoot:string;
 runId:string;
 expected:ReturnType<typeof createVerificationState>;
}

async function fixture(files:Record<string,string>,options:{rootCount?:number;complete?:boolean}={}):Promise<CausalFixture>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-causal-history-')),workspace=hashContent('causal workspace'),store=new HistoryStore(root,workspace),session=await store.startSession(),references:Record<string,string>={};
 for(const [relative,text]of Object.entries(files))references[relative]=await store.storeContent(text);
 await store.append({schemaVersion:1,id:'start',workspaceId:workspace,sessionId:session.id,sequence:1,timestamp:1,kind:'session-start'},100);
 await store.append({schemaVersion:1,id:'baseline',workspaceId:workspace,sessionId:session.id,sequence:2,timestamp:1,kind:'workspace-baseline'},100);
 await store.snapshot(session.id,2,references,true);
 const expected=createVerificationState(references,options.complete??true,0),verificationRoot=path.join(root,'verification'),verificationStore=new VerificationStore(verificationRoot,workspace),runId=randomUUID();
 const start:VerificationRunStarted={schemaVersion:1,kind:'started',runId,workspaceId:workspace,sessionId:session.id,profileId:'causal-fixture',startedAt:1,before:expected};await verificationStore.append(start);
 const end:VerificationRunCompleted={schemaVersion:1,kind:'completed',runId,workspaceId:workspace,profileId:'causal-fixture',endedAt:2,durationMs:1,result:options.complete===false?'error':'passed',exitCode:options.complete===false?1:0,after:expected,stateRelation:options.complete===false?'incomplete':'exact'};await verificationStore.append(end);
 const rootCount=options.rootCount??1,before={schemaVersion:1 as const,kind:'endpoint-link' as const,runId,workspaceId:workspace,phase:'before' as const,sessionId:session.id,sequence:2,rootCount,fingerprint:expected.fingerprint,linkedAt:1},after={...before,phase:'after' as const,linkedAt:2};
 await verificationStore.appendHistoryLink(before);await verificationStore.appendHistoryLink(after);
 return{root,store,sessionId:session.id,workspace,verificationStore,verificationRoot,runId,expected};
}

const materialize=(history:CausalFixture,phase:'before'|'after'='before',overrides:Partial<Parameters<typeof materializeVerificationEndpoint>[4]>={})=>materializeVerificationEndpoint(history.store,history.verificationStore,history.runId,phase,{excludePatterns:[],...overrides});

describe('Causal Rewind bounded workspace materialization',()=>{
 it('materializes a literal @hex directory in a verified single-root workspace',async()=>{
  const relative='@012345abcdef/nested/file.py',history=await fixture({[relative]:'print("ok")\n'});
  try{
   const result=await materialize(history);
   try{assert.strictEqual(await fs.readFile(path.join(result.root,...relative.split('/')),'utf8'),'print("ok")\n');}
   finally{await result.dispose();}
  }finally{await fs.rm(history.root,{recursive:true,force:true});}
 });
 it('materializes only a persisted endpoint and preserves exact bytes in independent directories',async()=>{
  const bom='\uFEFFexport const value = "λ";\r\n',history=await fixture({'src/a.ts':'alpha','README.md':'notes','bom.ts':bom}),active=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-causal-active-'));
  try{
   await fs.mkdir(path.join(active,'src'));await fs.writeFile(path.join(active,'src','a.ts'),'active version');
   const first=await materialize(history),second=await materialize(history,'after'),retry=await materialize(history);
   try{
    assert.notStrictEqual(first.root,second.root);assert.strictEqual(first.fingerprint,history.expected.fingerprint);assert.strictEqual(first.files,3);assert.strictEqual(await fs.readFile(path.join(first.root,'src','a.ts'),'utf8'),'alpha');assert.strictEqual(await fs.readFile(path.join(first.root,'README.md'),'utf8'),'notes');
    assert.deepStrictEqual(await fs.readFile(path.join(first.root,'bom.ts')),Buffer.from(bom,'utf8'),'materialization preserves BOM and CRLF bytes from history');
    await fs.writeFile(path.join(first.root,'src','a.ts'),'experiment edit');assert.strictEqual(await fs.readFile(path.join(second.root,'src','a.ts'),'utf8'),'alpha');assert.strictEqual(await fs.readFile(path.join(active,'src','a.ts'),'utf8'),'active version');
   }finally{await first.dispose();await second.dispose();}
   assert.strictEqual(await fs.access(first.root).then(()=>true,()=>false),false);
   const originalRm=fsPromiseModule.rm;let injected=true;patchFsRm((async(...args:Parameters<typeof fs.rm>)=>{if(injected){injected=false;throw new Error('injected cleanup failure');}return originalRm(...args);}) as typeof fs.rm);
   try{await assert.rejects(()=>retry.dispose(),/injected cleanup failure/);await retry.dispose();assert.strictEqual(await fs.access(retry.root).then(()=>true,()=>false),false,'cleanup can be retried after the first removal failure');}finally{patchFsRm(originalRm);await retry.dispose();}
   const originalWrite=fsPromiseModule.writeFile,restoreRm=fsPromiseModule.rm;let writeFailed=false,removeFailed=false,failedRoot='';patchFsWriteFile((async(...args:Parameters<typeof fs.writeFile>)=>{if(!writeFailed&&String(args[0]).includes('parallax-causal-')){writeFailed=true;throw new Error('injected materialization write failure');}return originalWrite(...args);}) as typeof fs.writeFile);patchFsRm((async(...args:Parameters<typeof fs.rm>)=>{if(writeFailed&&!removeFailed&&String(args[0]).includes('parallax-causal-')){removeFailed=true;failedRoot=String(args[0]);throw new Error('injected partial cleanup failure');}return restoreRm(...args);}) as typeof fs.rm);
   try{let failure:unknown;try{await materialize(history);assert.fail('injected file-write failure should fail materialization');}catch(error){failure=error;}assert.ok(failure instanceof CausalMaterializationError);assert.strictEqual(failure.temporaryRoot,failedRoot);assert.strictEqual(await fs.access(failedRoot).then(()=>true,()=>false),true,'the failed cleanup leaves a reported retry target');await failure.cleanup();assert.strictEqual(await fs.access(failedRoot).then(()=>true,()=>false),false,'the materialization failure exposes a working cleanup retry');}finally{patchFsWriteFile(originalWrite);patchFsRm(restoreRm);if(failedRoot)await restoreRm(failedRoot,{recursive:true,force:true});}
  }finally{await fs.rm(history.root,{recursive:true,force:true});await fs.rm(active,{recursive:true,force:true});}
 });

 it('rejects absent links, incomplete endpoints, manifest mismatches, exclusions, roots, and bounds',async()=>{
  const history=await fixture({'src/a.ts':'alpha','.env.local':'private','@abcdefabcdef/root.ts':'multi-root marker'});
  try{
   await fs.unlink(path.join(history.verificationRoot,'verification-history-links-v1.jsonl'));
   await assert.rejects(()=>materialize(history),/persisted before history link/);
  }finally{await fs.rm(history.root,{recursive:true,force:true});}
  const legacy=await fixture({'src/a.ts':'alpha'});try{const sidecar=path.join(legacy.verificationRoot,'verification-history-links-v1.jsonl'),rows=(await fs.readFile(sidecar,'utf8')).split('\n').filter(Boolean).map(line=>{const row=JSON.parse(line) as Record<string,unknown>;delete row.rootCount;return JSON.stringify(row);});await fs.writeFile(sidecar,`${rows.join('\n')}\n`);assert.strictEqual((await legacy.verificationStore.historyLinks(legacy.runId)).length,2,'links without prototype root-count metadata remain readable');await assert.rejects(()=>materialize(legacy),/single-root/,'legacy links cannot prove an empty workspace is single-root');}finally{await fs.rm(legacy.root,{recursive:true,force:true});}
  const inconsistent=await fixture({'src/a.ts':'alpha'});try{const sidecar=path.join(inconsistent.verificationRoot,'verification-history-links-v1.jsonl'),rows=(await fs.readFile(sidecar,'utf8')).split('\n').filter(Boolean).map((line,index)=>{const row=JSON.parse(line) as Record<string,unknown>;if(index===1)row.rootCount=2;return JSON.stringify(row);});await fs.writeFile(sidecar,`${rows.join('\n')}\n`);await assert.rejects(()=>materialize(inconsistent),/inconsistent roots/);}finally{await fs.rm(inconsistent.root,{recursive:true,force:true});}
  const reversed=await fixture({'src/a.ts':'alpha'});try{const sidecar=path.join(reversed.verificationRoot,'verification-history-links-v1.jsonl'),rows=(await fs.readFile(sidecar,'utf8')).split('\n').filter(Boolean).map((line,index)=>{const row=JSON.parse(line) as Record<string,unknown>;row.sequence=index===0?2:1;return JSON.stringify(row);});await fs.writeFile(sidecar,`${rows.join('\n')}\n`);await assert.rejects(()=>materialize(reversed),/inconsistent roots/);}finally{await fs.rm(reversed.root,{recursive:true,force:true});}
  const incomplete=await fixture({'src/a.ts':'alpha'},{complete:false});try{await assert.rejects(()=>materialize(incomplete),/complete verification endpoint/);}finally{await fs.rm(incomplete.root,{recursive:true,force:true});}
  const mismatched=await fixture({'src/a.ts':'alpha'});try{const sidecar=path.join(mismatched.verificationRoot,'verification-v1.jsonl'),entries=(await fs.readFile(sidecar,'utf8')).split('\n').filter(Boolean).map(line=>JSON.parse(line) as {before?:{fingerprint:string};after?:{fingerprint:string}}),fingerprint=hashContent('different endpoint');for(const entry of entries){if(entry.before)entry.before.fingerprint=fingerprint;if(entry.after)entry.after.fingerprint=fingerprint;}await fs.writeFile(sidecar,`${entries.map(entry=>JSON.stringify(entry)).join('\n')}\n`);await assert.rejects(()=>materialize(mismatched),/does not match its recorded endpoint/);}finally{await fs.rm(mismatched.root,{recursive:true,force:true});}
  const multi=await fixture({}, {rootCount:2});try{await assert.rejects(()=>materialize(multi),/single-root/);}finally{await fs.rm(multi.root,{recursive:true,force:true});}
  const history2=await fixture({'src/a.ts':'alpha','.env.local':'private'});
  try{
   await assert.rejects(()=>materialize(history2,'before',{excludePatterns:['**/.env*']}),/excluded/);
   await assert.rejects(()=>materialize(history2,'before',{maxFiles:1}),/1-file materialization limit/);
   await assert.rejects(()=>materialize(history2,'before',{maxSnapshotBytes:1}),/file count/);
   let oversizedSnapshotWasYielded=false;for await(const _snapshot of history2.store.snapshotCandidates(history2.sessionId,1,1))oversizedSnapshotWasYielded=true;assert.strictEqual(oversizedSnapshotWasYielded,false,'a snapshot exceeding the endpoint read bound is rejected before reconstruction');
   let overCountSnapshotWasYielded=false;for await(const _snapshot of history2.store.snapshotCandidates(history2.sessionId,1,undefined,undefined,1))overCountSnapshotWasYielded=true;assert.strictEqual(overCountSnapshotWasYielded,false,'a snapshot over the endpoint file-count bound is rejected before it can seed a reconstruction Map');
   const total=await fixture({'src/a.ts':'alpha','src/b.ts':'beta'});try{await assert.rejects(()=>materialize(total,'before',{maxTotalBytes:3}),/total byte limit/);}finally{await fs.rm(total.root,{recursive:true,force:true});}
   const small=await fixture({'src/a.ts':'four'});try{await assert.rejects(()=>materialize(small,'before',{maxFileBytes:3}),/per-file byte/);}finally{await fs.rm(small.root,{recursive:true,force:true});}
   const credential=await fixture({'src/credential.ts':`export const apiKey = "ghp_${'C'.repeat(40)}";`});try{await assert.rejects(()=>materialize(credential),/resembles a credential/);}finally{await fs.rm(credential.root,{recursive:true,force:true});}
  }finally{await fs.rm(history2.root,{recursive:true,force:true});}
 });

 it('rejects filesystem aliases and missing or corrupted content blobs',async()=>{
  const aliases=await fixture({'Foo/a.ts':'one','foo/b.ts':'two'});
  try{
   if(process.platform==='win32'||process.platform==='darwin')await assert.rejects(()=>materialize(aliases),/alias/);
   const broken=await fixture({'src/a.ts':'integrity'});try{
    const hash=hashContent('integrity'),blob=path.join(broken.root,'content',hash);await fs.writeFile(blob,'changed');
    await assert.rejects(()=>materialize(broken),/integrity/);
    await fs.unlink(blob);await assert.rejects(()=>materialize(broken));
   }finally{await fs.rm(broken.root,{recursive:true,force:true});}
  }finally{await fs.rm(aliases.root,{recursive:true,force:true});}
 });
});
