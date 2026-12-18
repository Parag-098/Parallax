import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { HistoryStore } from '../src/core/store';
import { createHistoryArchivePathVisibility, importHistoryArchive, inspectHistoryArchive, prepareHistoryArchive, previewHistoryArchiveImport } from '../src/core/historyArchive';

describe('offline file history archive',()=>{
 const workspaceId='a'.repeat(64);
 let root:string,storePath:string,config:{directory:string;workspaceId:string;patterns:string[];rootPrefixes:string[]};
 beforeEach(async()=>{
  root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-history-archive-'));
  storePath=path.join(root,'source');await fs.mkdir(storePath);
  config={directory:storePath,workspaceId,patterns:[],rootPrefixes:[]};
  const store=new HistoryStore(storePath,workspaceId);await store.acquireWriterLease();
  try{
   const session=await store.startSession(),hash=await store.storeContent('initial\n'),next=await store.storeContent('changed\n');
   const append=async(sequence:number,kind:'session-start'|'workspace-baseline'|'modify'|'session-end',extra:object={})=>
    store.append({schemaVersion:1,id:randomUUID(),workspaceId,sessionId:session.id,sequence,timestamp:Date.now(),kind,...extra},100);
   await append(1,'session-start');await append(2,'workspace-baseline',{metadata:{files:'1',complete:'true'}});
   await store.snapshot(session.id,2,{'src/a.ts':hash},true);
   await store.checkpoint(session.id,'baseline',2);
   await append(3,'modify',{path:'src/a.ts',contentHash:next,previousHash:hash,metadata:{operation:'parallax-recovery'}});
   await append(4,'session-end');await store.endSession(session);
  }finally{await store.releaseWriterLease();}
 });
 afterEach(async()=>{await fs.rm(root,{recursive:true,force:true});});
 it('distinguishes trusted single-root literal directories from multi-root prefixes',()=>{
  const literal='@012345abcdef/file.ts',policy={patterns:[],rootPrefixes:[]};
  assert.equal(createHistoryArchivePathVisibility(policy)(literal),false);
  assert.equal(createHistoryArchivePathVisibility({...policy,singleRoot:true})(literal),true);
  const multi=createHistoryArchivePathVisibility({...policy,rootPrefixes:['abcdef123456'],singleRoot:true});
  assert.equal(multi(literal),false);assert.equal(multi('@abcdef123456/file.ts'),true);
  assert.equal(createHistoryArchivePathVisibility({...policy,singleRoot:true,patterns:['**/file.ts']})(literal),false);
 });
 it('round trips complete file history, checkpoints, content and stable identities into a new store',async()=>{
  const prepared=await prepareHistoryArchive(config);
  assert.equal(prepared.summary.sessions,1);assert.equal(prepared.summary.events,4);
  assert.equal(prepared.summary.checkpoints,1);assert.equal(prepared.summary.blobs,2);
  const output=path.join(root,'imported'),preview=await previewHistoryArchiveImport(prepared.bytes,config,workspaceId,output,storePath);
  await assert.rejects(importHistoryArchive(prepared.bytes,config,workspaceId,output,storePath,'0'.repeat(64)),/confirmation/);
  await importHistoryArchive(prepared.bytes,config,workspaceId,output,storePath,preview.confirmation);
  const source=new HistoryStore(storePath,workspaceId,true),imported=new HistoryStore(output,workspaceId,true);
  const sessionId=inspectHistoryArchive(prepared.bytes,config,workspaceId).archive.sessions[0]!.session.id;
  const originalEvents=await source.eventsBetween(sessionId,0,Number.MAX_SAFE_INTEGER,5000);
  assert.deepEqual(await imported.eventsBetween(sessionId,0,Number.MAX_SAFE_INTEGER,5000),originalEvents);
  assert.deepEqual((await imported.getSnapshotAt(sessionId,2,8*1024*1024,5000))?.snapshot,
   (await source.getSnapshotAt(sessionId,2,8*1024*1024,5000))?.snapshot);
  assert.equal(await imported.getContent(originalEvents[2]!.contentHash!),'changed\n');
  assert.ok(!(await fs.readdir(output)).includes('.parallax-history-import-incomplete'));
  await assert.rejects(previewHistoryArchiveImport(prepared.bytes,config,workspaceId,output,storePath),/already exists/);
 });
 it('exports only selected closed sessions and their referenced content',async()=>{
  const store=new HistoryStore(storePath,workspaceId);
  const original=await prepareHistoryArchive(config);
  const originalId=inspectHistoryArchive(original.bytes,config,workspaceId).archive.sessions[0]!.session.id;
  await store.acquireWriterLease();
  let secondId:string,secondHash:string;
  try{
   const session=await store.startSession();secondId=session.id;
   const content=secondHash=await store.storeContent('second session only\n');
   for(const [sequence,kind] of [[1,'session-start'],[2,'workspace-baseline'],[3,'session-end']] as const)
    await store.append({schemaVersion:1,id:randomUUID(),workspaceId,sessionId:session.id,sequence,timestamp:Date.now(),kind},100);
   await store.snapshot(session.id,2,{'src/second.ts':content},true);
   await store.checkpoint(session.id,'second baseline',2);await store.endSession(session);
  }finally{await store.releaseWriterLease();}
  const selected=await prepareHistoryArchive(config,()=>false,undefined,false,[secondId!]);
  const archive=inspectHistoryArchive(selected.bytes,config,workspaceId).archive;
  assert.deepEqual(archive.sessions.map(item=>item.session.id),[secondId!]);
  assert.deepEqual(Object.keys(archive.contents),[secondHash!]);
  assert.equal(archive.sessions[0]!.checkpoints[0]!.name,'second baseline');
  assert.equal((await store.getSession(originalId))?.id,originalId,'source history remains intact');
  for(const ids of [[],[originalId,originalId],['../bad'],['missing']])
   await assert.rejects(prepareHistoryArchive(config,()=>false,undefined,false,ids));
  const output=path.join(root,'selected-import'),preview=await previewHistoryArchiveImport(selected.bytes,config,workspaceId,output,storePath);
  await importHistoryArchive(selected.bytes,config,workspaceId,output,storePath,preview.confirmation);
  const imported=new HistoryStore(output,workspaceId,true);
  assert.equal(await imported.getSession(originalId),undefined);
  assert.equal((await imported.getSession(secondId!))?.id,secondId!);
 });
 it('rejects excluded paths, changed bytes, missing lineage and foreign workspace identities',async()=>{
  const prepared=await prepareHistoryArchive(config);
  const archive=inspectHistoryArchive(prepared.bytes,config,workspaceId).archive;
  archive.sessions[0]!.events[2]!.metadata={operation:'unknown'};
  assert.throws(()=>inspectHistoryArchive(Buffer.from(JSON.stringify(archive)),config,workspaceId),/metadata/);
  assert.throws(()=>inspectHistoryArchive(prepared.bytes,{patterns:['**/a.ts'],rootPrefixes:[]},workspaceId),/baseline/);
  assert.throws(()=>inspectHistoryArchive(prepared.bytes,config,'b'.repeat(64)),/Invalid history/);
  const data=JSON.parse(prepared.bytes.toString('utf8')) as {sessions:{events:{previousHash?:string}[]}[];contents:Record<string,string>};
  const changed=JSON.parse(prepared.bytes.toString('utf8')) as typeof data;
  changed.sessions[0]!.events[2]!.previousHash='c'.repeat(64);
  assert.throws(()=>inspectHistoryArchive(Buffer.from(JSON.stringify(changed)),config,workspaceId),/previous content/);
  const hash=Object.keys(data.contents)[0]!;data.contents[hash]=Buffer.from('tampered').toString('base64');
  assert.throws(()=>inspectHistoryArchive(Buffer.from(JSON.stringify(data)),config,workspaceId),/integrity/);
 });
 it('refuses active writers, protected destinations and incomplete retained history',async()=>{
  const store=new HistoryStore(storePath,workspaceId);await store.acquireWriterLease();
  try{await assert.rejects(prepareHistoryArchive(config),/Another Parallax window/);}finally{await store.releaseWriterLease();}
  const prepared=await prepareHistoryArchive(config);
  await assert.rejects(previewHistoryArchiveImport(prepared.bytes,config,workspaceId,path.join(storePath,'nested'),storePath),/Unsafe/);
  const sessionId=inspectHistoryArchive(prepared.bytes,config,workspaceId).archive.sessions[0]!.session.id;
  const events=path.join(storePath,'events-'+sessionId+'.jsonl');
  const rows=(await fs.readFile(events,'utf8')).trimEnd().split('\n');await fs.writeFile(events,rows.slice(1).join('\n')+'\n');
  await assert.rejects(prepareHistoryArchive(config),/Incomplete|invalid/i);
 });
 it('rejects interrupted stores at the shared read and write boundary',async()=>{
  const prepared=await prepareHistoryArchive(config),id=inspectHistoryArchive(prepared.bytes,config,workspaceId).archive.sessions[0]!.session.id;
  const hash=Object.keys(inspectHistoryArchive(prepared.bytes,config,workspaceId).archive.contents)[0]!;
  await fs.writeFile(path.join(storePath,'.parallax-history-import-incomplete'),'interrupted');
  const reader=new HistoryStore(storePath,workspaceId,true),writer=new HistoryStore(storePath,workspaceId);
  await assert.rejects(reader.getSession(id),/incomplete/);
  await assert.rejects(reader.getContent(hash),/incomplete/);
  await assert.rejects(reader.eventsBetween(id,0,10),/incomplete/);
  await assert.rejects(writer.acquireWriterLease(),/incomplete/);
  await assert.rejects(prepareHistoryArchive(config),/incomplete/);
 });
 it('rejects unlinked start-event content and private labels and previews included names',async()=>{
  const prepared=await prepareHistoryArchive(config);
  const parsed=JSON.parse(prepared.bytes.toString('utf8')) as {sessions:{events:{contentHash?:string;name?:string}[];
   checkpoints:{name:string}[]}[];contents:Record<string,string>};
  const first=parsed.sessions[0]!,hash=Object.keys(parsed.contents)[0]!;
  first.events[0]!.contentHash=hash;
  assert.throws(()=>inspectHistoryArchive(Buffer.from(JSON.stringify(parsed)),config,workspaceId),/event fields/);
  delete first.events[0]!.contentHash;
  first.checkpoints[0]!.name='private/payroll.sql';
  assert.throws(()=>inspectHistoryArchive(Buffer.from(JSON.stringify(parsed)),config,workspaceId),/checkpoint/);
  first.checkpoints[0]!.name='Review .env.production';
  assert.throws(()=>inspectHistoryArchive(Buffer.from(JSON.stringify(parsed)),{...config,patterns:['**/.env.*']},workspaceId),/checkpoint/);
  first.checkpoints[0]!.name='Review(.env.production)';
  assert.throws(()=>inspectHistoryArchive(Buffer.from(JSON.stringify(parsed)),{...config,patterns:['**/.env.*']},workspaceId),/checkpoint/);
  first.checkpoints[0]!.name='Review id_rsa.';
  assert.throws(()=>inspectHistoryArchive(Buffer.from(JSON.stringify(parsed)),{...config,patterns:['**/id_rsa']},workspaceId),/checkpoint/);
  first.checkpoints[0]!.name='Review(秘密)';
  assert.throws(()=>inspectHistoryArchive(Buffer.from(JSON.stringify(parsed)),{...config,patterns:['**/秘密']},workspaceId),/checkpoint/);
  first.checkpoints[0]!.name='id_rsa,notes';
  assert.throws(()=>inspectHistoryArchive(Buffer.from(JSON.stringify(parsed)),{...config,patterns:['**/id_rsa']},workspaceId),/checkpoint/);
  first.checkpoints[0]!.name='id_rsa';
  assert.throws(()=>inspectHistoryArchive(Buffer.from(JSON.stringify(parsed)),{...config,patterns:['**/id_rsa']},workspaceId),/checkpoint/);
  const summary=inspectHistoryArchive(prepared.bytes,config,workspaceId).summary;
  assert.deepEqual(summary.paths,['src/a.ts']);assert.deepEqual(summary.names,['baseline']);
 });
 it('runs preview, export, inspection and confirmed import through the CLI',async()=>{
  const cli=path.resolve(__dirname,'../src/historyArchive.js'),policy=path.join(root,'policy.json'),
   archive=path.join(root,'history.json'),output=path.join(root,'cli-import');
  await fs.writeFile(policy,JSON.stringify({excludePatterns:[],rootPrefixes:[]}));
  const run=promisify(execFile),base=['--store',storePath,'--workspace',workspaceId,'--policy',policy];
  const call=async(args:string[])=>JSON.parse((await run(process.execPath,[cli,...args],{timeout:10000})).stdout) as {digest:string;confirmation:string};
  const preview=await call(['export-preview',...base]);
  const sessionId=inspectHistoryArchive((await prepareHistoryArchive(config)).bytes,config,workspaceId).archive.sessions[0]!.session.id;
  const selected=await call(['selected-export-preview',...base,'--sessions',sessionId]);
  assert.equal(selected.digest,preview.digest);
  const selectedFile=path.join(root,'selected.json');
  await call(['selected-export',...base,'--sessions',sessionId,'--output',selectedFile,'--confirm',selected.digest]);
  assert.equal(inspectHistoryArchive(await fs.readFile(selectedFile),config,workspaceId).summary.digest,selected.digest);
  await call(['export',...base,'--output',archive,'--confirm',preview.digest]);
  const inspected=await call(['inspect',...base,'--archive',archive]);assert.equal(inspected.digest,preview.digest);
  const plan=await call(['import-preview',...base,'--archive',archive,'--output',output]);
  await call(['import',...base,'--archive',archive,'--output',output,'--confirm',plan.confirmation]);
  const imported=new HistoryStore(output,workspaceId,true);
  assert.equal((await imported.sessionsPage()).items.length,1);
 });
 it('leaves a refused incomplete marker if staging is cancelled after starting',async()=>{
  const prepared=await prepareHistoryArchive(config),output=path.join(root,'cancelled');
  const plan=await previewHistoryArchiveImport(prepared.bytes,config,workspaceId,output,storePath);
  let checks=0;
  await assert.rejects(importHistoryArchive(prepared.bytes,config,workspaceId,output,storePath,plan.confirmation,()=>++checks>=3),/context changed/);
  assert.ok(await fs.stat(path.join(output,'.parallax-history-import-incomplete')));
  await assert.rejects(new HistoryStore(output,workspaceId,true).sessionsPage(),/incomplete/);
 });
});
