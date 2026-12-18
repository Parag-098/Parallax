import { strict as assert } from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { HistoryStore } from '../src/core/store';
import { genericAgentDraft, GenericAgentReportStore, manageGenericAgentReport, verifyGenericAgentEvidence, verifyGenericAgentEvidenceBatch } from '../src/core/genericAgentReports';

describe('generic agent reports',function(){
 this.timeout(30000);
 let root:string;
 const workspace='a'.repeat(64),input={agent:'Example Agent',taskId:'task_123',kind:'started'};
 beforeEach(async()=>{root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-generic-agent-'));root=await fs.realpath(root);});
 afterEach(async()=>{await fs.rm(root,{recursive:true,force:true});});
 it('allows only bounded fields and hashes the correlation ID',()=>{
  const draft=genericAgentDraft(workspace,input);
  assert.equal(draft.agent,'Example Agent');assert.match(draft.taskKey,/^[a-f0-9]{64}$/);
  assert.notEqual(draft.taskKey,genericAgentDraft('b'.repeat(64),input).taskKey);
  for(const value of [{...input,prompt:'private'}, {...input,kind:'tool'}, {...input,taskId:'path/to/file'},
    {...input,agent:'a'.repeat(49)}, {...input,agent:' bad'},null])
   assert.throws(()=>genericAgentDraft(workspace,value));
 });
 it('previews without writes and requires confirmation bound to the request and policy',async()=>{
  const config={directory:root,workspaceId:workspace,patterns:[],rootPrefixes:[]};
  const preview=await manageGenericAgentReport(config,input);
  assert.deepEqual(await fs.readdir(root),[]);
  await assert.rejects(()=>manageGenericAgentReport(config,{...input,kind:'failed'},preview.confirmation));
  await assert.rejects(()=>manageGenericAgentReport({...config,patterns:['private/**']},input,preview.confirmation));
  const result=await manageGenericAgentReport(config,input,preview.confirmation);
  assert.ok(result.report);
  const entries=await new GenericAgentReportStore(root,workspace).entries();
  assert.equal(entries.length,1);assert.equal(entries[0]?.source,'generic-reporter');
  const dir=path.join(root,'generic-agent-reports-v1'),files=await fs.readdir(dir);
  const content=await fs.readFile(path.join(dir,files[0]!),'utf8');
  assert.ok(!content.includes(input.taskId));
  await assert.rejects(()=>new GenericAgentReportStore(root,'b'.repeat(64)).entries());
 });
 it('rechecks policy before publication and does not publish after revocation',async()=>{
  const config={directory:root,workspaceId:workspace,patterns:[],rootPrefixes:[]};
  const preview=await manageGenericAgentReport(config,input);
  await assert.rejects(()=>manageGenericAgentReport(config,input,preview.confirmation,async()=>{throw new Error('revoked');}));
  assert.deepEqual(await new GenericAgentReportStore(root,workspace).entries(),[]);
 });
 it('verifies explicit change reports against the exact visible recorded event',async()=>{
  const history=new HistoryStore(root,workspace),session=await history.startSession();
  const common={schemaVersion:1 as const,workspaceId:workspace,sessionId:session.id,timestamp:1};
  const hash=await history.storeContent('recorded');
  await history.append({...common,id:'start',sequence:1,kind:'session-start'},1000);
  await history.append({...common,id:'baseline',sequence:2,kind:'workspace-baseline'},1000);
  await history.snapshot(session.id,2,{'src/example.ts':hash},true);
  await history.append({...common,id:'edit',sequence:3,kind:'modify',path:'src/example.ts',contentHash:hash},1000);
  const config={directory:root,workspaceId:workspace,patterns:[],rootPrefixes:[]};
  const evidence={path:'src/example.ts',sessionId:session.id,eventId:'edit',sequence:3};
  const report={...input,kind:'change-reported',evidence};
  assert.equal(await verifyGenericAgentEvidence(config,evidence),true);
  assert.deepEqual(await verifyGenericAgentEvidenceBatch(config,[evidence,evidence,{...evidence,eventId:'other'}]),[true,true,false]);
  await assert.rejects(verifyGenericAgentEvidenceBatch(config,[evidence],()=>true),/cancelled/);
  assert.equal(await verifyGenericAgentEvidence({...config,patterns:['src/**']},evidence),false);
  assert.equal(await verifyGenericAgentEvidence(config,{...evidence,eventId:'other'}),false);
  assert.equal(await verifyGenericAgentEvidence(config,{...evidence,path:'../escape'}),false);
  await assert.rejects(()=>manageGenericAgentReport(config,{...report,evidence:{...evidence,path:'secret.ts'}}));
  const preview=await manageGenericAgentReport(config,report);
  await manageGenericAgentReport(config,report,preview.confirmation);
  const entries=await new GenericAgentReportStore(root,workspace).entries();
  assert.deepEqual(entries[0]?.evidence,evidence);
 });
 it('requires trusted single-root context for evidence from literal root-shaped directories',async()=>{
  const history=new HistoryStore(root,workspace),session=await history.startSession(),hash=await history.storeContent('recorded');
  const common={schemaVersion:1 as const,workspaceId:workspace,sessionId:session.id,timestamp:1};
  const origin='@012345abcdef/file.ts';
  await history.append({...common,id:'start',sequence:1,kind:'session-start'},1000);
  await history.append({...common,id:'baseline',sequence:2,kind:'workspace-baseline'},1000);
  await history.snapshot(session.id,2,{[origin]:hash},true);
  await history.append({...common,id:'rename',sequence:3,kind:'rename',oldPath:origin,path:'src/file.ts'},1000);
  const config={directory:root,workspaceId:workspace,patterns:[],rootPrefixes:[]};
  const evidence={path:'src/file.ts',sessionId:session.id,eventId:'rename',sequence:3};
  assert.equal(await verifyGenericAgentEvidence(config,evidence),false);
  assert.equal(await verifyGenericAgentEvidence({...config,singleRoot:true},evidence),true);
  assert.equal(await verifyGenericAgentEvidence({...config,singleRoot:true,patterns:['**/file.ts']},evidence),false);
 });
 it('runs the management CLI with an explicit preview and confirmation',async()=>{
  const request=path.join(root,'request.json'),policy=path.join(root,'policy.json');
  await fs.writeFile(request,JSON.stringify(input));await fs.writeFile(policy,JSON.stringify({excludePatterns:[],rootPrefixes:[]}));
  const run=promisify(execFile),args=[path.join(__dirname,'../src/manage.js'),'agent-report-preview','--store',root,
   '--workspace',workspace,'--policy',policy,'--request',request];
  const preview=JSON.parse((await run(process.execPath,args)).stdout) as {confirmation:string};
  args[1]='agent-report';
  await assert.rejects(()=>run(process.execPath,[...args,'--confirm','wrong']));
  await run(process.execPath,[...args,'--confirm',preview.confirmation]);
  assert.equal((await new GenericAgentReportStore(root,workspace).entries()).length,1);
 });
 it('rolls full slots under the writer lock without exceeding capacity',async()=>{
  const stores=Array.from({length:4},()=>new GenericAgentReportStore(root,workspace,2));
  const draft=genericAgentDraft(workspace,input);
  await Promise.all(Array.from({length:6},(_,i)=>stores[i%4]!.append(draft,async()=>true)));
  const rows=await stores[0]!.entries();
  assert.equal(rows.length,2);assert.notEqual(rows[0]!.observationId,rows[1]!.observationId);
  assert.equal((await fs.readdir(path.join(root,'generic-agent-reports-v1'))).length,2);
 });
 it('publishes concurrently without clobbering and rejects corrupt storage',async()=>{
  const store=new GenericAgentReportStore(root,workspace),draft=genericAgentDraft(workspace,input);
  await Promise.all(Array.from({length:12},()=>new GenericAgentReportStore(root,workspace).append(draft,async()=>true)));
  assert.equal((await store.entries()).length,12);
  await fs.writeFile(path.join(root,'generic-agent-reports-v1','bad.json'),'{}');
  await assert.rejects(()=>store.entries());
 });
 it('waits for a separate writer lock and releases the local queue after failure',async()=>{
  const directory=path.join(root,'generic-agent-reports-v1'),lock=path.join(directory,'.write-lock');
  await fs.mkdir(directory);await fs.mkdir(lock);
  const store=new GenericAgentReportStore(root,workspace),draft=genericAgentDraft(workspace,input);
  const pending=store.append(draft,async()=>true);
  const release=setTimeout(()=>void fs.rmdir(lock),100);
  try{await pending;}finally{clearTimeout(release);}
  let calls=0;
  await assert.rejects(store.append(draft,async()=>++calls<2),/authorization changed/);
  await store.append(draft,async()=>true);
  assert.equal((await store.entries()).length,2);
 });
});
