import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { prepareCodexExperimentLaunch } from '../src/core/codexExperimentLaunch';

describe('Codex experiment launch',()=>{
 it('constructs literal arguments for the selected executable and copy without executing it',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-codex-launch-'));
  try{
   const binary=path.join(root,process.platform==='win32'?'codex.exe':'codex'),copy=path.join(root,'copy with spaces');
   await fs.writeFile(binary,'fixture',{mode:0o700});await fs.mkdir(copy);
   const launch=await prepareCodexExperimentLaunch(binary,copy,'Review $HOME; do not expand');
   assert.equal(launch.executable,await fs.realpath(binary));
   assert.deepEqual(launch.args,['exec','--sandbox','workspace-write','--ephemeral',
    '--skip-git-repo-check','--cd',await fs.realpath(copy),'--','Review $HOME; do not expand']);
   await assert.rejects(prepareCodexExperimentLaunch(binary,copy,''));
   await assert.rejects(prepareCodexExperimentLaunch(binary,copy,'two\nlines'));
   await assert.rejects(prepareCodexExperimentLaunch(binary,copy,'password=supersecretvalue'));
   await assert.rejects(prepareCodexExperimentLaunch('codex',copy,'task'));
   await assert.rejects(prepareCodexExperimentLaunch(binary,root,'x'.repeat(2001)));
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
 if(process.platform!=='win32')it('rechecks the selected symlink and detects a changed target',async()=>{
  const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'parallax-codex-link-')));
  try{
   const first=path.join(root,'first'),second=path.join(root,'second'),copy=path.join(root,'copy'),link=path.join(root,'codex');
   await fs.mkdir(first);await fs.mkdir(second);await fs.mkdir(copy);
   const a=path.join(first,'codex'),b=path.join(second,'codex');
   await fs.writeFile(a,'fixture',{mode:0o700});await fs.writeFile(b,'fixture',{mode:0o700});await fs.symlink(a,link);
   const launch=await prepareCodexExperimentLaunch(link,copy,'task'),verified=await prepareCodexExperimentLaunch(link,copy,'task');
   assert.equal(verified.executable,launch.executable);assert.equal(verified.identity,launch.identity);
   await fs.unlink(link);await fs.symlink(b,link);
   const retargeted=await prepareCodexExperimentLaunch(link,copy,'task');
   assert.notEqual(retargeted.executable,launch.executable);assert.notEqual(retargeted.identity,launch.identity);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
});
