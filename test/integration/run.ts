import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs/promises';
import { runHostTests as runTests } from './run-host-tests';
import { extensionIdentifier } from '../../src/core/extensionSettings';
import { assertInterruptedRestorePending, assertShutdownCapture } from './shutdownProbe';

async function removeOwnedTestDirectory(directory:string):Promise<void>{
 // VS Code can briefly retain its own log files after its test process exits.
 // Keep cleanup bounded so those handles cannot stall the validation run.
 try{await fs.rm(directory,{recursive:true,force:true,maxRetries:1,retryDelay:100});}
 catch(error){console.warn('Could not remove an isolated VS Code test directory:',directory,String(error));}
}

async function main():Promise<void>{
 const fixture=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-vscode-')),userData=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-vscode-user-')),previewWorkspace=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-causal-preview-host-')),previewUserData=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-vscode-preview-user-'));
 try{
  const rootA=path.join(fixture,'root-a'),rootB=path.join(fixture,'root-b');
  const workspaceRoot=path.resolve(__dirname,'..','..','..'),manifest=JSON.parse(await fs.readFile(path.join(workspaceRoot,'package.json'),'utf8')) as {publisher:unknown;name:unknown;contributes?:{configuration?:{properties?:Record<string,{default?:unknown}>}}},defaultExclusions=manifest.contributes?.configuration?.properties?.['parallax.excludePatterns']?.default;
  if(!Array.isArray(defaultExclusions)||!defaultExclusions.every(value=>typeof value==='string'))throw new Error('Manifest does not define valid default exclusion patterns.');
  const secretBaselineContent=`export const apiKey = "ghp_${'B'.repeat(40)}";\n`;
  await fs.mkdir(rootA,{recursive:true});await fs.mkdir(path.join(rootB,'private','git-repository'),{recursive:true});await fs.mkdir(path.join(rootB,'allowed-git-repository'),{recursive:true});await fs.mkdir(path.join(rootA,'private','git-repository'),{recursive:true});await fs.mkdir(path.join(rootA,'allowed-git-repository'),{recursive:true});await fs.writeFile(path.join(rootA,'private','baseline-secret.ts'),"export const privatePhrase = 'baseline-private-capture-marker';\n");await fs.writeFile(path.join(rootA,'baseline-fixture.ts'),'export const baselineFixture = true;\n');await fs.writeFile(path.join(rootB,'source-secret-baseline.ts'),secretBaselineContent);
  const workspaceFile=path.join(fixture,'parallax-test.code-workspace');
  await fs.writeFile(workspaceFile,JSON.stringify({folders:[{path:'root-a'}],settings:{'parallax.recordingEnabled':false,'parallax.secretDetectionEnabled':false,'parallax.debounceMs':0,'parallax.snapshotIntervalMinutes':60,'parallax.excludePatterns':[...defaultExclusions,'**/private/**']}}));
  const installedCode=process.env.LOCALAPPDATA?path.join(process.env.LOCALAPPDATA,'Programs','Microsoft VS Code','Code.exe'):undefined,requestedVersion=process.env.PARALLAX_VSCODE_VERSION,requestedExecutable=process.env.PARALLAX_VSCODE_EXECUTABLE;
  const extensionId=extensionIdentifier(manifest);
  const globalStorage=path.join(userData,'User','globalStorage',extensionId),options={extensionDevelopmentPath:path.resolve(__dirname,'..','..','..'),extensionTestsPath:path.resolve(__dirname,'suite','index.js'),extensionTestsEnv:{PARALLAX_EXTENSION_ID:extensionId,PARALLAX_TEST_STORAGE:globalStorage,PARALLAX_TEST_ROOT_B:rootB,PARALLAX_TEST_NODE_EXECUTABLE:process.execPath,PARALLAX_TEST_HOOKS:'true'},launchArgs:[workspaceFile,'--user-data-dir',userData,'--disable-workspace-trust','--disable-gpu']};
  const launch=async(restartProbe=false):Promise<number>=>{const withProbe=restartProbe?{...options,extensionTestsEnv:{...options.extensionTestsEnv,PARALLAX_RESTART_PROBE:'true'}}:options;if(requestedVersion)return runTests({...withProbe,version:requestedVersion});if(requestedExecutable)return runTests({...withProbe,vscodeExecutablePath:requestedExecutable});if(installedCode){try{await fs.access(installedCode);return await runTests({...withProbe,vscodeExecutablePath:installedCode});}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}}return runTests(withProbe);};
  const status=await launch();
  if(status!==0)throw new Error(`VS Code extension integration tests exited with status ${status}`);
  await assertShutdownCapture(globalStorage);
  await assertInterruptedRestorePending(globalStorage);
  const restartStatus=await launch(true);if(restartStatus!==0)throw new Error(`VS Code restart-persistence probe exited with status ${restartStatus}`);
  await assertShutdownCapture(globalStorage);
  const marker={schemaVersion:1,kind:'last-known-working-state-preview',workspaceId:'a'.repeat(64),runId:'00000000-0000-4000-8000-000000000001',fingerprint:'b'.repeat(64),token:'00000000-0000-4000-8000-000000000002'};await fs.writeFile(path.join(previewWorkspace,'.parallax-lkw-preview.json'),JSON.stringify(marker));await fs.writeFile(path.join(previewWorkspace,'preview-fixture.ts'),'export const previewFixture = true;\n');await fs.mkdir(path.join(previewUserData,'User'),{recursive:true});await fs.writeFile(path.join(previewUserData,'User','settings.json'),JSON.stringify({'parallax.blackBoxTaskCaptureEnabled':true}));const previewStorage=path.join(previewUserData,'User','globalStorage',extensionId),previewOptions={extensionDevelopmentPath:path.resolve(__dirname,'..','..','..'),extensionTestsPath:path.resolve(__dirname,'suite','index.js'),extensionTestsEnv:{PARALLAX_EXTENSION_ID:extensionId,PARALLAX_TEST_STORAGE:previewStorage,PARALLAX_TEST_NODE_EXECUTABLE:process.execPath,PARALLAX_TEST_HOOKS:'true',PARALLAX_PREVIEW_PROBE:'true'},launchArgs:[previewWorkspace,'--user-data-dir',previewUserData,'--disable-workspace-trust','--disable-gpu']};let previewExecutable=installedCode;if(previewExecutable)try{await fs.access(previewExecutable);}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')previewExecutable=undefined;else throw error;}const previewStatus=requestedVersion?await runTests({...previewOptions,version:requestedVersion}):requestedExecutable?await runTests({...previewOptions,vscodeExecutablePath:requestedExecutable}):previewExecutable?await runTests({...previewOptions,vscodeExecutablePath:previewExecutable}):await runTests(previewOptions);if(previewStatus!==0)throw new Error(`VS Code marked-preview activation probe exited with status ${previewStatus}`);
 }finally{for(const directory of [fixture,userData,previewWorkspace,previewUserData])await removeOwnedTestDirectory(directory);}
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
