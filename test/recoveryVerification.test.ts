import * as assert from 'assert';
import { randomUUID } from 'crypto';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { hashContent } from '../src/core/content';
import { createVerificationState, matchesRecoveryVerificationReference, RecoveryVerificationReference, summarizeVerificationEntries, validateVerificationEntry, validateVerificationRecoveryLink, VerificationRecoveryLink, VerificationRunStarted, VerificationStore } from '../src/core/verification';

describe('Selective recovery verification evidence',()=>{
 const sessionId=randomUUID(),targetHash=hashContent('recovered'),reference:RecoveryVerificationReference={sessionId,sequence:12,targetHash};
 const event={sessionId,sequence:12,kind:'modify',path:'src/file.ts',contentHash:targetHash};
 const manifest={'src/file.ts':targetHash};
 const start:VerificationRunStarted={schemaVersion:1,kind:'started',runId:randomUUID(),workspaceId:hashContent('workspace'),
  sessionId,profileId:'unit',startedAt:100,before:createVerificationState(manifest,true,0)};
 const link:VerificationRecoveryLink={schemaVersion:1,kind:'recovery-link',runId:start.runId,workspaceId:start.workspaceId,
  sessionId,beforeFingerprint:start.before.fingerprint,references:[reference],linkedAt:101};

 it('requires the exact recorded result and matching current endpoint',()=>{
  assert.strictEqual(matchesRecoveryVerificationReference(reference,event,manifest,sessionId,12),true);
  assert.strictEqual(matchesRecoveryVerificationReference(reference,event,manifest,sessionId,13),true);
  assert.strictEqual(matchesRecoveryVerificationReference(reference,undefined,manifest,sessionId,12),false);
  assert.strictEqual(matchesRecoveryVerificationReference(reference,event,manifest,randomUUID(),12),false);
  assert.strictEqual(matchesRecoveryVerificationReference(reference,event,manifest,sessionId,11),false);
  assert.strictEqual(matchesRecoveryVerificationReference(reference,{...event,sequence:11},manifest,sessionId,12),false);
  assert.strictEqual(matchesRecoveryVerificationReference(reference,{...event,kind:'save'},manifest,sessionId,12),false);
  assert.strictEqual(matchesRecoveryVerificationReference(reference,{...event,contentHash:hashContent('other')},manifest,sessionId,12),false);
  assert.strictEqual(matchesRecoveryVerificationReference(reference,event,{'src/file.ts':hashContent('later')},sessionId,12),false);
  assert.strictEqual(matchesRecoveryVerificationReference(reference,event,{},sessionId,12),false);
 });

 it('matches creation and deletion only when the endpoint agrees',()=>{
  assert.strictEqual(matchesRecoveryVerificationReference(reference,{...event,kind:'create'},manifest,sessionId,12),true);
  const deletion={...reference,targetHash:null},deleted={sessionId,sequence:12,kind:'delete',path:'src/file.ts'};
  assert.strictEqual(matchesRecoveryVerificationReference(deletion,deleted,{},sessionId,12),true);
  assert.strictEqual(matchesRecoveryVerificationReference(deletion,deleted,manifest,sessionId,12),false);
  assert.strictEqual(matchesRecoveryVerificationReference(deletion,event,{},sessionId,12),false);
 });

 it('validates separate references while preserving strict legacy records',()=>{
  assert.doesNotThrow(()=>validateVerificationEntry(start));
  assert.strictEqual(summarizeVerificationEntries([start])[0]?.recovery,undefined);
  assert.throws(()=>validateVerificationEntry({...start,recovery:[reference]}),/Unknown verification start record field/);
  assert.doesNotThrow(()=>validateVerificationRecoveryLink(link));
  for(const references of [[],[reference,reference],[{...reference,sessionId:randomUUID()}],
   [{...reference,sequence:0}],[{...reference,sequence:Number.MAX_SAFE_INTEGER}],
   [{...reference,targetHash:'bad'}],[{...reference,path:'src/file.ts'}],Array(33).fill(reference)]){
   assert.throws(()=>validateVerificationRecoveryLink({...link,references}),/recovery verification/);
  }
  assert.throws(()=>validateVerificationRecoveryLink({...link,sessionId:randomUUID()}),/recovery verification reference/);
 });

 it('keeps v1 records readable and refuses incomplete or mismatched sidecar writes',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-recovery-link-')),store=new VerificationStore(root,start.workspaceId);
  try{
   await store.append(start);
   await assert.rejects(store.appendRecoveryLink(link),/matching complete verification endpoint/);
   assert.strictEqual((await store.runs())[0]?.recovery,undefined);
   await store.appendHistoryLink({schemaVersion:1,kind:'endpoint-link',runId:start.runId,workspaceId:start.workspaceId,
    phase:'before',sessionId,sequence:15,rootCount:1,fingerprint:start.before.fingerprint,linkedAt:100});
   await assert.rejects(store.appendRecoveryLink({...link,beforeFingerprint:hashContent('wrong')}),/matching complete verification endpoint/);
   await assert.rejects(store.appendRecoveryLink({...link,references:[{...reference,sequence:16}]}),/matching complete verification endpoint/);
   await store.appendRecoveryLink(link);
   await store.appendRecoveryLink(link);
   await assert.rejects(store.appendRecoveryLink({...link,linkedAt:102}),/different recovery link/);
   const raw=await fs.readFile(path.join(root,'verification-v1.jsonl'),'utf8');
   assert.deepStrictEqual(JSON.parse(raw.trim()),start);
   assert.deepStrictEqual((await store.runs())[0]?.recovery,[reference]);
   assert.deepStrictEqual(await store.recoveryLinks(),[link]);
   const alias=path.join(root,'ancestor-alias');
   await fs.symlink(path.dirname(root),alias,process.platform==='win32'?'junction':'dir');
   const aliased=new VerificationStore(path.join(alias,path.basename(root)),start.workspaceId);
   assert.deepStrictEqual(await aliased.recoveryLinks(),[link],'a symlinked ancestor is supported');
   const sidecar=path.join(root,'verification-recovery-links-v1.jsonl');
   await fs.writeFile(sidecar,'{broken');
   await assert.rejects(store.recoveryLinks());
   assert.strictEqual((await store.runs())[0]?.recovery,undefined,'corrupt optional sidecar leaves ordinary history readable');
   assert.deepStrictEqual(await store.entries(),[start]);
   await fs.writeFile(sidecar,JSON.stringify({...link,beforeFingerprint:hashContent('wrong')})+'\n');
   assert.deepStrictEqual(await store.recoveryLinks(),[],'mismatched links cannot annotate a run');
   const hardlink=path.join(root,'recovery-hardlink.jsonl');
   await fs.link(sidecar,hardlink);
   await assert.rejects(store.recoveryLinks(),/Unsafe recovery links file/);
   assert.strictEqual((await store.runs())[0]?.recovery,undefined,'hard links cannot annotate a run');
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
});
