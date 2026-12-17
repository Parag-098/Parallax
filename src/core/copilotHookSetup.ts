import * as path from 'path';
import { findNodeExecutable } from './codexHookSetup';

const bash=(value:string)=>"'"+value.replace(/'/g,"'\\''")+"'";
const powershell=(value:string)=>"'"+value.replace(/'/g,"''")+"'";
/** Return a reviewable user-level Copilot CLI hook file. Never edit user configuration. */
export function copilotHookSetupSnippet(extensionPath:string,configPath:string):string {
 if(!path.isAbsolute(extensionPath)||!path.isAbsolute(configPath)||extensionPath.length>4096||configPath.length>4096||
  /[\0\r\n]/u.test(extensionPath)||/[\0\r\n]/u.test(configPath))throw new Error('Invalid Copilot hook path');
 const node=findNodeExecutable(),helper=path.join(extensionPath,'out','copilotHook.js');
 const hook=(kind:'started'|'ended')=>({type:'command',
  bash:[node,helper,'--config',configPath,'--kind',kind].map(bash).join(' '),
  powershell:'& '+[node,helper,'--config',configPath,'--kind',kind].map(powershell).join(' '),timeoutSec:5});
 return JSON.stringify({version:1,hooks:{sessionStart:[hook('started')],sessionEnd:[hook('ended')]}},null,2);
}
