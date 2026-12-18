import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { Readable, Writable } from 'stream';
import { runGrokTerminalHook } from '../src/grokTerminalHook';
import { CursorSessionBoundaryStore, GrokTerminalBoundaryStore, parseCursorSessionBoundary, parseGrokTerminalBoundary } from '../src/core/cursorSessionBoundaries';
import { grokTerminalHookSetupSnippet } from '../src/core/grokTerminalHookSetup';
import { hashContent } from '../src/core/content';

describe('Grok Build Terminal boundary hooks',()=>{
 const workspaceId='a'.repeat(64);
 let root:string,workspace:string,storage:string,config:string;
 beforeEach(async()=>{
  root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'parallax-terminal-hook-')));
  workspace=path.join(root,'workspace');storage=path.join(root,'storage');config=path.join(storage,'black-box','grok-terminal-hook-config-v1.json');
  await fs.mkdir(workspace);await fs.mkdir(path.dirname(config),{recursive:true});
  await fs.writeFile(config,JSON.stringify({schemaVersion:1,adapter:'grok-terminal',workspaceId,rootPathHash:hashContent(await fs.realpath(workspace))}));
  await fs.writeFile(path.join(path.dirname(config),'agent-hook-control-v1.json'),JSON.stringify({schemaVersion:1,workspaceId,enabled:true,updatedAt:Date.now()}));
 });
 afterEach(async()=>{await fs.rm(root,{recursive:true,force:true});});
 async function invoke(input:unknown){
  let output='';const sink=new Writable({write(chunk,_encoding,done){output+=String(chunk);done();}});
  await runGrokTerminalHook(['--config',config],Readable.from([JSON.stringify(input)]),sink);
  assert.equal(output,'{}\n');
 }
 it('checks the root and fresh control before storing only scoped boundary metadata',async()=>{
  const input={hookEventName:'SessionStart',sessionId:'private-session',workspaceRoot:workspace,prompt:'private prompt',transcriptPath:'private path'};
  await invoke(input);await invoke({...input,hookEventName:'SessionEnd'});
  await invoke({...input,workspaceRoot:root});await invoke({...input,hookEventName:'Stop'});
  await invoke({...input,sessionId:'bad\nidentifier'});
  await fs.unlink(path.join(path.dirname(config),'agent-hook-control-v1.json'));await invoke(input);
  const store=new CursorSessionBoundaryStore(storage,workspaceId),terminalStore=new GrokTerminalBoundaryStore(storage,workspaceId);
  await store.append(parseCursorSessionBoundary({hook_event_name:'sessionStart',session_id:'private-session'},workspaceId),async()=>true);
  const rows=await store.entries(),terminal=await terminalStore.entries();
  assert.equal(rows.length,1);assert.equal(terminal.length,2);assert.equal(terminal[0]!.sessionKey,terminal[1]!.sessionKey);
  assert.notEqual(terminal[0]!.sessionKey,rows[0]!.sessionKey);
  await assert.rejects(store.append(terminal[0]!,async()=>true));
  for(const value of ['private-session','private prompt','private path',workspace])assert.ok(!JSON.stringify(rows).includes(value));
 });
 it('rejects malformed boundary identities and produces reviewable project hooks',()=>{
  assert.throws(()=>parseGrokTerminalBoundary({hookEventName:'SessionStart',sessionId:'x'.repeat(257)},workspaceId));
  assert.throws(()=>parseGrokTerminalBoundary({hookEventName:'Stop',sessionId:'x'},workspaceId));
  const snippet=JSON.parse(grokTerminalHookSetupSnippet(root,config));
  assert.deepEqual(Object.keys(snippet.hooks),['SessionStart','SessionEnd']);
  assert.ok(snippet.hooks.SessionStart[0].hooks[0].command.includes('grokTerminalHook.js'));
  assert.equal(snippet.hooks.SessionStart[0].hooks[0].type,'command');assert.equal(snippet.hooks.SessionEnd[0].hooks[0].timeout,5);
 });
});
