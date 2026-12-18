import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { PassThrough } from 'stream';
import { hashContent } from '../src/core/content';
import { parseCodexHookEvent } from '../src/core/agentActivity';
import { CodexToolActivityStore, parseCodexToolObservation, validateCodexToolObservation } from '../src/core/codexToolActivity';
import { runCodexAgentHook } from '../src/agentHook';
import { codexHookSetupSnippet } from '../src/core/codexHookSetup';

const workspaceId='a'.repeat(64);
const input=(id='tool-1',name='Bash')=>({hook_event_name:'PostToolUse',session_id:'session-secret',
 turn_id:'turn-secret',tool_use_id:id,tool_name:name,tool_input:{command:'SECRET_COMMAND'},
 tool_response:'SECRET_OUTPUT',prompt:'SECRET_PROMPT',cwd:'SECRET_PATH'});

describe('Codex tool observations',()=>{
 let root:string;
 beforeEach(async()=>{root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-codex-tool-'));});
 afterEach(async()=>{await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});});

 it('stores allowlisted categories and hashes aligned with turn boundaries',()=>{
  const row=parseCodexToolObservation(input(),workspaceId,123);
  const turn=parseCodexHookEvent({hook_event_name:'UserPromptSubmit',session_id:'session-secret',turn_id:'turn-secret'},workspaceId,123);
  assert.equal(row.providerSessionKey,turn.providerSessionKey);assert.equal(row.turnKey,turn.turnKey);
  assert.equal(row.category,'shell');
  for(const [name,category] of [['apply_patch','edit'],['mcp__service__read','mcp'],['unknown','other']])
   assert.equal(parseCodexToolObservation(input('tool-2',name),workspaceId,123).category,category);
  assert.ok(!JSON.stringify(row).includes('SECRET'));assert.ok(!JSON.stringify(row).includes('secret'));
  assert.throws(()=>validateCodexToolObservation({...row,command:'SECRET'}));
  assert.throws(()=>parseCodexToolObservation({...input(),tool_use_id:''},workspaceId));
  assert.throws(()=>parseCodexToolObservation({...input(),hook_event_name:'PreToolUse'},workspaceId));
 });

 it('deduplicates concurrent writes, bounds retention and rejects corrupt history',async()=>{
  const store=new CodexToolActivityStore(root,workspaceId,{maxEntries:2,maxBytes:4096});
  const other=new CodexToolActivityStore(root,workspaceId,{maxEntries:2,maxBytes:4096});
  const first=parseCodexToolObservation(input(),workspaceId,100);
  const results=await Promise.all([store.append(first),other.append(parseCodexToolObservation(input(),workspaceId,101))]);
  assert.equal(results.filter(Boolean).length,1);
  await store.append(parseCodexToolObservation(input('tool-2'),workspaceId,200));
  await store.append(parseCodexToolObservation(input('tool-3'),workspaceId,300));
  assert.deepEqual((await store.observations()).map(r=>r.observedAt),[200,300]);
  await fs.appendFile(path.join(root,'codex-tool-observations-v1.jsonl'),'{}\n');
  await assert.rejects(store.observations());
 });

 it('requires both fresh controls and keeps hook output neutral',async()=>{
  const workspace=path.join(root,'workspace'),box=path.join(root,'black-box');
  await fs.mkdir(workspace);await fs.mkdir(box);
  const config=path.join(box,'codex-hook-config-v1.json'),control=path.join(box,'agent-hook-control-v1.json'),
   tools=path.join(box,'codex-tool-control-v1.json');
  await fs.writeFile(config,JSON.stringify({schemaVersion:1,adapter:'codex',workspaceId,rootPathHash:hashContent(await fs.realpath(workspace))}));
  const enabled=()=>JSON.stringify({schemaVersion:1,workspaceId,enabled:true,updatedAt:Date.now()});
  const invoke=async(cwd=workspace)=>{
   const stdin=new PassThrough(),stdout=new PassThrough();let output='';
   stdout.on('data',chunk=>output+=String(chunk));stdin.end(JSON.stringify({...input(),cwd}));
   await runCodexAgentHook(['--config',config],stdin,stdout);assert.equal(output,'{}\n');
  };
  const store=new CodexToolActivityStore(box,workspaceId);
  await fs.writeFile(control,enabled());await invoke();assert.equal((await store.observations()).length,0);
  await fs.writeFile(tools,JSON.stringify({schemaVersion:1,workspaceId,enabled:true,updatedAt:1}));
  await invoke();assert.equal((await store.observations()).length,0);
  await fs.writeFile(tools,enabled());await invoke(root);assert.equal((await store.observations()).length,0);
  await invoke();await invoke();assert.equal((await store.observations()).length,1);
  const raw=await fs.readFile(path.join(box,'codex-tool-observations-v1.jsonl'),'utf8');
  assert.ok(!raw.includes('SECRET'));assert.ok(!raw.includes(workspace));
  await fs.unlink(tools);await invoke();assert.equal((await store.observations()).length,1);
 });

 it('only includes the post-tool hook in explicitly requested setup',()=>{
  const config=path.join(root,'codex-hook-config-v1.json');
  const ordinary=JSON.parse(codexHookSetupSnippet(root,config)) as {hooks:Record<string,unknown>};
  const enabled=JSON.parse(codexHookSetupSnippet(root,config,true)) as {hooks:Record<string,unknown>};
  assert.equal(ordinary.hooks.PostToolUse,undefined);assert.ok(enabled.hooks.PostToolUse);
 });
});
