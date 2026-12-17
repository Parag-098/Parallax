import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { hashContent } from '../src/core/content';
import { WindowsWorkspaceRestore } from '../src/core/windowsWorkspaceRestore';
import { windowsWorkspaceRestoreSource } from '../src/core/windowsWorkspaceRestoreSource';

describe('Windows workspace restore',()=>{
 it('creates, replaces and deletes with verified endpoints and no-clobber staging',async function(){
  if(process.platform!=='win32')this.skip();
  this.timeout(120000);
  const base=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-workspace-restore-'));
  const root=path.join(base,'workspace');await fs.mkdir(root);
  const restore=await WindowsWorkspaceRestore.open(await fs.realpath(root));
  const stage='nested/.restore-tmp';
  try{
   assert.equal(await restore.read('nested/file.txt'),undefined);
   await restore.apply('nested/file.txt',stage,undefined,'');
   assert.equal(await restore.read('nested/file.txt'),'');
   await restore.apply('nested/file.txt',stage,hashContent(''),'first\r\n');
   assert.equal(await restore.read('nested/file.txt'),'first\r\n');
   await assert.rejects(restore.apply('nested/file.txt',stage,hashContent('wrong'),'bad'),/refused/);
   assert.equal(await restore.read('nested/file.txt'),'first\r\n');
   await fs.writeFile(path.join(root,'nested','.restore-tmp'),'unrelated');
   await assert.rejects(restore.apply('nested/file.txt',stage,hashContent('first\r\n'),'second'),/refused/);
   assert.equal(await fs.readFile(path.join(root,'nested','.restore-tmp'),'utf8'),'unrelated');
   await fs.unlink(path.join(root,'nested','.restore-tmp'));
   await restore.apply('nested/file.txt',stage,hashContent('first\r\n'),undefined);
   assert.equal(await restore.read('nested/file.txt'),undefined);
   assert.deepEqual(await fs.readdir(path.join(root,'nested')),[]);
   // FILE_RENAME_INFORMATION requires its full structure size even for a
   // single-character destination.
   await fs.writeFile(path.join(root,'a'),'old a');await fs.writeFile(path.join(root,'b'),'old b');
   await restore.apply('a','.stage-a',hashContent('old a'),'new a');
   await restore.apply('b','.stage-b',hashContent('old b'),'new b');
   assert.equal(await restore.read('a'),'new a');assert.equal(await restore.read('b'),'new b');
  }finally{restore.dispose();await fs.rm(base,{recursive:true,force:true});}
 });
 it('refuses reparse parents and only removes verified backup contents',async function(){
  if(process.platform!=='win32')this.skip();
  this.timeout(120000);
  const base=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-workspace-restore-'));
  const root=path.join(base,'workspace'),outside=path.join(base,'outside');
  await fs.mkdir(root);await fs.mkdir(outside);await fs.writeFile(path.join(outside,'file.txt'),'outside');
  await fs.symlink(outside,path.join(root,'linked'),'junction');
  const restore=await WindowsWorkspaceRestore.open(await fs.realpath(root));
  try{
   await assert.rejects(restore.read('linked/file.txt'),/symlink or reparse/);
   await assert.rejects(restore.apply('linked/file.txt','linked/.tmp',hashContent('outside'),'changed'),/refused/);
   assert.equal(await fs.readFile(path.join(outside,'file.txt'),'utf8'),'outside');
   await fs.writeFile(path.join(root,'large'),'');
   await fs.truncate(path.join(root,'large'),10*1024*1024+1);
   await assert.rejects(restore.read('large'),/size limit/);
   const backup=path.join(root,'.tmp.original');await fs.mkdir(backup);
   await fs.writeFile(path.join(backup,'file'),'original');await fs.writeFile(path.join(backup,'other'),'keep');
   await assert.rejects(restore.removeBackup('.tmp',[hashContent('original')]),/refused/);
   assert.equal(await fs.readFile(path.join(backup,'file'),'utf8'),'original');
   await fs.unlink(path.join(backup,'other'));
   await assert.rejects(restore.removeBackup('.tmp',[hashContent('wrong')]),/refused/);
   await restore.removeBackup('.tmp',[hashContent('original')]);
   await assert.rejects(fs.stat(backup),{code:'ENOENT'});
   await fs.mkdir(backup);
   assert.deepEqual(await restore.inspectBackup('.tmp'),{original:undefined,newContent:undefined});
   await restore.removeBackup('.tmp',[]);
   await assert.rejects(fs.stat(backup),{code:'ENOENT'});
   // Interrupted after creating the backup directory but before writing its first entry.
   await fs.mkdir(backup);
   await assert.rejects(restore.apply('recovered.txt','.tmp',undefined,'value',
    {allowedBackupHashes:[hashContent('different')]}),/refused/);
   assert.deepEqual(await fs.readdir(backup),[]);
   await restore.apply('recovered.txt','.tmp',undefined,'value',
    {allowedBackupHashes:[hashContent('value')]});
   assert.equal(await restore.read('recovered.txt'),'value');
   assert.deepEqual(await restore.inspectBackup('.tmp'),{original:undefined,newContent:undefined});
   await restore.removeBackup('.tmp',[]);
  }finally{restore.dispose();await fs.rm(base,{recursive:true,force:true});}
 });
 it('recovers an absent target without clobbering retained endpoints',async function(){
  if(process.platform!=='win32')this.skip();
  this.timeout(120000);
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-workspace-recovery-'));
  const restore=await WindowsWorkspaceRestore.open(await fs.realpath(root));
  try{
   await fs.writeFile(path.join(root,'.tmp'),'new value');
   await fs.mkdir(path.join(root,'.tmp.original'));
   await fs.writeFile(path.join(root,'.tmp.original','file'),'old value');
   assert.deepEqual(await restore.inspectBackup('.tmp'),{original:'old value',newContent:undefined});
   await assert.rejects(restore.apply('file.txt','.tmp',undefined,'new value',
    {allowedBackupHashes:[hashContent('wrong')]}),/refused/);
   await restore.apply('file.txt','.tmp',undefined,'new value',
    {allowedBackupHashes:[hashContent('old value'),hashContent('new value')]});
   assert.equal(await restore.read('file.txt'),'new value');
   assert.equal(await restore.read('.tmp'),'new value');
   assert.deepEqual(await restore.inspectBackup('.tmp'),{original:'old value',newContent:undefined});
   await restore.removeBackup('.tmp',[hashContent('old value')]);
   await restore.removeArtifact('.tmp',hashContent('new value'));
   assert.equal(await restore.inspectBackup('.tmp'),undefined);
  }finally{restore.dispose();await fs.rm(root,{recursive:true,force:true});}
 });
 it('does not traverse a concurrently swapped parent or accept a replaced root',async function(){
  if(process.platform!=='win32')this.skip();
  this.timeout(120000);
  const base=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-workspace-race-'));
  const root=path.join(base,'workspace'),outside=path.join(base,'outside');
  const parent=path.join(root,'parent'),held=path.join(root,'held');
  await fs.mkdir(root);await fs.mkdir(outside);await fs.mkdir(parent);
  await fs.writeFile(path.join(parent,'file'),'inside');await fs.writeFile(path.join(outside,'file'),'outside');
  const restore=await WindowsWorkspaceRestore.open(await fs.realpath(root));
  let stop=false;
  const swapper=(async()=>{
   while(!stop){
    let moved=false,linked=false;
    try{
     await fs.rename(parent,held);moved=true;
     await fs.symlink(outside,parent,'junction');linked=true;
     await new Promise(resolve=>setTimeout(resolve,2));
    }catch{/* Pinned directories cannot be renamed. */}
    finally{
     if(linked)await fs.unlink(parent).catch(()=>undefined);
     if(moved)await fs.rename(held,parent).catch(()=>undefined);
    }
   }
  })();
  try{
   for(let index=0;index<30;index++){
    try{assert.notEqual(await restore.read('parent/file'),'outside');}catch(error){
     if(!(error instanceof Error)||!error.message.includes('refused'))throw error;
    }
    await restore.removeArtifact('parent/file',hashContent('outside')).catch(()=>undefined);
   }
  }finally{stop=true;await swapper;}
  try{
   assert.equal(await fs.readFile(path.join(outside,'file'),'utf8'),'outside');
   await fs.rename(root,root+'-old');await fs.mkdir(root);
   await assert.rejects(restore.read('file'),/refused/);
   await fs.rmdir(root);await fs.rename(root+'-old',root);
  }finally{restore.dispose();await fs.rm(base,{recursive:true,force:true});}
 });
 it('refuses an in-place junction conversion after pinning the parent',async function(){
  if(process.platform!=='win32')this.skip();
  this.timeout(120000);
  const base=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-workspace-reparse-'));
  const root=path.join(base,'workspace'),parent=path.join(root,'parent'),outside=path.join(base,'outside');
  await fs.mkdir(root);await fs.mkdir(parent);await fs.mkdir(outside);await fs.writeFile(path.join(outside,'file'),'outside');
  const stat=await fs.stat(root,{bigint:true});
  const probe=`using System;using System.Text;using System.Runtime.InteropServices;using Microsoft.Win32.SafeHandles;
public static class ReparseProbe {
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern SafeFileHandle CreateFileW(string p,uint a,uint s,IntPtr sec,uint c,uint f,IntPtr t);
 [DllImport("kernel32.dll",SetLastError=true)] static extern bool DeviceIoControl(SafeFileHandle h,uint c,byte[] b,uint n,IntPtr o,uint z,out uint ret,IntPtr overlapped);
 public static bool Convert(string parent,string outside) {
  using(var h=CreateFileW(parent,0x40000000,3,IntPtr.Zero,3,0x02200000,IntPtr.Zero)){
   if(h.IsInvalid)return false;
   byte[] sub=Encoding.Unicode.GetBytes(@"\\??\\"+outside),print=Encoding.Unicode.GetBytes(outside);
   byte[] data=new byte[16+sub.Length+2+print.Length+2];
   Array.Copy(BitConverter.GetBytes(0xA0000003u),0,data,0,4);Array.Copy(BitConverter.GetBytes((ushort)(data.Length-8)),0,data,4,2);
   Array.Copy(BitConverter.GetBytes((ushort)sub.Length),0,data,10,2);Array.Copy(BitConverter.GetBytes((ushort)(sub.Length+2)),0,data,12,2);
   Array.Copy(BitConverter.GetBytes((ushort)print.Length),0,data,14,2);Array.Copy(sub,0,data,16,sub.Length);Array.Copy(print,0,data,18+sub.Length,print.Length);
   uint ret;return DeviceIoControl(h,0x900A4,data,(uint)data.Length,IntPtr.Zero,0,out ret,IntPtr.Zero);
  }
 }
}`;
  const script=["$ErrorActionPreference='Stop'","Add-Type -TypeDefinition @'",windowsWorkspaceRestoreSource,"'@",
   "Add-Type -TypeDefinition @'",probe,"'@",
   "$s=[ParallaxWorkspaceRestore]::new($env:ROOT,$env:DEV,$env:INO,'parent/file',$false)",
   "try { if(![ReparseProbe]::Convert($env:PARENT,$env:OUTSIDE)){'conversion-unavailable';exit 0}",
   "try {$s.Apply('file',$env:HASH,[Text.Encoding]::UTF8.GetBytes('changed'),'.tmp','.tmp.original',@());'escaped'}catch{'refused'}",
   "} finally {$s.Dispose()}"].join('\n');
  const scriptPath=path.join(base,'probe.ps1');await fs.writeFile(scriptPath,'\ufeff'+script);
  try{
   const result=await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-File',scriptPath],
    {windowsHide:true,timeout:30000,env:{...process.env,ROOT:root,DEV:String(stat.dev),INO:String(stat.ino),
     PARENT:parent,OUTSIDE:outside,HASH:hashContent('outside')}});
   if(result.stdout.includes('conversion-unavailable'))this.skip();
   assert.equal(result.stdout.trim(),'refused');
   assert.equal(await fs.readFile(path.join(outside,'file'),'utf8'),'outside');
   assert.deepEqual(await fs.readdir(outside),['file']);
  }finally{await fs.rm(base,{recursive:true,force:true});}
 });
});
