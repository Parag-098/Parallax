import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { prepareClaudeExperimentLaunch } from '../src/core/claudeExperimentLaunch';

describe('Claude Code experiment launch',()=>{
 it('prepares literal interactive arguments without running the executable',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-claude-launch-'));
  try{
   const binary=path.join(root,process.platform==='win32'?'claude.exe':'claude'),copy=path.join(root,'copy with spaces');
   await fs.writeFile(binary,'fixture',{mode:0o700});await fs.mkdir(copy);
   const launch=await prepareClaudeExperimentLaunch(binary,copy,'Review $HOME; do not expand');
   assert.equal(launch.executable,await fs.realpath(binary));
   assert.deepEqual(launch.args,['--permission-mode','default','--no-chrome','--','Review $HOME; do not expand']);
   assert.equal((await prepareClaudeExperimentLaunch(binary,copy,'Review $HOME; do not expand')).identity,launch.identity);
   await fs.writeFile(binary,'changed fixture');
   assert.notEqual((await prepareClaudeExperimentLaunch(binary,copy,'task')).identity,launch.identity);
   for(const prompt of ['', 'two\nlines','password=supersecretvalue','x'.repeat(2001)])
    await assert.rejects(prepareClaudeExperimentLaunch(binary,copy,prompt));
   await assert.rejects(prepareClaudeExperimentLaunch('claude',copy,'task'));
   await assert.rejects(prepareClaudeExperimentLaunch(binary,'relative','task'));
   await assert.rejects(prepareClaudeExperimentLaunch(path.join(root,'other'),copy,'task'));
   await assert.rejects(prepareClaudeExperimentLaunch(binary,binary,'task'));
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
 if(process.platform!=='win32')it('supports native version-named installer targets and rejects aliased copies',async()=>{
  const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'parallax-claude-link-')));
  try{
   const target=path.join(root,'2.1.123'),replacement=path.join(root,'2.1.124'),link=path.join(root,'claude'),copy=path.join(root,'copy'),alias=path.join(root,'alias');
   await fs.writeFile(target,'fixture',{mode:0o700});await fs.symlink(target,link);await fs.mkdir(copy);await fs.symlink(copy,alias);
   const launch=await prepareClaudeExperimentLaunch(link,copy,'task'),verified=await prepareClaudeExperimentLaunch(link,copy,'task');
   assert.equal(launch.executable,target);assert.equal(verified.executable,launch.executable);assert.equal(verified.identity,launch.identity);
   await fs.writeFile(replacement,'fixture',{mode:0o700});await fs.unlink(link);await fs.symlink(replacement,link);
   const retargeted=await prepareClaudeExperimentLaunch(link,copy,'task');
   assert.notEqual(retargeted.executable,launch.executable);assert.notEqual(retargeted.identity,launch.identity);
   await assert.rejects(prepareClaudeExperimentLaunch(link,alias,'task'),/unaliased/);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
});
