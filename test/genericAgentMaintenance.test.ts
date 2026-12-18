import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { GenericAgentReportStore, genericAgentDraft } from '../src/core/genericAgentReports';
import { HistoryStore } from '../src/core/store';
import { compactStorage } from '../src/core/storageCompaction';
import { manageStorageGarbageCollection } from '../src/core/storageGarbageCollection';
import { createMaintenanceFixtureDirectory, maintenanceFixtureParent } from './maintenanceFixture';

describe('generic reports in storage maintenance',function(){
 this.timeout(120000);
 const workspaceId='a'.repeat(64);
 let temp:string,root:string;
 beforeEach(async()=>{
  temp=await fs.realpath(await fs.mkdtemp(path.join(maintenanceFixtureParent(),'parallax-generic-maintenance-')));
  root=path.join(temp,'store');await createMaintenanceFixtureDirectory(root);
 });
 afterEach(async()=>{await fs.rm(temp,{recursive:true,force:true});});
 it('preserves report bytes and evidence in copies and quarantine',async()=>{
  const history=new HistoryStore(root,workspaceId);await history.acquireWriterLease();
  let sessionId:string,hash:string;
  try{
   const session=await history.startSession();sessionId=session.id;
   hash=await history.storeContent('recorded');
   const common={schemaVersion:1 as const,workspaceId,sessionId,timestamp:1};
   await history.append({...common,id:randomUUID(),sequence:1,kind:'session-start'},1000);
   await history.append({...common,id:randomUUID(),sequence:2,kind:'workspace-baseline'},1000);
   await history.snapshot(sessionId,2,{},true);
   await history.append({...common,id:'edit',sequence:3,kind:'create',path:'src/a.ts',contentHash:hash},1000);
   await history.append({...common,id:randomUUID(),sequence:4,kind:'session-end'},1000);
   await history.endSession(session);
   await history.storeContent('orphan');
  }finally{await history.releaseWriterLease();}
  const config={directory:root,workspaceId,patterns:[],rootPrefixes:[]};
  const reports=new GenericAgentReportStore(root,workspaceId);
  const draft=genericAgentDraft(workspaceId,{agent:'Test',taskId:'one',kind:'change-reported',
   evidence:{path:'src/a.ts',sessionId,eventId:'edit',sequence:3}});
  await reports.append(draft,async()=>true);
  const dir=path.join(root,'generic-agent-reports-v1'),name=(await fs.readdir(dir))[0]!;
  const bytes=await fs.readFile(path.join(dir,name));
  const output=path.join(temp,'copy'),preview=await compactStorage(config,output);
  await compactStorage(config,output,preview.confirmation);
  assert.deepEqual(await fs.readFile(path.join(output,'generic-agent-reports-v1',name)),bytes);
  const quarantine=path.join(temp,'quarantine');
  const gc=await manageStorageGarbageCollection(config,quarantine,'quarantine');
  assert.equal(gc.files,1);
  if(process.platform==='linux'||process.platform==='win32')await manageStorageGarbageCollection(config,quarantine,'quarantine',gc.confirmation);
  else await assert.rejects(manageStorageGarbageCollection(config,quarantine,'quarantine',gc.confirmation),/require Linux directory handles/);
  assert.deepEqual(await fs.readFile(path.join(dir,name)),bytes);
  assert.deepEqual(await fs.readFile(path.join(root,'content',hash)),Buffer.from('recorded'));
  await assert.rejects(compactStorage({...config,patterns:['src/**']},path.join(temp,'excluded')),/excluded|unavailable/);
 });
 it('refuses active locks, invalid slots and foreign reports',async()=>{
  const history=new HistoryStore(root,workspaceId);await history.acquireWriterLease();
  try{const s=await history.startSession();await history.endSession(s);}finally{await history.releaseWriterLease();}
  const config={directory:root,workspaceId,patterns:[],rootPrefixes:[]};
  const reports=new GenericAgentReportStore(root,workspaceId);
  await reports.append(genericAgentDraft(workspaceId,{agent:'Test',taskId:'one',kind:'started'}),async()=>true);
  const dir=path.join(root,'generic-agent-reports-v1'),lock=path.join(dir,'.write-lock');
  await fs.mkdir(lock);
  await assert.rejects(manageStorageGarbageCollection(config,path.join(temp,'q'),'quarantine'),/Generic report writer/);
  await assert.rejects(compactStorage(config,path.join(temp,'copy')),/generic report/);
  await fs.rmdir(lock);await fs.writeFile(path.join(dir,'bad.json'),'{}');
  await assert.rejects(manageStorageGarbageCollection(config,path.join(temp,'q'),'quarantine'),/generic report/);
  await fs.unlink(path.join(dir,'bad.json'));
  await assert.rejects(compactStorage({...config,workspaceId:'b'.repeat(64)},path.join(temp,'foreign')));
 });
});
