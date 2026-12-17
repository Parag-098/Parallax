import * as path from 'path';
import { findNodeExecutable } from './codexHookSetup';

/** Claude exec-form hooks pass arguments directly without shell interpolation. */
export function claudeHookSetupSnippet(extensionPath:string,configPath:string):string{
 if(!path.isAbsolute(extensionPath)||!path.isAbsolute(configPath)||extensionPath.length>4096||configPath.length>4096||
  /[\0\r\n]/u.test(extensionPath)||/[\0\r\n]/u.test(configPath))throw new Error('Invalid Claude hook path');
 const hook={type:'command',command:findNodeExecutable(),args:[path.join(extensionPath,'out','claudeHook.js'),'--config',configPath],timeout:5};
 return JSON.stringify({hooks:{SessionStart:[{hooks:[hook]}],SessionEnd:[{hooks:[hook]}]}},null,2);
}
