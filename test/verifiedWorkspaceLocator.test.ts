import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { hashContent } from '../src/core/content';
import { HistoryStore } from '../src/core/store';
import { createVerificationState, VerificationStore } from '../src/core/verification';
import { assertVerifiedWorkspaceLineage, displayVerifiedWorkspaceOmissions, isVerifiedWorkspacePath, locateVerifiedWorkspacePaths, verificationRootPrefixes, verifiedRecoveryPaths } from '../src/core/verifiedWorkspaceLocator';
import type { HistoryEvent } from '../src/core/model';
import { WorkspaceReferenceReader } from '../src/core/workspaceReferenceReader';
import { LastKnownWorkingState } from '../src/core/lastKnownWorkingState';

describe('verified multi-root working states',()=>{
 const uris=['file:///workspace/one','file:///workspace/two'];
 const key=(i:number,name:string)=>'@'+hashContent(uris[i]!).slice(0,12)+'/'+name;
 const a=hashContent('a'),b=hashContent('b');
 it('accepts literal prefix-shaped directories in a validated single root',()=>{
  const name='@012345abcdef/nested/file.py';
  assert.equal(isVerifiedWorkspacePath(name,verificationRootPrefixes([uris[0]!])),true);
  assert.equal(isVerifiedWorkspacePath(name,verificationRootPrefixes(uris)),false);
  assert.equal(isVerifiedWorkspacePath('../outside',[]),false);
 });
 it('withholds unsafe and excessive excluded names from previews',()=>{
  const unsafe=['bad\nname','bad\u0085name','bad\u2028name','bad\u2029name','bad\u202ename','bad\u0000name',
   'bad\ud800name','sk-'+('a'.repeat(24)),'x'.repeat(241),'Authorization: Bearer example'];
  const result=displayVerifiedWorkspaceOmissions(['safe.py',...unsafe]);
  assert.deepEqual(result,{paths:['safe.py'],suppressed:unsafe.length});
  const count=displayVerifiedWorkspaceOmissions(Array.from({length:501},(_,i)=>`a${i}`));
  assert.equal(count.paths.length,500);assert.equal(count.suppressed,1);
  const bytes=displayVerifiedWorkspaceOmissions(Array.from({length:100},(_,i)=>`${i}-${'é'.repeat(100)}`));
  assert.ok(bytes.paths.reduce((sum,name)=>sum+Buffer.byteLength(name),0)<=8192);
  assert.equal(bytes.paths.length+bytes.suppressed,100);assert.ok(bytes.suppressed>0);
 });
 it('rejects contradictory lineage even when the final fingerprint could match',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-verified-contradiction-'));
  try{
   const workspaceId=hashContent('workspace'),history=new HistoryStore(root,workspaceId);
   await history.storeContent('a');await history.storeContent('b');
   for(const operation of ['delete','create','rename'] as const){
    const session=await history.startSession(),common={schemaVersion:1 as const,workspaceId,sessionId:session.id,timestamp:1};
    const original={[key(0,'a.py')]:a,[key(1,'b.py')]:b};
    await history.append({...common,id:'start',sequence:1,kind:'session-start'},1000);
    await history.append({...common,id:'base',sequence:2,kind:'workspace-baseline'},1000);
    await history.snapshot(session.id,2,original,true);
    const event:HistoryEvent=operation==='rename'
     ?{...common,id:'change',sequence:3,kind:operation,oldPath:key(0,'a.py'),path:key(1,'b.py')}
     :{...common,id:'change',sequence:3,kind:operation,path:key(0,'a.py'),contentHash:b,
       ...(operation==='delete'?{previousHash:b}:{})};
    await history.append(event,1000);
    await assert.rejects(()=>assertVerifiedWorkspaceLineage(history,session.id,3,createVerificationState(original,true,0),[],uris),/version|creation|destination/);
   }
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
 it('never restores over a visible path tainted by a later excluded rename',()=>{
  const common={schemaVersion:1 as const,workspaceId:'a'.repeat(64),sessionId:'session',timestamp:1,id:'event',sequence:3};
  const events:HistoryEvent[]=[
   {...common,kind:'rename',oldPath:key(0,'private/secret.py'),path:key(0,'safe.py')},
   {...common,sequence:4,kind:'modify',path:key(0,'safe.py'),contentHash:b},
   {...common,sequence:5,kind:'create',path:key(1,'new.py'),contentHash:a},
  ];
  const paths=verifiedRecoveryPaths(new Map([[key(0,'safe.py'),a]]),events,verificationRootPrefixes(uris),['private/**']);
  assert.equal(paths.has(key(0,'safe.py')),false);
  assert.equal(paths.has(key(1,'new.py')),true);
  const metadata:HistoryEvent={...common,kind:'checkpoint',path:key(0,'unobserved.py'),contentHash:b};
  assert.equal(verifiedRecoveryPaths(new Map(),[metadata],verificationRootPrefixes(uris),[]).size,0);
  const forged:HistoryEvent={...common,kind:'rename',oldPath:key(0,'safe.py'),path:key(1,'unrelated.py'),contentHash:b};
  assert.throws(()=>verifiedRecoveryPaths(new Map([[key(0,'safe.py'),a]]),[forged],verificationRootPrefixes(uris),[]),/version mismatch/);
  assert.throws(()=>verifiedRecoveryPaths(new Map([[key(0,'safe.py'),a]]),
   [{...common,kind:'modify',path:key(0,'safe.py'),contentHash:b,previousHash:b}],verificationRootPrefixes(uris),[]),/previous version/);
 });
 it('namespaces roots independently and rejects duplicate identities',()=>{
  assert.equal(verificationRootPrefixes(uris).length,2);
  assert.deepEqual(verificationRootPrefixes([uris[0]!]),[]);
  assert.throws(()=>verificationRootPrefixes([uris[0]!,uris[0]!]));
 });
 it('compares only linked, complete manifests with matching root namespaces',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-verified-locator-'));
  try{
   const workspaceId=hashContent('workspace'),history=new HistoryStore(root,workspaceId);
   const files={[key(0,'src/a.py')]:a,[key(1,'src/a.py')]:b};
   const state=createVerificationState(files,true,0);
   const selected={profileId:'test',fingerprint:state.fingerprint,verifiedAt:1,
    run:{workspaceId,runId:'run',sessionId:'session',after:state}} as LastKnownWorkingState;
   const link={phase:'after',sessionId:'session',sequence:2,rootCount:2,fingerprint:state.fingerprint};
   const verification={workspaceId,historyLinks:async()=>[link]} as unknown as VerificationStore;
   const reader={read:async()=>({entries:Object.entries(files)})} as unknown as WorkspaceReferenceReader;
   const current={[key(0,'src/a.py')]:b,[key(1,'src/a.py')]:b,[key(1,'new.py')]:a};
   const result=await locateVerifiedWorkspacePaths(history,verification,selected,current,[],uris,reader);
   assert.deepEqual(result?.diff.counts,{added:1,removed:0,modified:1});
   const excluded=key(0,'src/a.py'),visibleCurrent={[key(1,'src/a.py')]:b,[key(1,'new.py')]:a};
   const newlyExcluded=await locateVerifiedWorkspacePaths(history,verification,selected,visibleCurrent,[excluded],uris,reader);
   assert.equal(newlyExcluded?.excludedPaths,1,'a path excluded after verification remains part of the original fingerprint');
   assert.deepEqual(newlyExcluded?.diff.counts,{added:1,removed:0,modified:0});
   assert.ok(!newlyExcluded?.diff.changes.some(change=>change.path===excluded),'excluded names never appear in the result');
   const visibleState=createVerificationState({[key(1,'src/a.py')]:b},true,0);
   const alreadyExcluded={...selected,fingerprint:visibleState.fingerprint,run:{...selected.run,after:visibleState}};
   link.fingerprint=visibleState.fingerprint;
   assert.equal((await locateVerifiedWorkspacePaths(history,verification,alreadyExcluded,visibleCurrent,[excluded],uris,reader))?.excludedPaths,1,
    'an originally excluded path may remain in the historical inventory');
   const unknownState=createVerificationState({[key(1,'other.py')]:a},true,0);
   const unknownPolicy={...selected,fingerprint:unknownState.fingerprint,run:{...selected.run,after:unknownState}};
   link.fingerprint=unknownState.fingerprint;
   assert.equal(await locateVerifiedWorkspacePaths(history,verification,unknownPolicy,visibleCurrent,[excluded],uris,reader),undefined,
    'an unknown original policy cannot authorize a partial path comparison');
   link.fingerprint=state.fingerprint;
   assert.equal(await locateVerifiedWorkspacePaths(history,verification,selected,current,[],[uris[0]!],reader),undefined);
   assert.equal(await locateVerifiedWorkspacePaths(history,verification,selected,{'unknown.py':a},[],uris,reader),undefined);
   link.fingerprint='0'.repeat(64);
   assert.equal(await locateVerifiedWorkspacePaths(history,verification,selected,current,[],uris,reader),undefined);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
 it('refuses recovery when a rename carries excluded content into a visible root',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-verified-lineage-'));
  try{
   const workspaceId=hashContent('workspace'),history=new HistoryStore(root,workspaceId),session=await history.startSession();
   await history.storeContent('a');await history.storeContent('b');
   const common={schemaVersion:1 as const,workspaceId,sessionId:session.id,timestamp:1};
   await history.append({...common,id:'start',sequence:1,kind:'session-start'},1000);
   await history.append({...common,id:'base',sequence:2,kind:'workspace-baseline'},1000);
   await history.snapshot(session.id,2,{[key(0,'private/a.py')]:a,[key(1,'safe.py')]:b},true);
   await history.append({...common,id:'rename',sequence:3,kind:'rename',oldPath:key(0,'private/a.py'),path:key(1,'public.py')},1000);
   const expected=createVerificationState({[key(1,'public.py')]:a,[key(1,'safe.py')]:b},true,0);
   await assertVerifiedWorkspaceLineage(history,session.id,3,expected,[],uris);
   await assert.rejects(assertVerifiedWorkspaceLineage(history,session.id,3,expected,['private/**'],uris),/excluded origin/);
   await assert.rejects(assertVerifiedWorkspaceLineage(history,session.id,3,expected,[],uris,()=>true),/cancelled/);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
 it('validates the original fingerprint before omitting newly excluded recovery paths',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-verified-policy-'));
  try{
   const workspaceId=hashContent('workspace'),history=new HistoryStore(root,workspaceId),session=await history.startSession();
   await history.storeContent('a');await history.storeContent('b');
   const common={schemaVersion:1 as const,workspaceId,sessionId:session.id,timestamp:1};
   await history.append({...common,id:'start',sequence:1,kind:'session-start'},1000);
   await history.append({...common,id:'base',sequence:2,kind:'workspace-baseline'},1000);
   const visible=key(0,'safe.py'),excluded=key(1,'private/secret.py'),files={[visible]:a,[excluded]:b};
   await history.snapshot(session.id,2,files,true);
   const expected=createVerificationState(files,true,0);
   let omissions:{paths:string[];suppressed:number}|undefined;
   const result=await assertVerifiedWorkspaceLineage(history,session.id,2,expected,['private/**'],uris,()=>false,value=>{omissions=value;});
   assert.deepEqual([...result],[[visible,a]]);assert.equal(result.has(excluded),false);
   assert.deepEqual(omissions,{paths:[excluded],suppressed:0});
   const previouslyExcluded=createVerificationState({[visible]:a},true,0);
   assert.deepEqual([...await assertVerifiedWorkspaceLineage(history,session.id,2,previouslyExcluded,['private/**'],uris,()=>false,value=>{omissions=value;})],[[visible,a]]);
   assert.deepEqual(omissions,{paths:[],suppressed:0});
   const unknown=createVerificationState({[key(0,'unknown.py')]:a},true,0);
   let disclosed=false;
   await assert.rejects(assertVerifiedWorkspaceLineage(history,session.id,2,unknown,['private/**'],uris,()=>false,()=>{disclosed=true;}),/does not match/);
   assert.equal(disclosed,false);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
 it('returns only fingerprint-verified replay references when a later snapshot diverges',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-verified-divergent-'));
  try{
   const workspaceId=hashContent('workspace'),history=new HistoryStore(root,workspaceId),session=await history.startSession();
   await history.storeContent('a');await history.storeContent('b');
   const common={schemaVersion:1 as const,workspaceId,sessionId:session.id,timestamp:1};
   await history.append({...common,id:'start',sequence:1,kind:'session-start'},1000);
   await history.append({...common,id:'base',sequence:2,kind:'workspace-baseline'},1000);
   const original={[key(0,'safe.py')]:a};
   await history.snapshot(session.id,2,original,true);
   await history.append({...common,id:'save',sequence:3,kind:'save',path:key(0,'safe.py'),contentHash:b},1000);
   await history.snapshot(session.id,3,{[key(1,'unverified.py')]:a},true);
   const expected=createVerificationState({[key(0,'safe.py')]:b},true,0);
   const references=await assertVerifiedWorkspaceLineage(history,session.id,3,expected,[],uris);
   assert.deepEqual([...references],[[key(0,'safe.py'),b]]);
   assert.equal(references.has(key(1,'unverified.py')),false);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
});
