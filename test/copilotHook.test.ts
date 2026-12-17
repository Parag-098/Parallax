import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { Readable, Writable } from 'stream';
import { execFile } from 'child_process';
import { promisify } from 'util';
import * as http from 'http';
import { runCopilotHook } from '../src/copilotHook';
import { CopilotSessionBoundaryStore, parseCopilotSessionBoundary } from '../src/core/copilotSessionBoundaries';
import { copilotHookSetupSnippet } from '../src/core/copilotHookSetup';
import { hashContent } from '../src/core/content';

describe('Copilot CLI session boundary hooks',()=>{
 const workspaceId='a'.repeat(64);
 let root:string,workspace:string,storage:string,config:string;
 beforeEach(async()=>{
  root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'parallax-copilot-')));
  workspace=path.join(root,'workspace');storage=path.join(root,'storage');config=path.join(storage,'black-box','copilot-hook-config-v1.json');
  await fs.mkdir(workspace);await fs.mkdir(path.dirname(config),{recursive:true});
  await fs.writeFile(config,JSON.stringify({schemaVersion:1,adapter:'copilot-cli',workspaceId,rootPathHash:hashContent(workspace)}));
  await fs.writeFile(path.join(path.dirname(config),'agent-hook-control-v1.json'),JSON.stringify({schemaVersion:1,workspaceId,enabled:true,updatedAt:Date.now()}));
 });
 afterEach(async()=>{await fs.rm(root,{recursive:true,force:true,maxRetries:20,retryDelay:100});});
 async function invoke(kind:'started'|'ended',input:unknown){
  let output='';const sink=new Writable({write(chunk,_encoding,done){output+=String(chunk);done();}});
  await runCopilotHook(['--config',config,'--kind',kind],Readable.from([JSON.stringify(input)]),sink);
  assert.equal(output,'{}\n');
 }
 it('records only allowlisted root-session boundaries after consent',async()=>{
  const raw={sessionId:'private-session',timestamp:Date.now(),cwd:workspace,source:'startup',initialPrompt:'private prompt'};
  await invoke('started',raw);await invoke('ended',{...raw,reason:'complete'});
  await invoke('started',{...raw,cwd:root});await invoke('started',{...raw,agentId:'subagent'});
  await fs.unlink(path.join(path.dirname(config),'agent-hook-control-v1.json'));await invoke('started',raw);
  const rows=await new CopilotSessionBoundaryStore(storage,workspaceId).entries();
  assert.equal(rows.length,2);assert.equal(rows[0]!.sessionKey,rows[1]!.sessionKey);
  assert.deepEqual(new Set(rows.map(r=>r.kind)),new Set(['session-started','session-ended']));
  for(const secret of ['private-session','private prompt',workspace])assert.ok(!JSON.stringify(rows).includes(secret));
  assert.notEqual(parseCopilotSessionBoundary(raw,'b'.repeat(64),'started').sessionKey,rows[0]!.sessionKey);
 });
 it('generates separate command hooks with explicit event kinds',()=>{
  const snippet=JSON.parse(copilotHookSetupSnippet(root,config));
  assert.equal(snippet.version,1);assert.deepEqual(Object.keys(snippet.hooks),['sessionStart','sessionEnd']);
  assert.ok(snippet.hooks.sessionStart[0].bash.endsWith("'started'"));
  assert.ok(snippet.hooks.sessionEnd[0].powershell.endsWith("'ended'"));
  assert.throws(()=>copilotHookSetupSnippet(root,config+'\n'));
 });
 it('rejects invalid inputs and keeps revoked staged writes private',async()=>{
  const raw={sessionId:'session',timestamp:Date.now(),source:'new'};
  assert.throws(()=>parseCopilotSessionBoundary({...raw,source:'unknown'},workspaceId,'started'));
  assert.throws(()=>parseCopilotSessionBoundary({...raw,reason:'unknown'},workspaceId,'ended'));
  const store=new CopilotSessionBoundaryStore(storage,workspaceId,1),row=parseCopilotSessionBoundary(raw,workspaceId,'started');
  let checks=0;await store.append(row,async()=>++checks<3);
  assert.deepEqual(await store.entries(),[]);
 });
 it('coordinates every publication with the maintenance writer lock',async()=>{
  const store=new CopilotSessionBoundaryStore(storage,workspaceId,2);
  const row=parseCopilotSessionBoundary({sessionId:'session',timestamp:100,source:'new'},workspaceId,'started');
  const dir=path.join(storage,'copilot-session-boundaries-v1'),lock=path.join(dir,'.write-lock');
  await fs.mkdir(lock,{recursive:true});
  await assert.rejects(store.append(row,async()=>true),/busy or abandoned/);
  assert.deepEqual(await store.entries(),[]);
  await fs.rmdir(lock);await store.append(row,async()=>true);
  assert.deepEqual(await store.entries(),[row]);
 });
 const cli=process.env.PARALLAX_COPILOT_TEST_CLI;
 (cli?it:it.skip)('receives real local CLI boundaries in offline mode',async function(){
  this.timeout(60000);
  await promisify(execFile)('git',['init','--quiet'],{cwd:workspace});
  const helper=path.resolve(__dirname,'../src/copilotHook.js'),hooks=path.join(root,'copilot-home','hooks');
  const wrapper=path.join(root,'wrapper.js'),marker=path.join(root,'hook-markers.jsonl');
  await fs.writeFile(wrapper,`const fs=require('fs'),cp=require('child_process');
   fs.appendFileSync(${JSON.stringify(marker)},'started\\n');
   const input=fs.readFileSync(0);let keys=[];try{keys=Object.keys(JSON.parse(input.toString('utf8')));}catch{}
   fs.appendFileSync(${JSON.stringify(marker)},JSON.stringify(keys)+'\\n');
   const p=cp.spawnSync(process.execPath,[${JSON.stringify(helper)},...process.argv.slice(2)],{input,encoding:'utf8'});
   if(p.stdout)process.stdout.write(p.stdout);`);
  await fs.mkdir(hooks,{recursive:true});
  const ps=(s:string)=>"'"+s.replace(/'/g,"''")+"'";
  const bash=(s:string)=>"'"+s.replace(/'/g,"'\\\\''")+"'";
  const hook=(kind:string)=>({type:'command',timeoutSec:5,
   bash:[process.execPath,wrapper,'--config',config,'--kind',kind].map(bash).join(' '),
   powershell:'& '+[process.execPath,wrapper,'--config',config,'--kind',kind].map(ps).join(' ')});
  await fs.writeFile(path.join(hooks,'parallax.json'),JSON.stringify({version:1,hooks:{sessionStart:[hook('started')],sessionEnd:[hook('ended')]}}));
  const server=http.createServer((request,response)=>{
   if(request.url?.endsWith('/models')){
    response.setHeader('Content-Type','application/json');
    response.end(JSON.stringify({object:'list',data:[{id:'offline-test',object:'model',owned_by:'local'}]}));return;
   }
   request.resume();
   request.on('end',()=>{
    response.setHeader('Content-Type','text/event-stream');
    const common={id:'local-test',object:'chat.completion.chunk',created:1,model:'offline-test'};
    response.write('data: '+JSON.stringify({...common,choices:[{index:0,delta:{role:'assistant',content:'OK'},finish_reason:null}]})+'\n\n');
    response.end('data: '+JSON.stringify({...common,choices:[{index:0,delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
   });
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address=server.address();if(!address||typeof address==='string')throw new Error('Local provider unavailable');
  const env:NodeJS.ProcessEnv={PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,TEMP:process.env.TEMP,TMP:process.env.TMP,
   HOME:root,USERPROFILE:root,COPILOT_HOME:path.join(root,'copilot-home'),COPILOT_OFFLINE:'true',COPILOT_AUTO_UPDATE:'false',
   COPILOT_PROVIDER_BASE_URL:'http://127.0.0.1:'+address.port+'/v1',COPILOT_PROVIDER_TYPE:'openai',COPILOT_MODEL:'offline-test',CI:'true'};
  try{await promisify(execFile)(cli!,['--trust-folder','--no-auto-update','--disable-client-telemetry','--disable-builtin-mcps','--log-level','all','-p','Reply OK'],{cwd:workspace,env,timeout:45000,maxBuffer:1024*1024});}
  catch(error){const result=error as Error & {code?:unknown};throw new Error('Offline Copilot CLI failed: '+String(result.code??result.name));}
  finally{await new Promise<void>(resolve=>server.close(()=>resolve()));}
  const rows=await new CopilotSessionBoundaryStore(storage,workspaceId).entries();
  if(!rows.length){
   const diagnostics=await fs.readFile(marker,'utf8').catch(()=>'(no hook invocation)');
   const logDir=path.join(root,'copilot-home','logs'),logs=await fs.readdir(logDir).catch(()=>[]);
   const lines=(await Promise.all(logs.filter(n=>n.endsWith('.log')).map(n=>fs.readFile(path.join(logDir,n),'utf8')))).join('\n')
    .split('\n').filter(line=>/hook/i.test(line)).slice(-12).map(line=>line.replaceAll(root,'<fixture>').slice(0,400));
   throw new Error('Offline hook diagnostics '+diagnostics+' '+lines.join(' | '));
  }
  assert.deepEqual(new Set(rows.map(r=>r.kind)),new Set(['session-started','session-ended']));
  assert.equal(new Set(rows.map(r=>r.sessionKey)).size,1);
 });
});
