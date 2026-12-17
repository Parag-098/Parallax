import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs/promises';
import { runTests } from '@vscode/test-electron';
import { extensionIdentifier } from '../../src/core/extensionSettings';

async function main():Promise<void>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-visual-'));
 const extensionRoot=path.resolve(__dirname,'../../..'),workspace=path.join(root,'workspace'),user=path.join(root,'user');
 try{
  await fs.mkdir(workspace);
  await fs.writeFile(path.join(workspace,'calculator.ts'),'export function total(values: number[]) { return values.length; }\n');
  const manifest=JSON.parse(await fs.readFile(path.join(extensionRoot,'package.json'),'utf8')) as {name:string;publisher:string};
  process.stdout.write('Visual fixture running for up to four minutes. Stop marker '+path.join(root,'stop')+'\n');
  const status=await runTests({version:process.env.PARALLAX_VSCODE_VERSION??'1.150.0',
   extensionDevelopmentPath:extensionRoot,extensionTestsPath:path.join(__dirname,'visualHost.js'),
   extensionTestsEnv:{PARALLAX_EXTENSION_ID:extensionIdentifier(manifest),PARALLAX_VISUAL_STOP:path.join(root,'stop')},
   launchArgs:[workspace,'--user-data-dir',user,'--disable-workspace-trust','--skip-welcome','--skip-release-notes','--disable-gpu']});
  if(status!==0)throw new Error('Visual fixture failed');
 }finally{await fs.rm(root,{recursive:true,force:true});}
}
if(require.main===module)void main().catch(error=>{process.stderr.write(String(error)+'\n');process.exitCode=1;});
