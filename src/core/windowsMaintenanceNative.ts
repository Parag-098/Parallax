import { ChildProcess, spawn } from 'child_process';
import * as path from 'path';
import { deflateRawSync } from 'zlib';
import { randomUUID } from 'crypto';
import { windowsMaintenanceNativeSource } from './windowsMaintenanceNativeSource';

export type WindowsDirectoryIdentity={dev:string;ino:string};
const MAX_BYTES=32*1024*1024, START_TIMEOUT=30_000, REQUEST_TIMEOUT=60_000, IDLE_TIMEOUT=120_000;
const encode=(value:string)=>Buffer.from(value,'utf8').toString('base64');
const safeDirectoryName=(name:string)=>name.length>0&&name.length<=255&&name!=='.'&&name!=='..'&&
 !/[\x00-\x1f\\/:*?"<>|]/.test(name)&&!/[. ]$/.test(name)&&
 !/^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(name);

/** A bounded, sequential controller. Dispose it in the maintenance operation's finally block. */
export class WindowsMaintenanceSession {
 private readonly child:ChildProcess;
 private readonly ready:Promise<void>;
 private readyResolve!:()=>void;
 private readyReject!:(error:Error)=>void;
 private pending?:{resolve:(value:string)=>void;reject:(error:Error)=>void};
 private timer?:NodeJS.Timeout;
 private output='';
 private started=false;
 private closed=false;
 private busy=false;

 constructor(){
  if(process.platform!=='win32')throw new Error('Windows maintenance requires Windows');
  const script=`$ErrorActionPreference='Stop'
try {
 Add-Type -TypeDefinition @'
${windowsMaintenanceNativeSource}
'@ | Out-Null
 [Console]::Out.WriteLine('PARALLAX_NATIVE_READY');[Console]::Out.Flush()
 $guards=@{}
 while(($line=[Console]::In.ReadLine()) -ne $null){
  try {
   if($line.Length -gt 44741000){throw 'Request exceeds limit'}
   $f=$line.Split([char]124);if($f.Length -ne 9){throw 'Invalid request'}
   $decode={param($s) [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($s))}
   $directory=& $decode $f[1];$name=& $decode $f[4];$destination=& $decode $f[5];$result=''
   if($f[0] -eq 'pin') {
    if($guards.Count -ge 64 -or $guards.ContainsKey($name)){throw 'Guard limit exceeded'}
    $guards.Add($name,[ParallaxWindowsMaintenance]::new($directory,$f[2],$f[3],$true))
   } elseif($f[0] -eq 'unpin') {
    if(!$guards.ContainsKey($name)){throw 'Unknown guard'}
    $guards[$name].Dispose();$guards.Remove($name)
   } else {
    $session=[ParallaxWindowsMaintenance]::new($directory,$f[2],$f[3])
    try {
     switch($f[0]) {
      'mkdir' {$result=$session.MakeDirectory($name)}
      'publish' {$bytes=[Convert]::FromBase64String($f[8]);$session.Publish($name,$destination,$bytes)}
      'delete' {$session.DeleteVerified($name,$f[6],[int]::Parse($f[7]),$destination)}
      default {throw 'Unknown request'}
     }
    } finally {$session.Dispose()}
   }
   [Console]::Out.WriteLine('PARALLAX_NATIVE_RESULT|OK|'+$result)
  } catch {[Console]::Out.WriteLine('PARALLAX_NATIVE_RESULT|ERR|')}
  [Console]::Out.Flush()
 }
} catch {exit 125}`;
  const compressed=deflateRawSync(Buffer.from(script,'utf16le')).toString('base64');
  const bootstrap=`$m=[IO.MemoryStream]::new([Convert]::FromBase64String('${compressed}'));$d=[IO.Compression.DeflateStream]::new($m,[IO.Compression.CompressionMode]::Decompress);$r=[IO.StreamReader]::new($d,[Text.Encoding]::Unicode);Invoke-Expression $r.ReadToEnd()`;
  const command=Buffer.from(bootstrap,'utf16le').toString('base64');
  if(command.length>28000)throw new Error('Windows maintenance controller exceeds command limit');
  const systemRoot=process.env.SystemRoot??'C:\\Windows';
  if(!/^[a-z]:\\/i.test(systemRoot))throw new Error('Invalid Windows system directory');
  this.ready=new Promise((resolve,reject)=>{this.readyResolve=resolve;this.readyReject=reject;});
  void this.ready.catch(()=>undefined);
  this.child=spawn(path.win32.join(systemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
   ['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',command],{shell:false,windowsHide:true,stdio:['pipe','pipe','ignore']});
  this.arm(START_TIMEOUT);
  this.child.stdout?.on('data',(chunk:Buffer)=>this.receive(chunk));
  this.child.stdin?.on('error',()=>this.fail());
  this.child.on('error',()=>this.fail());
  this.child.on('close',()=>this.fail());
 }
 private arm(ms:number){
  if(this.timer)clearTimeout(this.timer);
  this.timer=setTimeout(()=>this.fail(),ms);this.timer.unref();
 }
 private fail(){
  if(this.closed)return;
  this.closed=true;if(this.timer)clearTimeout(this.timer);
  const error=new Error('Windows maintenance controller stopped or timed out');
  if(!this.started)this.readyReject(error);
  this.pending?.reject(error);this.pending=undefined;
  try{this.child.kill();}catch{/* Already stopped. */}
 }
 private receive(chunk:Buffer){
  this.output+=chunk.toString('utf8');
  if(this.output.length>4096){this.fail();return;}
  let newline:number;
  while((newline=this.output.indexOf('\n'))>=0){
   const line=this.output.slice(0,newline).replace(/\r$/,'');this.output=this.output.slice(newline+1);
   if(!this.started&&line==='PARALLAX_NATIVE_READY'){
    this.started=true;this.readyResolve();this.arm(IDLE_TIMEOUT);continue;
   }
   const match=/^PARALLAX_NATIVE_RESULT\|(OK|ERR)\|([0-9,]*)$/.exec(line),pending=this.pending;
   if(!match||!pending){this.fail();return;}
   this.pending=undefined;this.arm(IDLE_TIMEOUT);
   if(match[1]==='ERR')pending.reject(new Error('Windows maintenance operation refused'));
   else pending.resolve(match[2]!);
  }
 }
 private async request(operation:'mkdir'|'publish'|'delete'|'pin'|'unpin',directory:string,identity:WindowsDirectoryIdentity,
  name:string,destination='',hash='',size=0,bytes:Buffer=Buffer.alloc(0)):Promise<string>{
  if(!path.win32.isAbsolute(directory)||! /^[a-z]:\\/i.test(directory)||directory.length>32767||
   !/^\d{1,20}$/.test(identity.dev)||!/^\d{1,20}$/.test(identity.ino)||
   !(operation==='mkdir'?safeDirectoryName(name):/^[a-zA-Z0-9._-]{1,255}$/.test(name))||
   (operation==='delete'?!/^\d{1,20},\d{1,20}$/.test(destination):!!destination&&!/^[a-zA-Z0-9._-]{1,255}$/.test(destination))||
   !Number.isSafeInteger(size)||size<0||size>MAX_BYTES||bytes.length>MAX_BYTES||
   hash&&!/^[a-f0-9]{64}$/.test(hash))throw new Error('Invalid Windows maintenance request');
  if(this.busy)throw new Error('Windows maintenance requests must be sequential');
  this.busy=true;
  try{
   await this.ready;
   if(this.closed||!this.child.stdin?.writable)throw new Error('Windows maintenance controller is closed');
   const fields=[operation,encode(directory),identity.dev,identity.ino,encode(name),encode(destination),hash,String(size),bytes.toString('base64')];
   return await new Promise<string>((resolve,reject)=>{
    this.pending={resolve,reject};this.arm(REQUEST_TIMEOUT);
    try{this.child.stdin!.write(fields.join('|')+'\n',error=>{if(error)this.fail();});}catch{this.fail();}
   });
  }finally{this.busy=false;}
 }
 async mkdir(directory:string,identity:WindowsDirectoryIdentity,name:string):Promise<WindowsDirectoryIdentity>{
  const result=await this.request('mkdir',directory,identity,name),match=/^(\d{1,20}),(\d{1,20})$/.exec(result);
  if(!match)throw new Error('Invalid Windows directory identity');
  return {dev:match[1]!,ino:match[2]!};
 }
 async publish(directory:string,identity:WindowsDirectoryIdentity,temporary:string,name:string,bytes:Buffer):Promise<void>{
  await this.request('publish',directory,identity,temporary,name,'',0,bytes);
 }
 async deleteVerified(directory:string,identity:WindowsDirectoryIdentity,name:string,hash:string,size:number,
  fileIdentity:WindowsDirectoryIdentity):Promise<void>{
  await this.request('delete',directory,identity,name,fileIdentity.dev+','+fileIdentity.ino,hash,size);
 }
 /** Hold no-delete-share handles for this directory and every ancestor.
  * The directory and ancestors must have trusted-writer DACLs. Release after path-based lock operations.
  */
 async pin(directory:string,identity:WindowsDirectoryIdentity):Promise<{dispose:()=>Promise<void>}>{
  const token=randomUUID();await this.request('pin',directory,identity,token);let released=false;
  return {dispose:async()=>{if(released)return;released=true;await this.request('unpin',directory,identity,token);}};
 }
 dispose():void {this.fail();}
}
