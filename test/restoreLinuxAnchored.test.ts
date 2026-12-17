import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { hashContent } from '../src/core/content';
import { inspectLinuxRestoreArtifactCleanup, linuxRestoreStagePath, LinuxRestoreRecoveryError,
 readLinuxRestoreBackup, readRestoreFileLinuxAnchored, removeLinuxRestoreArtifact,
 removeLinuxRestoreBackup, restoreFileLinuxAnchored } from '../src/core/restoreLinuxAnchored';

(process.platform==='linux'?describe:describe.skip)('Linux anchored workspace restore',()=>{
 let root:string,outside:string;
 beforeEach(async()=>{
  root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'parallax-restore-root-')));
  outside=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'parallax-restore-outside-')));
 });
 afterEach(async()=>{await fs.rm(root,{recursive:true,force:true});await fs.rm(outside,{recursive:true,force:true});});
 const exists=async(file:string)=>fs.lstat(file).then(()=>true,()=>false);

 it('creates nested files, replaces exact content and deletes with no retained stage',async()=>{
  const tx=randomUUID(),relative='src/nested/a.txt';
  await restoreFileLinuxAnchored(root,relative,undefined,'first',tx);
  assert.equal(await readRestoreFileLinuxAnchored(root,relative),'first');
  await restoreFileLinuxAnchored(root,relative,hashContent('first'),'second',tx);
  assert.equal(await readRestoreFileLinuxAnchored(root,relative),'second');
  await restoreFileLinuxAnchored(root,relative,hashContent('second'),undefined,tx);
  assert.equal(await readRestoreFileLinuxAnchored(root,relative),undefined);
  assert.equal(await readLinuxRestoreBackup(root,relative,tx),undefined);
  await assert.rejects(restoreFileLinuxAnchored(root,'missing/file',hashContent('absent'),undefined,tx),/changed/);
 });
 it('rejects symlink roots and parents without writing through them',async()=>{
  const link=path.join(root,'linked');await fs.symlink(outside,link,'dir');
  await assert.rejects(restoreFileLinuxAnchored(root,'linked/escape',undefined,'unsafe'));
  await assert.rejects(restoreFileLinuxAnchored(link,'escape',undefined,'unsafe'),/canonical/);
  assert.equal(await exists(path.join(outside,'escape')),false);
 });
 it('detects a parent swap and never writes through the replacement symlink',async()=>{
  const parent=path.join(root,'src'),moved=path.join(root,'moved');
  await fs.mkdir(parent);await fs.writeFile(path.join(parent,'a'),'old');
  const raw=require('fs/promises') as {link:typeof fs.link};
  const link=raw.link;let swapped=false;
  raw.link=async(source,destination)=>{
   if(!swapped&&path.basename(String(destination))==='a'){
    swapped=true;await fs.rename(parent,moved);await fs.symlink(outside,parent,'dir');
   }
   return link(source,destination);
  };
  try{await assert.rejects(restoreFileLinuxAnchored(root,'src/a',hashContent('old'),'new'),LinuxRestoreRecoveryError);}
  finally{raw.link=link;}
  assert.equal(swapped,true);assert.equal(await exists(path.join(outside,'a')),false);
 });
 it('recovers a file swapped immediately before staging without deleting it',async()=>{
  const target=path.join(root,'a');await fs.writeFile(target,'old');
  const raw=require('fs/promises') as {rename:typeof fs.rename},rename=raw.rename;let swapped=false;
  raw.rename=async(source,destination)=>{
   if(!swapped&&path.basename(String(source))==='a'&&path.basename(String(destination))==='file'){
    swapped=true;await rename(target,target+'.saved');await fs.writeFile(target,'concurrent');
   }
   return rename(source,destination);
  };
  try{await assert.rejects(restoreFileLinuxAnchored(root,'a',hashContent('old'),'new'),/changed/);}
  finally{raw.rename=rename;}
  assert.equal(await fs.readFile(target,'utf8'),'concurrent');
  assert.equal(await fs.readFile(target+'.saved','utf8'),'old');
 });
 it('retains the original when a concurrent target prevents publication',async()=>{
  const target=path.join(root,'a'),tx=randomUUID();await fs.writeFile(target,'old');
  const raw=require('fs/promises') as {link:typeof fs.link},link=raw.link;let swapped=false;
  raw.link=async(source,destination)=>{
   if(!swapped&&path.basename(String(destination))==='a'){
    swapped=true;await fs.writeFile(target,'concurrent',{flag:'wx'});
   }
   return link(source,destination);
  };
  try{await assert.rejects(restoreFileLinuxAnchored(root,'a',hashContent('old'),'new',tx),LinuxRestoreRecoveryError);}
  finally{raw.link=link;}
  assert.equal(await fs.readFile(target,'utf8'),'concurrent');
  assert.equal((await readLinuxRestoreBackup(root,'a',tx))?.original,'old');
  await assert.rejects(removeLinuxRestoreBackup(root,'a',tx,[hashContent('new')]),/changed/);
  assert.equal((await readLinuxRestoreBackup(root,'a',tx))?.original,'old');
  await removeLinuxRestoreBackup(root,'a',tx,[hashContent('old'),hashContent('new')]);
 });
 it('reuses only reviewed backup endpoints and rejects unknown entries',async()=>{
  const tx=randomUUID(),stage=path.join(root,linuxRestoreStagePath('a',tx));
  await fs.mkdir(stage,{mode:0o700});await fs.writeFile(path.join(stage,'file'),'old');
  const allowed=[hashContent('old'),hashContent('new')];
  await restoreFileLinuxAnchored(root,'a',undefined,'old',tx,{allowedBackupHashes:allowed});
  assert.equal(await fs.readFile(path.join(root,'a'),'utf8'),'old');
  await fs.writeFile(path.join(stage,'unexpected'),'keep');
  await assert.rejects(readLinuxRestoreBackup(root,'a',tx),/Unexpected/);
  await assert.rejects(removeLinuxRestoreBackup(root,'a',tx,allowed),/Unexpected/);
  assert.equal(await fs.readFile(path.join(stage,'unexpected'),'utf8'),'keep');
  await fs.unlink(path.join(stage,'unexpected'));await removeLinuxRestoreBackup(root,'a',tx,allowed);
 });
 it('resumes reviewed temporary cleanup and refuses unreviewed data',async()=>{
  const artifact='temp.parallax-tmp',stage=path.join(root,artifact+'.cleanup');
  await fs.mkdir(stage,{mode:0o700});await fs.writeFile(path.join(stage,'file'),'old');
  assert.deepEqual(await inspectLinuxRestoreArtifactCleanup(root,artifact),{content:'old'});
  await assert.rejects(removeLinuxRestoreArtifact(root,artifact,[hashContent('new')]),LinuxRestoreRecoveryError);
  assert.equal(await fs.readFile(path.join(stage,'file'),'utf8'),'old');
  await removeLinuxRestoreArtifact(root,artifact,[hashContent('old')]);
  assert.equal(await inspectLinuxRestoreArtifactCleanup(root,artifact),undefined);
  await fs.writeFile(path.join(root,artifact),'new');
  await removeLinuxRestoreArtifact(root,artifact,[hashContent('new')]);
  assert.equal(await exists(path.join(root,artifact)),false);
 });
 it('rejects staging directories with unsafe permissions',async()=>{
  const tx=randomUUID(),stage=path.join(root,linuxRestoreStagePath('a',tx));
  await fs.mkdir(stage,{mode:0o700});await fs.chmod(stage,0o777);await fs.writeFile(path.join(stage,'file'),'old');
  await assert.rejects(readLinuxRestoreBackup(root,'a',tx),/Unsafe/);
  await assert.rejects(removeLinuxRestoreBackup(root,'a',tx,[hashContent('old')]),/Unsafe/);
  assert.equal(await fs.readFile(path.join(stage,'file'),'utf8'),'old');
 });
});
