import { codexHookSetupSnippet } from './codexHookSetup';

/** Save as a user-reviewed .grok/hooks/parallax-boundaries.json file. */
export function grokTerminalHookSetupSnippet(extensionPath:string,configPath:string):string {
 const codex=JSON.parse(codexHookSetupSnippet(extensionPath,configPath)) as {
  hooks:{Stop:{hooks:{command:string;commandWindows:string}[]}[]};
 };
 const hook=codex.hooks.Stop[0]!.hooks[0]!;
 const command=(process.platform==='win32'?hook.commandWindows:hook.command).replaceAll('agentHook.js','grokTerminalHook.js');
 const group=[{hooks:[{type:'command',command,timeout:5}]}];
 return JSON.stringify({hooks:{SessionStart:group,SessionEnd:group}},null,2);
}
