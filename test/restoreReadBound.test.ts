import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { readRestoreCurrentFile, restoreFile } from '../src/core/restore';

describe('bounded live restore reads',()=>{
  it('preserves a binary file created while the restore is staged',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-restore-race-'));
    const nativeFs=require('fs/promises') as typeof fs,originalOpen=nativeFs.open;
    const target=path.join(root,'a.ts'),binary=Buffer.from([0,255,1]);let injected=false;
    nativeFs.open=async (...args:Parameters<typeof fs.open>)=>{
      if(!injected&&String(args[0]).endsWith('.parallax-tmp')){injected=true;await fs.writeFile(target,binary);}
      return originalOpen(...args);
    };
    try{
      await assert.rejects(restoreFile(root,'a.ts',undefined,'replacement'),/unsupported or binary/);
      assert.equal(injected,true);assert.deepEqual(await fs.readFile(target),binary);
    }finally{nativeFs.open=originalOpen;await fs.rm(root,{recursive:true,force:true});}
  });
  it('does not clobber a file created after the final recheck',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-restore-publish-'));
    const nativeFs=require('fs/promises') as typeof fs,originalLink=nativeFs.link;
    const target=path.join(root,'a.ts'),binary=Buffer.from([0,255,1]);let injected=false;
    nativeFs.link=async (...args:Parameters<typeof fs.link>)=>{
      injected=true;await fs.writeFile(target,binary);return originalLink(...args);
    };
    try{
      await assert.rejects(restoreFile(root,'a.ts',undefined,'replacement'),{code:'EEXIST'});
      assert.equal(injected,true);assert.deepEqual(await fs.readFile(target),binary);
      assert.deepEqual(await fs.readdir(root),['a.ts']);
    }finally{nativeFs.link=originalLink;await fs.rm(root,{recursive:true,force:true});}
  });
  it('refuses a file grown beyond the supported limit without modifying it',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-restore-bound-'));
    try{
      const target=path.join(root,'a.ts'),size=10*1024*1024+1;
      await fs.writeFile(target,Buffer.alloc(size,65));
      await assert.rejects(readRestoreCurrentFile(root,'a.ts'),/size limit/);
      await assert.rejects(restoreFile(root,'a.ts',undefined,'replacement'),/size limit/);
      assert.strictEqual((await fs.stat(target)).size,size);
    }finally{await fs.rm(root,{recursive:true,force:true});}
  });
});
