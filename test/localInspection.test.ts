import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { Readable, Writable } from 'stream';
import { hashContent } from '../src/core/content';
import { HistoryStore } from '../src/core/store';
import { loadInspectionConfig, LocalInspection } from '../src/core/localInspection';
import { LocalInspectionMcp, MCP_VERSION } from '../src/core/localInspectionProtocol';
import { serveInspectionMcp } from '../src/mcp';
import { DevelopmentMemoryStore } from '../src/core/developmentMemory';
import { RecoveryPreviewPlanner } from '../src/core/recoveryPreview';
import { CausalResultStore } from '../src/core/causalResults';
import { randomUUID } from 'crypto';
import { createVerificationState, VerificationStore, verificationStateRelation } from '../src/core/verification';

const exec=promisify(execFile);
describe('local read only inspection',()=>{
 it('lists only verified experiment metadata without creating or exposing workspace files',async()=>{
  const f=await fixture();
  try{
   const before=await listing(f.directory);
   assert.deepEqual((await f.inspection.execute('experiments')).data,{items:[],unavailable:0,truncated:false});
   assert.deepEqual(await listing(f.directory),before,'an absent experiment catalog is not created');
   const catalog=path.join(f.directory,'experiment-workspaces-v1');await fs.mkdir(catalog);
   const make=async(workspaceId:string,createdAt:number,name:string)=>{
    const id=randomUUID(),token=randomUUID(),container=path.join(catalog,id),root=path.join(container,'workspace');
    await fs.mkdir(root,{recursive:true});
    const marker={schemaVersion:1,kind:'experiment-workspace',id,token};
    await fs.writeFile(path.join(root,'.parallax-experiment-workspace.json'),JSON.stringify(marker));
    const record={...marker,workspaceId,runId:randomUUID(),phase:'after',fingerprint:createVerificationState({},true,0).fingerprint,
     createdAt,status:'ready',files:{},name};
    await fs.writeFile(path.join(container,'record.json'),JSON.stringify(record));
    await fs.writeFile(path.join(root,'private.ts'),'source must not be returned');
    return record;
   };
   const first=await make(f.workspaceId,100,'First'),second=await make(f.workspaceId,200,`ghp_${'A'.repeat(36)}`);
   await make(hashContent('other workspace'),300,'Foreign');await fs.mkdir(path.join(catalog,randomUUID()));
   const listingBefore=await listing(f.directory),response=await f.inspection.execute('experiments',{limit:1});
   assert.deepEqual(response.data,{items:[{id:second.id,runId:second.runId,phase:'after',fingerprint:second.fingerprint,createdAt:200,status:'ready'}],unavailable:2,truncated:true});
   const all=(await f.inspection.execute('experiments')).data as {items:{id:string;name?:string}[]};
   assert.equal(all.items[1]?.id,first.id);assert.equal(all.items[1]?.name,'First');
   assert.ok(!JSON.stringify(response).includes('source must not be returned'));assert.ok(!JSON.stringify(response).includes(f.root));
   await assert.rejects(f.inspection.execute('experiments',{limit:33}),/numeric/);
   await assert.rejects(f.inspection.execute('experiments',{},()=>true),/cancelled/);
   const flags=['--store',f.directory,'--workspace',f.workspaceId,'--policy',f.policyFile];
   const cli=JSON.parse((await exec(process.execPath,[path.join(__dirname,'../src/cli.js'),...flags,'experiments','{"limit":1}'])).stdout);
   assert.deepEqual(cli,response);
   const server=new LocalInspectionMcp(f.inspection);
   await server.handle({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:MCP_VERSION,capabilities:{},clientInfo:{name:'test',version:'1'}}});
   await server.handle({jsonrpc:'2.0',method:'notifications/initialized'});
   const call=await server.handle({jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'experiments',arguments:{limit:1}}});
   const result=call?.result as {isError:boolean;content:{text:string}[]};
   assert.equal(result.isError,false);assert.deepEqual(JSON.parse(result.content[0]!.text),response);
   assert.deepEqual(await listing(f.directory),listingBefore);
  }finally{await f.close();}
 });
 it('reads only an explicit visible historical file within the content limit through CLI and MCP',async()=>{
  const f=await fixture();
  try{
   const store=new HistoryStore(f.directory,f.workspaceId),text='x'.repeat(64*1024),large='y'.repeat(64*1024+1);
   const add=async(sequence:number,file:string,content:string)=>{
    const contentHash=await store.storeContent(content);
    await store.append({schemaVersion:1,id:`content-${sequence}`,workspaceId:f.workspaceId,sessionId:f.session.id,
     sequence,timestamp:sequence,kind:'create',path:file,contentHash},1000);
    return contentHash;
   };
   const hash=await add(4,'src/boundary.ts',text);await add(5,'src/large.ts',large);
   await add(6,'src/credential.ts',`ghp_${'A'.repeat(36)}`);
   const input={sessionId:f.session.id,sequence:4,path:'src/boundary.ts'},before=await listing(f.directory);
   const response=await f.inspection.execute('historical-content',input);
   assert.deepEqual(response.data,{...input,contentHash:hash,text});
   await assert.rejects(f.inspection.execute('historical-content',{...input,sequence:5,path:'src/large.ts'}));
   await assert.rejects(f.inspection.execute('historical-content',{...input,sequence:6,path:'src/credential.ts'}),/excluded/);
   await assert.rejects(f.inspection.execute('historical-content',{...input,sequence:2,path:'private/hidden.ts'}),/excluded/);
   await assert.rejects(f.inspection.execute('historical-content',{...input,extra:true}),/Unknown/);
   await assert.rejects(f.inspection.execute('historical-content',input,()=>true),/cancelled/);
   const flags=['--store',f.directory,'--workspace',f.workspaceId,'--policy',f.policyFile];
   const cli=JSON.parse((await exec(process.execPath,[path.join(__dirname,'../src/cli.js'),...flags,'historical-content',JSON.stringify(input)])).stdout);
   assert.deepEqual(cli,response);
   const server=new LocalInspectionMcp(f.inspection);
   await server.handle({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:MCP_VERSION,capabilities:{},clientInfo:{name:'test',version:'1'}}});
   await server.handle({jsonrpc:'2.0',method:'notifications/initialized'});
   const call=await server.handle({jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'historical-content',arguments:input}});
   const result=call?.result as {isError:boolean;content:{text:string}[]};
   assert.equal(result.isError,false);assert.deepEqual(JSON.parse(result.content[0]!.text),response);
   assert.deepEqual(await listing(f.directory),before);
  }finally{await f.close();}
 });
 it('does not follow an ambiguous root-shaped origin into a visible name',async()=>{
  const f=await fixture();
  try{
   const store=new HistoryStore(f.directory,f.workspaceId),hash=await store.storeContent('ambiguous origin');
   const common={schemaVersion:1 as const,workspaceId:f.workspaceId,sessionId:f.session.id,timestamp:4};
   await store.append({...common,id:'ambiguous',sequence:4,kind:'create',path:'@0123456789ab/private.ts',contentHash:hash},1000);
   await store.append({...common,id:'renamed',sequence:5,kind:'rename',oldPath:'@0123456789ab/private.ts',path:'public.ts'},1000);
   await assert.rejects(f.inspection.execute('historical-content',{sessionId:f.session.id,sequence:5,path:'public.ts'}),/unavailable/);
   await assert.rejects(f.inspection.execute('historical-content',{sessionId:f.session.id,sequence:4,path:'@0123456789ab/private.ts'}),/excluded/);
  }finally{await f.close();}
 });
 it('lists historical passing states per profile through CLI and MCP without comparing live files',async()=>{
  const f=await fixture();
  try{
   const store=new VerificationStore(path.join(f.directory,'verification'),f.workspaceId);
   const state=createVerificationState({'src/a.ts':hashContent('a')},true,0);
   const record=async(profileId:string,startedAt:number,passed:boolean,complete=true)=>{
    const runId=randomUUID(),before=complete?state:createVerificationState({},false,1);
    await store.append({schemaVersion:1,kind:'started',runId,workspaceId:f.workspaceId,profileId,startedAt,before});
    await store.append({schemaVersion:1,kind:'completed',runId,workspaceId:f.workspaceId,profileId,endedAt:startedAt+10,
     durationMs:10,result:passed?'passed':'failed',exitCode:passed?0:1,after:before,stateRelation:verificationStateRelation(before,before)});
    return runId;
   };
   await record('unit',100,true);const newest=await record('unit',200,true);
   await record('unit',300,false);await record('incomplete',400,true,false);
   const other=await record('integration',150,true);await record(`ghp_${'A'.repeat(36)}`,500,true);
   const before=await listing(f.directory);
   const response=await f.inspection.execute('working-states',{limit:1});
   assert.deepEqual(response.data,{items:[{profileId:'unit',runId:newest,verifiedAt:210,fingerprint:state.fingerprint}],truncated:true,currentStateCompared:false});
   const filtered=await f.inspection.execute('working-states',{profileId:'integration'});
   assert.deepEqual(filtered.data,{items:[{profileId:'integration',runId:other,verifiedAt:160,fingerprint:state.fingerprint}],truncated:false,currentStateCompared:false});
   await assert.rejects(f.inspection.execute('working-states',{profileId:'../bad'}),/Invalid/);
   await assert.rejects(f.inspection.execute('working-states',{limit:0}),/numeric/);
   await assert.rejects(f.inspection.execute('working-states',{},()=>true),/cancelled/);
   const flags=['--store',f.directory,'--workspace',f.workspaceId,'--policy',f.policyFile];
   const cli=JSON.parse((await exec(process.execPath,[path.join(__dirname,'../src/cli.js'),...flags,'working-states','{"limit":1}'])).stdout);
   assert.deepEqual(cli,response);
   const server=new LocalInspectionMcp(f.inspection);
   await server.handle({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:MCP_VERSION,capabilities:{},clientInfo:{name:'test',version:'1'}}});
   await server.handle({jsonrpc:'2.0',method:'notifications/initialized'});
   const call=await server.handle({jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'working-states',arguments:{limit:1}}});
   const result=call?.result as {isError:boolean;content:{text:string}[]};
   assert.equal(result.isError,false);assert.deepEqual(JSON.parse(result.content[0]!.text),response);
   assert.deepEqual(await listing(f.directory),before);
  }finally{await f.close();}
 });
 it('exposes checkpoint, storage and diagnostic metadata without writing the store',async()=>{
  const f=await fixture();
  try{
   const store=new HistoryStore(f.directory,f.workspaceId);
   const first=await store.checkpoint(f.session.id,'First',1);
   await store.checkpoint(f.session.id,'Second',3);
   const before=await listing(f.directory);
   const page=(await f.inspection.execute('checkpoints',{limit:1})).data as {items:{id:string}[];next:{timestamp:number;id:string}};
   assert.equal(page.items.length,1);assert.ok(page.next);
   const next=(await f.inspection.execute('checkpoints',{limit:1,before:page.next})).data as {items:{id:string}[]};
   assert.notEqual(next.items[0]?.id,page.items[0]?.id);
   assert.ok([page.items[0]?.id,next.items[0]?.id].includes(first.id));
   assert.ok(((await f.inspection.execute('storage')).data as {bytes:number}).bytes>0);
   assert.equal(((await f.inspection.execute('diagnostics')).data as {hasRecordedSession:boolean}).hasRecordedSession,true);
   assert.deepEqual(await listing(f.directory),before);
  }finally{await f.close();}
 });
 it('compares authorized historical endpoints through the read-only facade',async()=>{
  const f=await fixture();
  try{
   const store=new HistoryStore(f.directory,f.workspaceId),session=await store.startSession();
   const common={schemaVersion:1 as const,workspaceId:f.workspaceId,sessionId:session.id,timestamp:1};
   const old=await store.storeContent('old'),next=await store.storeContent('new');
   await store.append({...common,id:'s',sequence:1,kind:'session-start'},1000);
   await store.append({...common,id:'b',sequence:2,kind:'workspace-baseline'},1000);
   await store.snapshot(session.id,2,{'src/a.ts':old,'private/a.ts':old},true);
   await store.append({...common,id:'m',sequence:3,kind:'modify',path:'src/a.ts',contentHash:next},1000);
   const before=await listing(f.directory);
   const result=(await f.inspection.execute('compare-states',{before:{sessionId:session.id,sequence:2},after:{sessionId:session.id,sequence:3}})).data as {changes:unknown[]};
   assert.deepEqual(result.changes,[{path:'src/a.ts',kind:'modified'}]);
   assert.deepEqual(await listing(f.directory),before);
  }finally{await f.close();}
 });
 async function fixture(){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-inspection-')),directory=path.join(root,'history'),policyFile=path.join(root,'policy.json'),workspaceId=hashContent('inspection workspace');
  await fs.mkdir(directory);await fs.writeFile(policyFile,JSON.stringify({excludePatterns:['private/**'],rootPrefixes:[]}));
  const store=new HistoryStore(directory,workspaceId),session=await store.startSession(),hash=await store.storeContent('private source text');
  for(const [sequence,file] of [[1,'src/a.ts'],[2,'private/hidden.ts'],[3,'src/b.ts']] as const)
   await store.append({schemaVersion:1,id:`event-${sequence}`,workspaceId,sessionId:session.id,sequence,timestamp:sequence,kind:'create',path:file,contentHash:hash},1000);
  const config=await loadInspectionConfig(directory,workspaceId,policyFile),inspection=new LocalInspection(config);
  return {root,directory,policyFile,workspaceId,session,hash,inspection,close:async()=>{inspection.dispose();await fs.rm(root,{recursive:true,force:true});}};
 }
 async function listing(dir:string):Promise<string[]>{return (await fs.readdir(dir,{recursive:true})).map(String).sort();}
 it('pages metadata, searches visible paths and verifies previews without writing history',async()=>{
  const f=await fixture();
  try{
   const before=await listing(f.directory);
   const sessions=await f.inspection.execute('sessions',{limit:1});
   assert.strictEqual((sessions.data as {items:unknown[]}).items.length,1);
   const page=await f.inspection.execute('events',{sessionId:f.session.id,limit:2});
   assert.deepStrictEqual(page.data,{items:[{id:'event-3',sequence:3,timestamp:3,kind:'create',path:'src/b.ts'}],next:2});
   const next=await f.inspection.execute('events',{sessionId:f.session.id,before:2,limit:2});
   assert.strictEqual((next.data as {items:unknown[]}).items.length,1);
   const search=await f.inspection.execute('search',{sessionId:f.session.id,query:'private'});
   assert.deepStrictEqual(search.data,{items:[]});
   const preview=await f.inspection.execute('preview',{sessionId:f.session.id,sequence:1,path:'src/a.ts'});
   assert.deepStrictEqual(preview.data,{sessionId:f.session.id,sequence:1,path:'src/a.ts',contentHash:f.hash,byteLength:19});
   await assert.rejects(f.inspection.execute('preview',{sessionId:f.session.id,sequence:2,path:'private/hidden.ts'}),/excluded/);
   await assert.rejects(f.inspection.execute('events',{sessionId:'../escape'}),/Invalid session/);
   await assert.rejects(f.inspection.execute('sessions',{limit:101}),/numeric/);
   await assert.rejects(f.inspection.execute('sessions',{extra:true}),/Unknown/);
   assert.deepStrictEqual((await f.inspection.execute('verification')).data,{items:[]});
   const summary=(await f.inspection.execute('session-summary',{sessionId:f.session.id})).data as {eventCounts:{created:number};checkpoints:unknown[]};
   assert.equal(summary.eventCounts.created,2);
   await assert.rejects(f.inspection.execute('session-summary',{sessionId:'../escape'}),/Invalid session/);
   assert.deepStrictEqual(await listing(f.directory),before);
  }finally{await f.close();}
 });

 it('runs the compiled CLI against the same store and rejects invalid configuration',async()=>{
  const f=await fixture();
  try{
   const flags=['--store',f.directory,'--workspace',f.workspaceId,'--policy',f.policyFile];
   const result=await exec(process.execPath,[path.join(__dirname,'../src/cli.js'),...flags,'events',JSON.stringify({sessionId:f.session.id,limit:1})]);
   const parsed=JSON.parse(result.stdout) as {schemaVersion:number;operation:string;data:{items:{path:string}[]}};
   assert.strictEqual(parsed.schemaVersion,1);assert.strictEqual(parsed.operation,'events');assert.strictEqual(parsed.data.items[0]!.path,'src/b.ts');
   await assert.rejects(exec(process.execPath,[path.join(__dirname,'../src/cli.js'),...flags,'preview','{}']));
   await assert.rejects(loadInspectionConfig('relative',f.workspaceId,f.policyFile));
  }finally{await f.close();}
 });

 it('pages legacy sessions with tied timestamps without creating catalog files',async()=>{
  const f=await fixture();
  try{
   for(const id of ['legacy-a','legacy-b','legacy-c'])
    await fs.writeFile(path.join(f.directory,`session-${id}.json`),JSON.stringify({id,workspaceId:f.workspaceId,startedAt:10}));
   const before=await listing(f.directory);
   const first=(await f.inspection.execute('sessions',{limit:2})).data as {items:{id:string}[];next:{timestamp:number;id:string}};
   const second=(await f.inspection.execute('sessions',{limit:2,before:first.next})).data as {items:{id:string}[]};
   assert.deepStrictEqual([...first.items,...second.items].filter(s=>s.id.startsWith('legacy')).map(s=>s.id),['legacy-a','legacy-b','legacy-c']);
   assert.deepStrictEqual(await listing(f.directory),before);
  }finally{await f.close();}
 });

 it('refuses a preview of likely credential content even if it was recorded earlier',async()=>{
  const f=await fixture();
  try{
   const store=new HistoryStore(f.directory,f.workspaceId),hash=await store.storeContent(`ghp_${'A'.repeat(36)}`);
   await store.append({schemaVersion:1,id:'secret-event',workspaceId:f.workspaceId,sessionId:f.session.id,sequence:4,timestamp:4,kind:'create',path:'src/secret.ts',contentHash:hash},1000);
   await assert.rejects(f.inspection.execute('preview',{sessionId:f.session.id,sequence:4,path:'src/secret.ts'}),/excluded/);
  }finally{await f.close();}
 });

 it('previews historical recovery with hashes and counts only across CLI and MCP',async()=>{
  const f=await fixture();
  try{
   const store=new HistoryStore(f.directory,f.workspaceId),text='replacement line\n',hash=await store.storeContent(text);
   await store.append({schemaVersion:1,id:'change',workspaceId:f.workspaceId,sessionId:f.session.id,
    sequence:4,timestamp:4,kind:'modify',path:'src/a.ts',contentHash:hash},1000);
   const input={sessionId:f.session.id,path:'src/a.ts',currentSequence:4,targetSequence:1};
   const before=await listing(f.directory);
   const response=await f.inspection.execute('recovery-preview',input);
   assert.deepStrictEqual(response.data,{...input,status:'changes',
    current:{contentHash:hash,byteLength:Buffer.byteLength(text)},
    target:{contentHash:f.hash,byteLength:19},hunkCount:1,addedLines:1,removedLines:1});
   assert.ok(!JSON.stringify(response).includes(text.trim()));
   assert.ok(!JSON.stringify(response).includes('private source text'));
   const unchanged=await f.inspection.execute('recovery-preview',{...input,currentSequence:3});
   assert.equal((unchanged.data as {status:string}).status,'unchanged');
   const flags=['--store',f.directory,'--workspace',f.workspaceId,'--policy',f.policyFile];
   const cli=JSON.parse((await exec(process.execPath,[path.join(__dirname,'../src/cli.js'),...flags,'recovery-preview',JSON.stringify(input)])).stdout);
   assert.deepStrictEqual(cli,response);
   const server=new LocalInspectionMcp(f.inspection);
   await server.handle({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:MCP_VERSION,capabilities:{},clientInfo:{name:'test',version:'1'}}});
   await server.handle({jsonrpc:'2.0',method:'notifications/initialized'});
   const call=await server.handle({jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'recovery-preview',arguments:input}});
   const result=call?.result as {isError:boolean;content:{text:string}[]};
   assert.equal(result.isError,false);assert.deepStrictEqual(JSON.parse(result.content[0]!.text),response);
   assert.deepStrictEqual(await listing(f.directory),before);
  }finally{await f.close();}
 });

 it('rejects excluded, unproven, invalid and cancelled recovery previews',async()=>{
  const f=await fixture();
  try{
   const store=new HistoryStore(f.directory,f.workspaceId);
   await store.append({schemaVersion:1,id:'rename',workspaceId:f.workspaceId,sessionId:f.session.id,
    sequence:4,timestamp:4,kind:'rename',oldPath:'private/hidden.ts',path:'src/copied.ts'},1000);
   await store.append({schemaVersion:1,id:'modify-copy',workspaceId:f.workspaceId,sessionId:f.session.id,
    sequence:5,timestamp:5,kind:'modify',path:'src/copied.ts',contentHash:f.hash},1000);
   const base={sessionId:f.session.id,path:'src/a.ts',currentSequence:4,targetSequence:1};
   for(const input of [{...base,path:'private/hidden.ts'},{...base,path:'../outside'},
    {...base,path:'src/copied.ts'},{...base,path:'src/copied.ts',currentSequence:5,targetSequence:4},
    {...base,currentSequence:1},{...base,targetSequence:5},
    {...base,currentSequence:99},{...base,extra:true},{...base,sessionId:'../escape'}])
    await assert.rejects(f.inspection.execute('recovery-preview',input));
   await assert.rejects(f.inspection.execute('recovery-preview',base,()=>true),/cancelled/);
   const planner=new RecoveryPreviewPlanner();let cancelled=false;
   const active=planner.summarize('a\n'.repeat(50000),'b\n'.repeat(50000),()=>cancelled);
   cancelled=true;await assert.rejects(active,/cancelled/);planner.dispose();
  }finally{await f.close();}
 });

 it('rejects foreign events and bounds corrupt indexes',async()=>{
  const f=await fixture();
  try{
   const eventsFile=path.join(f.directory,`events-${f.session.id}.jsonl`);
   const original=await fs.readFile(eventsFile,'utf8'),rows=original.trimEnd().split('\n').map(line=>JSON.parse(line) as {workspaceId:string;sequence:number});
   rows[1]!.workspaceId='b'.repeat(64);await fs.writeFile(eventsFile,rows.map(row=>JSON.stringify(row)).join('\n')+'\n');
   await assert.rejects(f.inspection.execute('preview',{sessionId:f.session.id,sequence:2,path:'private/hidden.ts'}));
   await assert.rejects(f.inspection.execute('preview',{sessionId:f.session.id,sequence:2,path:'src/a.ts'}));
   await assert.rejects(f.inspection.execute('events',{sessionId:f.session.id}));
   await fs.writeFile(eventsFile,original);
   await fs.writeFile(path.join(f.directory,`events-${f.session.id}.idx`),Buffer.alloc(8*1024*1024+1,0x61));
   const preview=await f.inspection.execute('preview',{sessionId:f.session.id,sequence:1,path:'src/a.ts'});
   assert.strictEqual((preview.data as {contentHash:string}).contentHash,f.hash);
   assert.strictEqual((await fs.stat(path.join(f.directory,`events-${f.session.id}.idx`))).size,8*1024*1024+1);
  }finally{await f.close();}
 });

 it('does not return a snapshot as the state of a missing later sequence',async()=>{
  const f=await fixture();
  try{
   const store=new HistoryStore(f.directory,f.workspaceId);
   await store.snapshot(f.session.id,1,{'src/a.ts':f.hash},true);
   const file=path.join(f.directory,`events-${f.session.id}.jsonl`),raw=await fs.readFile(file,'utf8');
   const rows=raw.trimEnd().split('\n').filter(line=>(JSON.parse(line) as {sequence:number}).sequence!==2);
   await fs.writeFile(file,rows.join('\n')+'\n');
   await assert.rejects(f.inspection.execute('preview',{sessionId:f.session.id,sequence:2,path:'src/a.ts'}));
  }finally{await f.close();}
 });

 it('returns only notes with currently visible evidence through local inspection',async()=>{
  const f=await fixture();
  try{
   const store=new HistoryStore(f.directory,f.workspaceId),session=await store.startSession();
   const common={schemaVersion:1 as const,workspaceId:f.workspaceId,sessionId:session.id,timestamp:1};
   await store.append({...common,id:'start',sequence:1,kind:'session-start'},1000);
   await store.append({...common,id:'baseline',sequence:2,kind:'workspace-baseline'},1000);
   await store.snapshot(session.id,2,{'src/a.ts':f.hash,'private/hidden.ts':f.hash},true);
   await store.append({...common,id:'visible',sequence:3,kind:'modify',path:'src/a.ts',contentHash:f.hash},1000);
   await store.append({...common,id:'rename',sequence:4,kind:'rename',oldPath:'private/hidden.ts',path:'src/leak.ts'},1000);
   await store.append({...common,id:'hidden',sequence:5,kind:'modify',path:'src/leak.ts',contentHash:f.hash},1000);
   const memory=new DevelopmentMemoryStore(f.directory,f.workspaceId);
   await memory.add('Visible note',{kind:'event',sessionId:session.id,sequence:3,eventId:'visible'},async()=>true);
   await memory.add('Excluded note',{kind:'event',sessionId:session.id,sequence:5,eventId:'hidden'},async()=>true);
   await memory.add('Missing note',{kind:'event',sessionId:session.id,sequence:6,eventId:'missing'},async()=>true);
   const response=await f.inspection.execute('memory',{limit:100});
   const filtered=await f.inspection.execute('memory',{query:'VISIBLE',category:'note',limit:100});
   assert.deepEqual((filtered.data as {items:{text:string}[]}).items.map(item=>item.text),['Visible note']);
   const hidden=await f.inspection.execute('memory',{query:'Excluded note',limit:100});
   const absent=await f.inspection.execute('memory',{query:'No such note',limit:100});
   assert.deepEqual(hidden.data,absent.data);
   await assert.rejects(f.inspection.execute('memory',{category:'unknown'}),/Invalid memory search/);
   const data=response.data as {items:{text:string}[];unavailable:number};
   assert.deepStrictEqual(data.items.map(note=>note.text),['Visible note']);
   assert.equal(data.unavailable,2);
   const cli=path.join(__dirname,'../src/cli.js');
   const result=JSON.parse((await exec(process.execPath,[cli,'--store',f.directory,'--workspace',f.workspaceId,
     '--policy',f.policyFile,'memory','{"limit":100}'])).stdout) as {data:{items:{text:string}[]}};
   assert.deepStrictEqual(result.data.items.map(note=>note.text),['Visible note']);
  }finally{await f.close();}
 });
 it('exposes bounded read-only causal summaries through inspection and CLI',async()=>{
  const f=await fixture();
  try{
   const reports=new CausalResultStore(f.directory,f.workspaceId);
   await reports.add({schemaVersion:1,fingerprint:'a'.repeat(64),sessionId:f.session.id,passingRunId:randomUUID(),
    failingRunId:randomUUID(),profileId:'tests',profileMatch:'same',passingSequence:1,failingSequence:2,
    excludedChanges:0,changes:[]},
    {status:'inconclusive',reason:'budget',units:[],observations:[],cleanup:'complete'});
   const before=await listing(f.directory);
   const response=await f.inspection.execute('investigations',{limit:1});
   const data=response.data as {items:{status:string;executions:number}[]};
   assert.equal(data.items[0]!.status,'inconclusive');assert.equal(data.items[0]!.executions,0);
   const cli=JSON.parse((await exec(process.execPath,[path.join(__dirname,'../src/cli.js'),
    '--store',f.directory,'--workspace',f.workspaceId,'--policy',f.policyFile,'investigations'])).stdout) as {data:unknown};
   assert.deepStrictEqual(cli.data,response.data);
   assert.deepStrictEqual(await listing(f.directory),before);
  }finally{await f.close();}
 });
 it('negotiates MCP and rejects unknown or mutating tools',async()=>{
  const f=await fixture();
  try{
   const server=new LocalInspectionMcp(f.inspection);
   const request=(id:number,method:string,params?:unknown)=>server.handle({jsonrpc:'2.0',id,method,params});
   assert.strictEqual((await request(1,'tools/list'))?.error?.code,-32002);
   const init=await request(2,'initialize',{protocolVersion:MCP_VERSION,capabilities:{},clientInfo:{name:'test',version:'1'}});
   assert.strictEqual((init?.result as {protocolVersion:string}).protocolVersion,MCP_VERSION);
   assert.strictEqual(await server.handle({jsonrpc:'2.0',method:'notifications/initialized'}),undefined);
   const list=await request(3,'tools/list'),tools=(list?.result as {tools:{name:string;annotations:{readOnlyHint:boolean}}[]}).tools;
   assert.strictEqual(tools.length,18);assert.ok(tools.some(tool=>tool.name==='working-states'));assert.ok(tools.some(tool=>tool.name==='historical-content'));assert.ok(tools.some(tool=>tool.name==='experiments'));assert.ok(tools.every(tool=>tool.annotations.readOnlyHint));
   assert.strictEqual((await request(4,'tools/call',{name:'restore',arguments:{}}))?.error?.code,-32602);
   const call=await request(5,'tools/call',{name:'events',arguments:{sessionId:f.session.id,limit:1}});
   const text=(call?.result as {content:{text:string}[]}).content[0]!.text;
   assert.strictEqual((JSON.parse(text) as {operation:string}).operation,'events');assert.ok(!text.includes('private source text'));
   const invalid=await request(6,'tools/call',{name:'preview',arguments:{sessionId:f.session.id,sequence:2,path:'private/hidden.ts'}});
   assert.strictEqual((invalid?.result as {isError:boolean}).isError,true);
  }finally{await f.close();}
 });

 it('bounds stdio frames and reports malformed JSON without writing non protocol output',async()=>{
  const f=await fixture();
  try{
   let output='';
   const sink=new Writable({write(chunk,_encoding,callback){output+=chunk.toString();callback();}});
   await serveInspectionMcp(Readable.from([Buffer.from('{bad\n'),Buffer.from('{"jsonrpc":"2.0","id":1,"method":"ping"}\n')]),sink,new LocalInspectionMcp(f.inspection));
   const lines=output.trim().split('\n').map(line=>JSON.parse(line) as {error?:{code:number};id:number});
   assert.strictEqual(lines[0]!.error?.code,-32700);assert.strictEqual(lines[1]!.id,1);
   await assert.rejects(serveInspectionMcp(Readable.from([Buffer.alloc(65537,0x61)]),sink,new LocalInspectionMcp(f.inspection)),/exceeds/);
  }finally{await f.close();}
 });

 it('accepts cancellation while a tool call is running',async()=>{
  let observed=false;
  const slow={execute:async(_operation:unknown,_args:unknown,cancelled:()=>boolean)=>{
   const deadline=Date.now()+2000;while(!cancelled()&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,5));
   if(cancelled()){observed=true;throw new Error('cancelled');}throw new Error('cancellation was not received');
  }} as unknown as LocalInspection;
  let output='';const sink=new Writable({write(chunk,_encoding,callback){output+=chunk.toString();callback();}});
  const frames=[
   {jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:MCP_VERSION,capabilities:{},clientInfo:{name:'test',version:'1'}}},
   {jsonrpc:'2.0',method:'notifications/initialized'},
   {jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'sessions',arguments:{}}},
   {jsonrpc:'2.0',method:'notifications/cancelled',params:{requestId:2}},
  ];
  await serveInspectionMcp(Readable.from([frames.map(frame=>JSON.stringify(frame)).join('\n')+'\n']),sink,new LocalInspectionMcp(slow));
  const replies=output.trim().split('\n').map(line=>JSON.parse(line) as {id:number;error?:{code:number}});
  assert.strictEqual(observed,true);assert.strictEqual(replies.find(reply=>reply.id===2),undefined);
 });

 it('rejects symbolic links in the history directory when supported',async()=>{
  const f=await fixture();
  try{
   try{await fs.symlink(f.policyFile,path.join(f.directory,'linked-policy'));}catch(error){
    if(['EPERM','EACCES','ENOSYS'].includes((error as NodeJS.ErrnoException).code??''))return;
    throw error;
   }
   await assert.rejects(f.inspection.execute('sessions'),/symbolic link/);
  }finally{await f.close();}
 });
});
