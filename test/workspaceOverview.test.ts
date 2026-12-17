import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { measureWorkspaceStorage } from '../src/core/workspaceOverview';

describe('workspace storage overview',()=>{
 it('counts local file sizes without following links and supports cancellation',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-overview-'));
  try{
   await fs.mkdir(path.join(root,'nested'));await fs.writeFile(path.join(root,'nested','a'),'abc');
   await fs.writeFile(path.join(root,'b'),'12345');
   const stats=await measureWorkspaceStorage(root);
   assert.equal(stats.bytes,8);assert.equal(stats.incomplete,false);
   await assert.rejects(measureWorkspaceStorage(root,()=>true),/cancelled/);
   const link=path.join(root,'link');
   try{await fs.symlink(path.join(root,'nested'),link,'dir');}
   catch(error){if(['EPERM','EACCES'].includes((error as NodeJS.ErrnoException).code??''))return;throw error;}
   const linked=await measureWorkspaceStorage(root);
   assert.equal(linked.bytes,8);assert.equal(linked.incomplete,true);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
});
