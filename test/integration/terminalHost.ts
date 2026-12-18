import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';
import { createHash } from 'crypto';
import { validateTerminalActivityEntry, TerminalActivityEntry } from '../../src/core/terminalActivity';

const pause=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
async function until(check:()=>boolean|Promise<boolean>,label:string):Promise<void>{
 const deadline=Date.now()+20_000;
 while(Date.now()<deadline){if(await check())return;await pause(100);}
 throw new Error(`Timed out waiting for ${label}`);
}

/** Real shell-integration probe. Never call TerminalShellExecution.read(). */
export async function run():Promise<void>{
 assert.equal(process.platform,'win32','This probe currently covers Windows PowerShell.');
 assert.equal(process.env.PARALLAX_TERMINAL_HOST_PROBE,'true','Use the isolated terminal host runner.');
 const extension=vscode.extensions.getExtension(process.env.PARALLAX_EXTENSION_ID!);assert.ok(extension);await extension.activate();
 const root=vscode.workspace.workspaceFolders?.[0];assert.ok(root);assert.equal(vscode.workspace.isTrusted,true);
 const base=process.env.PARALLAX_TEST_STORAGE;assert.ok(base&&path.isAbsolute(base));
 const id=createHash('sha256').update(root.uri.toString()).digest('hex'),storage=path.join(base,id);
 const sidecar=path.join(storage,'black-box','terminal-events-v1.jsonl'),config=vscode.workspace.getConfiguration('parallax');
 assert.equal(config.get<boolean>('blackBoxTerminalCaptureEnabled',false),false,'capture is off by default');
 const readRows=async():Promise<TerminalActivityEntry[]>=>{
  let text:string;try{text=await fs.readFile(sidecar,'utf8');}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return [];throw error;}
  return text.split('\n').filter(Boolean).map(line=>{const value:unknown=JSON.parse(line);validateTerminalActivityEntry(value);return value;});
 };
 const sessionIds=async():Promise<string[]>=>{
  const names=await fs.readdir(storage);const ids:string[]=[];
  for(const name of names.filter(name=>/^events-[\w-]+\.jsonl$/.test(name))){
   for(const line of (await fs.readFile(path.join(storage,name),'utf8')).split('\n').filter(Boolean)){
    const event=JSON.parse(line) as {kind?:string;sessionId?:string};if(event.kind==='session-start'&&event.sessionId)ids.push(event.sessionId);
   }
  }
  return ids;
 };
 const terminal=vscode.window.createTerminal({name:'private-parallax-terminal-probe',
  shellPath:path.join(process.env.SystemRoot??'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')});
 const execute=async(failure=false):Promise<number|undefined>=>{
  const integration=terminal.shellIntegration;assert.ok(integration,'PowerShell shell integration is available');
  let execution:vscode.TerminalShellExecution|undefined,started=false,ended=false,exitCode:number|undefined;
  const start=vscode.window.onDidStartTerminalShellExecution(event=>{if(event.terminal===terminal&&event.execution===execution)started=true;});
  const end=vscode.window.onDidEndTerminalShellExecution(event=>{if(event.terminal===terminal&&event.execution===execution){ended=true;exitCode=event.exitCode;}});
  try{
   execution=integration.executeCommand(failure?'cmd.exe /d /c exit 7':'echo private-parallax-command-marker');
   await until(()=>started&&ended,'matching shell execution start and end');return exitCode;
  }finally{start.dispose();end.dispose();}
 };
 try{
  terminal.show(true);await until(()=>!!terminal.shellIntegration,'PowerShell shell integration');
  await vscode.commands.executeCommand('parallax.startRecording');
  await until(async()=>{try{return (await sessionIds()).length===1;}catch{return false;}},'initial history session');
  const firstSession=(await sessionIds())[0]!;
  await execute();await pause(500);assert.deepEqual(await readRows(),[],'disabled capture writes no terminal records');
  await config.update('blackBoxTerminalCaptureEnabled',true,vscode.ConfigurationTarget.Global);
  const exitCode=await execute();assert.equal(exitCode,0,'PowerShell reports a successful exit');
  await until(async()=>(await readRows()).length===2,'persisted terminal start and completion');
  const rows=await readRows(),start=rows[0]!,end=rows[1]!;
  assert.equal(start.kind,'started');assert.equal(end.kind,'completed');
  if(start.kind!=='started'||end.kind!=='completed')throw new Error('Invalid terminal lifecycle');
  assert.equal(start.sessionId,firstSession);assert.equal(start.workspaceId,id);assert.equal(end.runId,start.runId);
  assert.equal(end.exitCode,0);assert.ok(end.endedAt>=start.startedAt);
  const raw=await fs.readFile(sidecar,'utf8');
  for(const marker of ['private-parallax-command-marker','private-parallax-terminal-probe',root.uri.fsPath,'powershell.exe'])
   assert.ok(!raw.toLowerCase().includes(marker.toLowerCase()),'terminal sidecar excludes command, name, path and shell');
  await config.update('blackBoxTerminalCaptureEnabled',false,vscode.ConfigurationTarget.Global);
  await execute();await pause(500);assert.equal((await readRows()).length,2,'disabling capture suppresses later executions');
  await config.update('blackBoxTerminalCaptureEnabled',true,vscode.ConfigurationTarget.Global);
  await vscode.commands.executeCommand('parallax.stopRecording');
  await execute();await pause(500);assert.equal((await readRows()).length,2,'stopped recording suppresses capture');
  await vscode.commands.executeCommand('parallax.startRecording');
  await until(async()=>(await sessionIds()).length===2,'second history session');
  const secondSession=(await sessionIds()).find(value=>value!==firstSession);assert.ok(secondSession);
  const failureCode=await execute(true);
  assert.ok(failureCode!==undefined&&failureCode!==0,`PowerShell reports a synthetic nonzero exit, received ${failureCode}`);
  await until(async()=>(await readRows()).length===4,'second session terminal lifecycle');
  const finalRows=await readRows(),second=finalRows[2]!,last=finalRows[3]!;assert.equal(second.kind,'started');
  if(second.kind==='started')assert.equal(second.sessionId,secondSession);
  assert.equal(last.kind,'completed');if(last.kind==='completed'){assert.equal(last.runId,second.runId);assert.equal(last.exitCode,failureCode);}
  console.log('Windows terminal shell integration verified: opt-in, lifecycle, session binding, redaction and stopped capture.');
 }finally{
  terminal.dispose();await config.update('blackBoxTerminalCaptureEnabled',false,vscode.ConfigurationTarget.Global);
  await vscode.commands.executeCommand('parallax.stopRecording');
 }
}
