import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { pathToFileURL } from 'url';
import { hashContent } from '../src/core/content';
import { planInterruptedWorkspaceRestore, restoreBackupDirectoryPath, restoreExecutionContextMatches, restoreTemporaryPath, restoreWorkspace, RestoreExecutionContext, RestoreRollbackIncompleteError } from '../src/core/restore';
import { RestoreJournalDraft, RestoreJournalStore, restoreJournalMaxEntries } from '../src/core/restoreJournal';

describe('interrupted workspace restore journal',()=>{
 it('invalidates a reviewed restore plan when the workspace context changes',()=>{
  const historyStore={},session={},journalStore={},expected:RestoreExecutionContext={historyStore,session,journalStore,generation:4,rootSignature:'["file:///workspace-a"]'};
  assert.strictEqual(restoreExecutionContextMatches(expected,{...expected}),true);
  assert.strictEqual(restoreExecutionContextMatches(expected,{...expected,rootSignature:'["file:///workspace-b"]'}),false);
  assert.strictEqual(restoreExecutionContextMatches(expected,{...expected,generation:5}),false);
  assert.strictEqual(restoreExecutionContextMatches(expected,{...expected,historyStore:{}}),false);
  assert.strictEqual(restoreExecutionContextMatches(expected,{...expected,session:{}}),false);
  assert.strictEqual(restoreExecutionContextMatches(expected,{...expected,journalStore:{}}),false);
 });

 it('survives store recreation and only clears the matching transaction',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-restore-journal-'));
  try{
   const transactionId=randomUUID(),draft:RestoreJournalDraft={transactionId,workspaceId:'workspace-1',sessionId:'session-1',createdAt:Date.now(),entries:[{folderUri:pathToFileURL(root).toString(),path:'src/a.ts',temporaryPath:restoreTemporaryPath('src/a.ts',transactionId),beforeHash:hashContent('before'),targetHash:hashContent('target')}]};
   const first=new RestoreJournalStore(root,'workspace-1');await first.write(draft);
   const reopened=await new RestoreJournalStore(root,'workspace-1').read();assert.ok(reopened);assert.strictEqual(reopened.transactionId,draft.transactionId);assert.strictEqual(reopened.entries[0]!.beforeHash,hashContent('before'));assert.strictEqual(reopened.entries[0]!.targetHash,hashContent('target'));
   await assert.rejects(()=>first.clear(randomUUID()),/different restore transaction/);assert.strictEqual(await first.clear(draft.transactionId),true);assert.strictEqual(await first.read(),undefined);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('fails closed on tampered data and keeps the journal for diagnosis',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-restore-journal-tampered-'));
  try{
   const transactionId=randomUUID(),draft:RestoreJournalDraft={transactionId,workspaceId:'workspace-1',sessionId:'session-1',createdAt:Date.now(),entries:[{folderUri:pathToFileURL(root).toString(),path:'src/a.ts',temporaryPath:restoreTemporaryPath('src/a.ts',transactionId),beforeHash:hashContent('before'),targetHash:hashContent('target')}]},store=new RestoreJournalStore(root,'workspace-1');await store.write(draft);
   const file=path.join(root,'restore-journal-v1.json'),record=JSON.parse(await fs.readFile(file,'utf8')) as {entries:{path:string}[]};record.entries[0]!.path='../outside';await fs.writeFile(file,JSON.stringify(record));await assert.rejects(()=>store.read(),/Unsafe|invalid|integrity/i);assert.strictEqual(await fs.access(file).then(()=>true,()=>false),true);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('publishes only one journal when two writers race',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-restore-journal-race-'));
  try{
   const drafts=[randomUUID(),randomUUID()].map(transactionId=>({transactionId,workspaceId:'workspace-1',sessionId:'session-1',createdAt:Date.now(),entries:[{folderUri:pathToFileURL(root).toString(),path:'a',temporaryPath:restoreTemporaryPath('a',transactionId),beforeHash:null,targetHash:hashContent('target')}]}));
   const results=await Promise.allSettled(drafts.map(draft=>new RestoreJournalStore(root,'workspace-1').write(draft)));
   assert.equal(results.filter(result=>result.status==='fulfilled').length,1);
   const saved=await new RestoreJournalStore(root,'workspace-1').read();assert.ok(saved);
   assert.ok(drafts.some(draft=>draft.transactionId===saved.transactionId));
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('rejects invalid local targets and journals above the entry limit before writing',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-restore-journal-invalid-')),store=new RestoreJournalStore(root,'workspace-1'),base={transactionId:randomUUID(),workspaceId:'workspace-1',sessionId:'session-1',createdAt:Date.now()};
  try{
   await assert.rejects(()=>store.write({...base,entries:[{folderUri:'https://example.test/',path:'src/a.ts',temporaryPath:'src/a.tmp',beforeHash:null,targetHash:hashContent('target')}]}),/non-local/);
   await assert.rejects(()=>store.write({...base,entries:[{folderUri:pathToFileURL(root).toString(),path:'../outside',temporaryPath:'../outside.tmp',beforeHash:null,targetHash:hashContent('target')}]}),/Unsafe|invalid/);
   await assert.rejects(()=>store.write({...base,entries:[{folderUri:pathToFileURL(root).toString(),path:'src/a.ts',temporaryPath:'src/forged.tmp',beforeHash:null,targetHash:hashContent('target')}]}),/invalid temporary path/);
   const tooMany=Array.from({length:restoreJournalMaxEntries+1},(_,index)=>{const transactionId=base.transactionId;const filePath=`src/${index}.ts`;return{folderUri:pathToFileURL(root).toString(),path:filePath,temporaryPath:restoreTemporaryPath(filePath,transactionId),beforeHash:null,targetHash:hashContent('target')};});
   await assert.rejects(()=>store.write({...base,entries:tooMany}),/header is invalid/);assert.strictEqual(await fs.access(path.join(root,'restore-journal-v1.json')).then(()=>true,()=>false),false);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('plans completion or rollback only for journaled endpoint contents',()=>{
  const rootPath='workspace-root',base={rootPath,path:'src/a.ts',beforeHash:hashContent('before'),targetHash:hashContent('target'),beforeContent:'before',targetContent:'target'};
  const finish=planInterruptedWorkspaceRestore([{...base,currentContent:'before'}],'complete');assert.deepStrictEqual(finish.conflicts,[]);assert.strictEqual(finish.groups[0]!.entries[0]!.historicalContent,'target');
  const rollback=planInterruptedWorkspaceRestore([{...base,currentContent:'target'}],'rollback');assert.deepStrictEqual(rollback.conflicts,[]);assert.strictEqual(rollback.groups[0]!.entries[0]!.historicalContent,'before');
  const mixed=planInterruptedWorkspaceRestore([{...base,currentContent:'third value'}],'rollback');assert.deepStrictEqual(mixed.groups,[]);assert.deepStrictEqual(mixed.conflicts,[{rootPath,path:'src/a.ts'}]);
  const interruptedStage=planInterruptedWorkspaceRestore([{...base,currentContent:'before',temporaryContent:'target'}],'complete');assert.deepStrictEqual(interruptedStage.conflicts,[]);assert.strictEqual(interruptedStage.groups[0]!.entries[0]!.historicalContent,'target');
  const unexpectedStage=planInterruptedWorkspaceRestore([{...base,currentContent:'before',temporaryContent:'third value'}],'complete');assert.deepStrictEqual(unexpectedStage.groups,[]);assert.deepStrictEqual(unexpectedStage.conflicts,[{rootPath,path:'src/a.ts'}]);
  assert.throws(()=>planInterruptedWorkspaceRestore([{...base,currentContent:'before',targetContent:'bad target'}],'complete'),/does not match the journal/);
  const gap=planInterruptedWorkspaceRestore([{...base,currentContent:undefined,backupExists:true,backupContent:'before',backupNewContent:'target'}],'complete');
  assert.deepEqual(gap.conflicts,[]);assert.equal(gap.groups[0]?.entries[0]?.historicalContent,'target');
  assert.equal(planInterruptedWorkspaceRestore([{...base,currentContent:undefined,backupExists:true}],'complete').conflicts.length,1);
  assert.equal(planInterruptedWorkspaceRestore([{...base,currentContent:'before',cleanupExists:true,cleanupContent:'third'}],'complete').conflicts.length,1);
 });
 it('rejects journal targets inside a derived backup directory',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-restore-journal-collision-'));
  try{
   const transactionId=randomUUID(),folderUri=pathToFileURL(root).toString(),first='src/a.ts',
    nested=restoreBackupDirectoryPath(first,transactionId)+'/file';
   const entries=[first,nested].map(name=>({folderUri,path:name,temporaryPath:restoreTemporaryPath(name,transactionId),
    beforeHash:null,targetHash:hashContent('target')}));
   await assert.rejects(new RestoreJournalStore(root,'workspace-1').write({transactionId,workspaceId:'workspace-1',
    sessionId:'session-1',createdAt:Date.now(),entries}),/staging directory collides/);
   const cleanup=restoreTemporaryPath(first,transactionId)+'.cleanup/file';
   const cleanupEntries=[first,cleanup].map(name=>({folderUri,path:name,temporaryPath:restoreTemporaryPath(name,transactionId),beforeHash:null,targetHash:hashContent('target')}));
   await assert.rejects(new RestoreJournalStore(root,'workspace-1').write({transactionId,workspaceId:'workspace-1',sessionId:'session-1',createdAt:Date.now(),entries:cleanupEntries}),/staging directory collides/);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('defers rollback when the workspace policy changes during a batch',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-restore-policy-'));let allowed=true;
  try{
   await fs.writeFile(path.join(root,'a'),'before');await fs.writeFile(path.join(root,'b'),'before');
   const entries=['a','b'].map(name=>({path:name,expectedCurrentHash:hashContent('before'),historicalContent:'target'}));
   await assert.rejects(()=>restoreWorkspace(root,entries,{transactionId:randomUUID(),isCancelled:()=>!allowed,canRollback:()=>allowed,onProgress:()=>{allowed=false;}}),RestoreRollbackIncompleteError);
   assert.equal(await fs.readFile(path.join(root,'a'),'utf8'),'target');assert.equal(await fs.readFile(path.join(root,'b'),'utf8'),'before');
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
});
