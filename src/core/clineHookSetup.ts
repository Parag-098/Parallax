import * as path from 'path';
import { codexHookSetupSnippet, findNodeExecutable } from './codexHookSetup';

/** Reviewable file contents. This function never edits Cline configuration. */
export function clineHookSetupFiles(extensionPath:string,configPath:string):Record<string,string> {
 if(!path.isAbsolute(extensionPath)||!path.isAbsolute(configPath)||extensionPath.length>4096||configPath.length>4096||
  /[\0\r\n"]/u.test(extensionPath)||/[\0\r\n"]/u.test(configPath))throw new Error('Invalid Cline hook setup path');
 const events=['TaskStart','TaskResume','TaskCancel','TaskComplete'];
 if(process.platform==='win32'){
  // Reuse the bounded raw-stdin bridge used by Codex. Cline discovers .ps1 files.
  const snippet=JSON.parse(codexHookSetupSnippet(extensionPath,configPath)) as
   {hooks:Record<string,{hooks:{commandWindows:string}[]}[]>};
  const bridge=snippet.hooks.Stop![0]!.hooks[0]!.commandWindows
   .replace('agentHook.js','clineHook.js')
   .replace('[Console]::Write("{}")',"[Console]::Write('{\"cancel\":false}')");
  return Object.fromEntries(events.map(event=>[event+'.ps1',bridge+'\n']));
 }
 const quote=(value:string)=>"'" + value.replace(/'/g,"'\"'\"'") + "'";
 const script='#!/bin/sh\nexec '+[findNodeExecutable(),path.join(extensionPath,'out','clineHook.js'),'--config',configPath]
  .map(quote).join(' ')+'\n';
 return Object.fromEntries(events.map(event=>[event,script]));
}
