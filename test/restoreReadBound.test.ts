import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { hashContent } from '../src/core/content';
import { readRestoreCurrentFile, restoreFile } from '../src/core/restore';

describe('bounded live restore reads',()=>{
  it('preserves an unsupported binary endpoint',async()=>{
    const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'parallax-restore-binary-')));
    const target=path.join(root,'a.ts'),binary=Buffer.from([0,255,1]);
    try{
      await fs.writeFile(target,binary);
      await assert.rejects(readRestoreCurrentFile(root,'a.ts'));
      await assert.rejects(restoreFile(root,'a.ts',undefined,'replacement'));
      assert.deepEqual(await fs.readFile(target),binary);
    }finally{await fs.rm(root,{recursive:true,force:true});}
  });
  it('preserves a file created after the reviewed missing endpoint',async()=>{
    const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'parallax-restore-conflict-')));
    const target=path.join(root,'a.ts');
    try{
      assert.equal(await readRestoreCurrentFile(root,'a.ts'),undefined);
      await fs.writeFile(target,'concurrent');
      await assert.rejects(restoreFile(root,'a.ts',undefined,'replacement'));
      assert.equal(await fs.readFile(target,'utf8'),'concurrent');
      assert.deepEqual(await fs.readdir(root),['a.ts']);
    }finally{await fs.rm(root,{recursive:true,force:true});}
  });
  it('preserves a changed text endpoint after preview',async()=>{
    const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'parallax-restore-stale-')));
    const target=path.join(root,'a.ts');
    try{
      await fs.writeFile(target,'reviewed');
      const expected=hashContent((await readRestoreCurrentFile(root,'a.ts'))!);
      await fs.writeFile(target,'concurrent');
      await assert.rejects(restoreFile(root,'a.ts',expected,'replacement'));
      assert.equal(await fs.readFile(target,'utf8'),'concurrent');
    }finally{await fs.rm(root,{recursive:true,force:true});}
  });
  it('refuses a file beyond the supported limit without modifying it',async()=>{
    const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'parallax-restore-bound-')));
    try{
      const target=path.join(root,'a.ts'),size=10*1024*1024+1;
      await fs.writeFile(target,Buffer.alloc(size,65));
      await assert.rejects(readRestoreCurrentFile(root,'a.ts'));
      await assert.rejects(restoreFile(root,'a.ts',undefined,'replacement'));
      assert.strictEqual((await fs.stat(target)).size,size);
    }finally{await fs.rm(root,{recursive:true,force:true});}
  });
});
