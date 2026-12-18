import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { createHash } from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { WindowsMaintenanceSession } from '../src/core/windowsMaintenanceNative';
const run=promisify(execFile);
async function fileIdentity(file:string){
 const info=await fs.lstat(file,{bigint:true});return {dev:String(info.dev),ino:String(info.ino)};
}

describe('Windows native maintenance primitives',()=>{
 it('uses pinned NTFS directories and no-clobber, verified file operations',async function(){
  if(process.platform!=='win32')this.skip();
  this.timeout(120000);
   const root=await fs.realpath(await fs.mkdtemp(path.join(os.homedir(),'.parallax-native-maint-')));
  const info=await fs.stat(root,{bigint:true}),identity={dev:String(info.dev),ino:String(info.ino)};
  const session=new WindowsMaintenanceSession();
  try{
   const child=await session.mkdir(root,identity,'private folder é');
   const dir=path.join(root,'private folder é'),childInfo=await fs.stat(dir,{bigint:true});
   assert.deepEqual(child,{dev:String(childInfo.dev),ino:String(childInfo.ino)});
   const guard=await session.pin(dir,child);
   try{
    await assert.rejects(fs.rename(dir,dir+'-moved'));
    const pinnedBytes=Buffer.from('pinned');
    await session.publish(dir,child,'.pending-pinned','pinned-target',pinnedBytes);
    assert.deepEqual(await fs.readFile(path.join(dir,'pinned-target')),pinnedBytes);
    await session.deleteVerified(dir,child,'pinned-target',createHash('sha256').update(pinnedBytes).digest('hex'),pinnedBytes.length,
     await fileIdentity(path.join(dir,'pinned-target')));
    await fs.mkdir(path.join(dir,'child'));
    await fs.rmdir(path.join(dir,'child'));
    const nativeChild=await session.mkdir(dir,child,'native-child');
    assert.ok(nativeChild.ino!=='0');
    const nestedGuard=await session.pin(path.join(dir,'native-child'),nativeChild);
    await nestedGuard.dispose();
   }finally{await guard.dispose();}
   await fs.rename(dir,dir+'-moved');await fs.rename(dir+'-moved',dir);
   const unsafe=await session.mkdir(root,identity,'unsafe');
   const protectedChild=await session.mkdir(path.join(root,'unsafe'),unsafe,'protected-child');
   await session.publish(path.join(root,'unsafe','protected-child'),protectedChild,'.pending','retained',Buffer.from('keep'));
   await run('icacls.exe',[path.join(root,'unsafe'),'/grant','*S-1-1-0:(OI)(CI)M'],{windowsHide:true,timeout:30000});
   await assert.rejects(session.pin(path.join(root,'unsafe'),unsafe),/refused/);
   await assert.rejects(session.pin(path.join(root,'unsafe','protected-child'),protectedChild),/refused/);
   await assert.rejects(session.mkdir(path.join(root,'unsafe'),unsafe,'refused'),/refused/);
   await assert.rejects(session.publish(path.join(root,'unsafe'),unsafe,'.pending','refused',Buffer.from('x')),/refused/);
   await assert.rejects(session.deleteVerified(path.join(root,'unsafe','protected-child'),protectedChild,'retained',createHash('sha256').update('keep').digest('hex'),4,
    await fileIdentity(path.join(root,'unsafe','protected-child','retained'))),/refused/);
   assert.equal(await fs.readFile(path.join(root,'unsafe','protected-child','retained'),'utf8'),'keep');
   await assert.rejects(session.mkdir(root,identity,'private folder é'),/refused/);
   await assert.rejects(session.mkdir(root,identity,'../escape'),/Invalid/);
   await assert.rejects(session.mkdir(root,{...identity,ino:'1'},'nope'),/refused/);
   const bytes=Buffer.from('private content'),hash=createHash('sha256').update(bytes).digest('hex');
   await session.publish(dir,child,'.pending-1','target',bytes);
   await assert.rejects(session.publish(dir,child,'.pending-2','target',Buffer.from('replacement')),/refused/);
   await assert.rejects(fs.stat(path.join(dir,'.pending-2')),{code:'ENOENT'});
   assert.deepEqual(await fs.readFile(path.join(dir,'target')),bytes);
   await fs.writeFile(path.join(dir,'.pending-existing'),'keep');
   await assert.rejects(session.publish(dir,child,'.pending-existing','another',bytes),/refused/);
   assert.equal(await fs.readFile(path.join(dir,'.pending-existing'),'utf8'),'keep');
   const targetIdentity=await fileIdentity(path.join(dir,'target'));
   await assert.rejects(session.deleteVerified(dir,child,'target','0'.repeat(64),bytes.length,targetIdentity),/refused/);
   await fs.rename(path.join(dir,'target'),path.join(dir,'original-target'));
   await session.publish(dir,child,'.pending-replacement','target',bytes);
   await assert.rejects(session.deleteVerified(dir,child,'target',hash,bytes.length,targetIdentity),/refused/);
   assert.deepEqual(await fs.readFile(path.join(dir,'target')),bytes);
   await session.deleteVerified(dir,child,'target',hash,bytes.length,await fileIdentity(path.join(dir,'target')));
   await assert.rejects(fs.stat(path.join(dir,'target')),{code:'ENOENT'});
   const outside=path.join(root,'outside'),junction=path.join(root,'junction');await fs.mkdir(outside);
   await fs.symlink(outside,junction,'junction');
   try{
    const outsideInfo=await fs.stat(outside,{bigint:true});
    await assert.rejects(session.publish(junction,{dev:String(outsideInfo.dev),ino:String(outsideInfo.ino)},'.pending','escaped',bytes),/refused/);
    await assert.rejects(fs.stat(path.join(outside,'escaped')),{code:'ENOENT'});
   }finally{await fs.unlink(junction);}
  }finally{
   session.dispose();await fs.rm(root,{recursive:true,force:true});
  }
 });
});
