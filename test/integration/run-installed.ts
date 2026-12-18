import { createOwnedTempDirectory, cleanupOwnedTempDirectories, finishOwnedTempCleanup } from './ownedTempCleanup';
import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs/promises';
import { runHostTests as runTests } from './run-host-tests';
import { extensionIdentifier } from '../../src/core/extensionSettings';
import { assertShutdownCapture } from './shutdownProbe';

async function main():Promise<void>{
 const extension=process.env.PARALLAX_INSTALLED_EXTENSION,profile=process.env.PARALLAX_INSTALL_PROFILE,code=process.env.VSCODE_EXECUTABLE;
 if(!extension||!profile)throw new Error('Set PARALLAX_INSTALLED_EXTENSION and PARALLAX_INSTALL_PROFILE to run the installed-VSIX host probe.');
 const fixtureTemp=await createOwnedTempDirectory(path.join(os.tmpdir(),'parallax-installed-vsix-')),previewTemp=await createOwnedTempDirectory(path.join(os.tmpdir(),'parallax-causal-installed-preview-')),userTemp=await createOwnedTempDirectory(path.join(os.tmpdir(),'parallax-installed-preview-user-'));
 const fixture=fixtureTemp.root,previewWorkspace=previewTemp.root,previewUserData=userTemp.root;
  let primaryFailure: { error: unknown } | undefined;
 try{
  const workspaceRoot=path.resolve(__dirname,'..','..','..'),packageManifest=JSON.parse(await fs.readFile(path.join(workspaceRoot,'package.json'),'utf8')) as {publisher:unknown;name:unknown;contributes?:{configuration?:{properties?:Record<string,{default?:unknown}>}}},defaultExclusions=packageManifest.contributes?.configuration?.properties?.['parallax.excludePatterns']?.default;
  if(!Array.isArray(defaultExclusions)||!defaultExclusions.every(value=>typeof value==='string'))throw new Error('Manifest does not define valid default exclusion patterns.');
  const rootA=path.join(fixture,'root-a'),rootB=path.join(fixture,'root-b'),secretBaselineContent=`export const apiKey = "ghp_${'B'.repeat(40)}";\n`;await fs.mkdir(rootA,{recursive:true});await fs.mkdir(path.join(rootB,'private','git-repository'),{recursive:true});await fs.mkdir(path.join(rootB,'allowed-git-repository'),{recursive:true});await fs.mkdir(path.join(rootA,'private','git-repository'),{recursive:true});await fs.mkdir(path.join(rootA,'allowed-git-repository'),{recursive:true});await fs.writeFile(path.join(rootA,'private','baseline-secret.ts'),"export const privatePhrase = 'baseline-private-capture-marker';\n");await fs.writeFile(path.join(rootA,'baseline-fixture.ts'),'export const baselineFixture = true;\n');await fs.writeFile(path.join(rootB,'source-secret-baseline.ts'),secretBaselineContent);
  const workspaceFile=path.join(fixture,'parallax-installed-test.code-workspace');await fs.writeFile(workspaceFile,JSON.stringify({folders:[{path:'root-a'}],settings:{'parallax.recordingEnabled':false,'parallax.secretDetectionEnabled':false,'parallax.debounceMs':0,'parallax.snapshotIntervalMinutes':60,'parallax.excludePatterns':[...defaultExclusions,'**/private/**']}}));
  const manifest=JSON.parse(await fs.readFile(path.resolve(__dirname,'..','..','..','package.json'),'utf8')) as {publisher:unknown;name:unknown};
  const extensionId=extensionIdentifier(manifest),userData=path.join(profile,'user-data'),extensions=path.join(profile,'extensions'),storage=path.join(userData,'User','globalStorage',extensionId);
  // Load the test runner from inside an isolated copy so its VS Code API proxy is the same one used by packaged commands.
  const harnessExtension=path.join(fixture,'extension'),installedOut=path.join(harnessExtension,'out');
  await fs.cp(extension,harnessExtension,{recursive:true});
  await fs.cp(path.join(workspaceRoot,'out','src'),path.join(installedOut,'src'),{recursive:true});
  await fs.cp(path.join(workspaceRoot,'out','test'),path.join(installedOut,'test'),{recursive:true});
  await fs.cp(path.join(workspaceRoot,'test','fixtures'),path.join(harnessExtension,'test','fixtures'),{recursive:true});
  await fs.rm(path.join(storage,'integration-shutdown-probe.json'),{force:true});
  const status=await runTests({...(code?{vscodeExecutablePath:code}:{}),extensionDevelopmentPath:harnessExtension,extensionTestsPath:path.join(installedOut,'test','integration','suite','index.js'),extensionTestsEnv:{PARALLAX_EXTENSION_ID:extensionId,PARALLAX_TEST_STORAGE:storage,PARALLAX_TEST_ROOT_B:rootB,PARALLAX_TEST_NODE_EXECUTABLE:process.execPath,PARALLAX_PACKAGE_HOST:'true',PARALLAX_TEST_HOOKS:'true'},launchArgs:[workspaceFile,'--user-data-dir',userData,'--extensions-dir',extensions,'--disable-workspace-trust','--disable-gpu']});
  if(status!==0)throw new Error(`Installed VSIX host probe failed with status ${status}`);
  await assertShutdownCapture(storage);
  const previewMarker={schemaVersion:1,kind:'last-known-working-state-preview',workspaceId:'c'.repeat(64),runId:'00000000-0000-4000-8000-000000000003',fingerprint:'d'.repeat(64),token:'00000000-0000-4000-8000-000000000004'};await fs.writeFile(path.join(previewWorkspace,'.parallax-lkw-preview.json'),JSON.stringify(previewMarker));await fs.writeFile(path.join(previewWorkspace,'preview-fixture.ts'),'export const previewFixture = true;\n');await fs.mkdir(path.join(previewUserData,'User'),{recursive:true});await fs.writeFile(path.join(previewUserData,'User','settings.json'),JSON.stringify({'parallax.blackBoxTaskCaptureEnabled':true}));const previewStorage=path.join(previewUserData,'User','globalStorage',extensionId);const previewStatus=await runTests({...(code?{vscodeExecutablePath:code}:{}),extensionDevelopmentPath:harnessExtension,extensionTestsPath:path.join(installedOut,'test','integration','suite','index.js'),extensionTestsEnv:{PARALLAX_EXTENSION_ID:extensionId,PARALLAX_TEST_STORAGE:previewStorage,PARALLAX_TEST_NODE_EXECUTABLE:process.execPath,PARALLAX_PACKAGE_HOST:'true',PARALLAX_TEST_HOOKS:'true',PARALLAX_PREVIEW_PROBE:'true'},launchArgs:[previewWorkspace,'--user-data-dir',previewUserData,'--extensions-dir',extensions,'--disable-workspace-trust','--disable-gpu']});if(previewStatus!==0)throw new Error(`Installed VSIX marked-preview probe failed with status ${previewStatus}`);
 }catch(error){primaryFailure={error};throw error;}finally{await finishOwnedTempCleanup(()=>cleanupOwnedTempDirectories([fixtureTemp,previewTemp,userTemp]),primaryFailure);}
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
