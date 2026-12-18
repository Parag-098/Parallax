import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { extensionIdentifier } from '../../src/core/extensionSettings';
import { runHostTests } from './run-host-tests';

async function main():Promise<void>{
 if(process.platform!=='win32')throw new Error('The terminal host probe requires Windows.');
 const repo=path.resolve(__dirname,'..','..','..'),fixture=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-terminal-host-'));
 try{
  const workspace=path.join(fixture,'workspace'),userData=path.join(fixture,'user-data');
  await fs.mkdir(workspace);await fs.mkdir(path.join(userData,'User'),{recursive:true});
  await fs.writeFile(path.join(userData,'User','settings.json'),JSON.stringify({
   'parallax.recordingEnabled':false,'terminal.integrated.shellIntegration.enabled':true,
  }));
  const manifest=JSON.parse(await fs.readFile(path.join(repo,'package.json'),'utf8')) as {publisher:unknown;name:unknown};
  const extensionId=extensionIdentifier(manifest);
  const executable=process.env.PARALLAX_VSCODE_EXECUTABLE??path.join(repo,'.vscode-test','vscode-win32-x64-archive-1.150.0','Code.exe');
  await fs.access(executable);
  const status=await runHostTests({vscodeExecutablePath:executable,extensionDevelopmentPath:repo,
   extensionTestsPath:path.join(__dirname,'terminalHost.js'),launchArgs:[workspace,'--user-data-dir',userData,'--disable-workspace-trust','--disable-gpu'],
   extensionTestsEnv:{PARALLAX_EXTENSION_ID:extensionId,PARALLAX_TEST_STORAGE:path.join(userData,'User','globalStorage',extensionId),
    PARALLAX_TERMINAL_HOST_PROBE:'true'}});
  if(status!==0)throw new Error(`Terminal host probe exited with status ${status}`);
 }finally{
  try{await fs.rm(fixture,{recursive:true,force:true,maxRetries:1,retryDelay:100});}
  catch(error){console.warn('Could not remove isolated terminal test directory',fixture,String(error));}
 }
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
