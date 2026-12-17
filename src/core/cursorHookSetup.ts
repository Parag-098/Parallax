import { codexHookSetupSnippet } from './codexHookSetup';

/** Cursor executes command strings through the platform shell. Reuse the
 * reviewed raw-input bridge for Windows PowerShell and POSIX quoting.
 */
export function cursorHookSetupSnippet(extensionPath:string,configPath:string):string {
  const codex=JSON.parse(codexHookSetupSnippet(extensionPath,configPath)) as {
    hooks:{UserPromptSubmit:{hooks:{command:string;commandWindows:string}[]}[]}
  };
  const hook=codex.hooks.UserPromptSubmit[0]!.hooks[0]!;
  const command=(process.platform==='win32'?hook.commandWindows:hook.command).replaceAll('agentHook.js','cursorHook.js');
  return JSON.stringify({version:1,hooks:{sessionStart:[{command,timeout:5}],sessionEnd:[{command,timeout:5}]}},null,2);
}
