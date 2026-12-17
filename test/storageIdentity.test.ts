import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { BigIntStats } from 'fs';
import { assertStableStorageIdentity, sameStableStorageIdentity } from '../src/core/storageIdentity';
import { withExclusiveHistoryMaintenance } from '../src/core/historyMaintenanceLease';
import { compactStorage } from '../src/core/storageCompaction';

describe('storage filesystem identity',()=>{
 it('accepts full-width inode values and rejects missing identities',()=>{
  assert.doesNotThrow(()=>assertStableStorageIdentity({dev:1n,ino:62487444830540930n}));
  assert.throws(()=>assertStableStorageIdentity({dev:1n,ino:0n}),/stable storage identity/);
  assert.throws(()=>assertStableStorageIdentity({dev:-1n,ino:1n}),/stable storage identity/);
 });
 it('never equates missing or rounded identities',()=>{
  const a={dev:1n,ino:9007199254740992n},b={dev:1n,ino:9007199254740993n};
  assert.equal(Number(a.ino),Number(b.ino));assert.equal(sameStableStorageIdentity(a,b),false);
  assert.equal(sameStableStorageIdentity(a,{...a}),true);
  assert.equal(sameStableStorageIdentity({dev:1n,ino:0n},{dev:1n,ino:0n}),false);
 });
 it('rejects a zero-inode store before taking a lease or planning compaction',async()=>{
  const temp=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'parallax-identity-')));
  const root=path.join(temp,'store');await fs.mkdir(root);
  const filesystem=require('fs/promises') as typeof fs,original=filesystem.lstat;
  filesystem.lstat=(async(...args:unknown[])=>{
   const stat=await Reflect.apply(original,filesystem,args) as BigIntStats;
   if(args[0]===root&&typeof args[1]==='object'&&args[1]!==null&&
    (args[1] as {bigint?:boolean}).bigint)Object.defineProperty(stat,'ino',{value:0n});
   return stat;
  }) as typeof filesystem.lstat;
  try{
   await assert.rejects(withExclusiveHistoryMaintenance(root,'a'.repeat(64),async()=>undefined),/stable storage identity/);
   await assert.rejects(compactStorage({directory:root,workspaceId:'a'.repeat(64),patterns:[],rootPrefixes:[]},
    path.join(temp,'copy')),/stable storage identity/);
   assert.deepEqual(await fs.readdir(root),[]);
  }finally{filesystem.lstat=original;await fs.rm(temp,{recursive:true,force:true});}
 });
});
