import { ChildProcess, spawn } from 'child_process';
import * as fs from 'fs/promises';
import * as path from 'path';
import { deflateRawSync } from 'zlib';
import { decodeUtf8Text, isSupportedText } from './content';
import { assertSafeRestorePath } from './pathSafety';
import { windowsWorkspaceRestoreSource } from './windowsWorkspaceRestoreSource';

const MAX_BYTES=10*1024*1024;
const MAX_LINE=28*1024*1024+8192;
const encode=(value:string)=>Buffer.from(value,'utf8').toString('base64');
const validHash=(value:string)=>/^[a-f0-9]{64}$/.test(value);

/** A local NTFS restore controller. Keep one instance for a batch and dispose it in finally. */
export class WindowsWorkspaceRestore {
 private child:ChildProcess;
 private ready:Promise<void>;
 private readyResolve!:()=>void;
 private readyReject!:(error:Error)=>void;
 private pending?:{resolve:(value:string)=>void;reject:(error:Error)=>void};
 private timer?:NodeJS.Timeout;
 private output='';
 private started=false;
 private closed=false;
 private busy=false;
 private constructor(private readonly root:string,private readonly dev:string,private readonly ino:string){
  const script=`$ErrorActionPreference='Stop'
try {
 Add-Type -TypeDefinition @'
${windowsWorkspaceRestoreSource}
'@ | Out-Null
 [Console]::Out.WriteLine('READY');[Console]::Out.Flush()
 $decode={param($s) [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($s))}
 while(($line=[Console]::In.ReadLine()) -ne $null){
  try {
   if($line.Length -gt 14688300){throw 'Request too large'}
   $f=$line.Split([char]124);if($f.Length -ne 9){throw 'Invalid request'}
   $root=& $decode $f[1];$relative=& $decode $f[4];$stage=& $decode $f[5]
   $name=$relative.Split('/')[-1];$stageName=$stage.Split('/')[-1]
   $expected=$f[6]
   $desired=$null;if($f[7] -ne '~'){$desired=[Convert]::FromBase64String($f[7])}
   $allowed=@();if($f[8] -ne ''){$allowed=$f[8].Split(',')}
   $create=($f[0] -eq 'apply' -and $null -ne $desired)
   $session=[ParallaxWorkspaceRestore]::new($root,$f[2],$f[3],$relative,$create)
   try {
    $result=''
    switch($f[0]){
     'read' {$bytes=$session.ReadFile($name);if($null -eq $bytes){$result='~'}else{$result=[Convert]::ToBase64String($bytes)}}
     'apply' {$session.Apply($name,$expected,$desired,$stageName,$stageName+'.original',$allowed)}
     'remove' {$session.Remove($name,$expected)}
     'backup' {$session.RemoveBackup($stageName,$allowed)}
     'inspect' {$result=$session.InspectBackup($stageName)}
     default {throw 'Unknown operation'}
    }
   } finally {$session.Dispose()}
   [Console]::Out.WriteLine('OK|'+$result)
  } catch {
   $ex=$_.Exception;$recovery=$false;$reason='refused';$phase='unknown';$native='unknown'
   while($null -ne $ex){if($ex.Message.StartsWith('Recovery required:')){$recovery=$true;$phase=switch($ex.Message){'Recovery required: original retained at backup'{'original'}'Recovery required: staging cleanup failed'{'staging'}'Recovery required: backup directory retained'{'directory'}'Recovery required: workspace changed before cleanup failed'{'published'}'Recovery required: publication completed but cleanup failed'{'published'}default{'unknown'}}};if($ex -is [System.ComponentModel.Win32Exception]){$native=[string]$ex.NativeErrorCode;$reason=if($ex.NativeErrorCode -in @(681,4395)){'reparse'}else{'native-'+$ex.NativeErrorCode}};if($ex -is [System.IO.InvalidDataException] -and $ex.Message -in @('Unsupported workspace file','Workspace file exceeds its size limit','Workspace file changed','Workspace file appeared','Workspace file disappeared','Workspace root changed','Reparse, hardlink or unsupported entry','Workspace parent missing','Invalid restore endpoints')){$reason=$ex.Message};$ex=$ex.InnerException}
   if($recovery){[Console]::Out.WriteLine('ERR|recovery|'+$phase+'|'+$native)}else{[Console]::Out.WriteLine('ERR|refused|'+$reason)}
  }
  [Console]::Out.Flush()
 }
} catch {exit 125}`;
  const compressed=deflateRawSync(Buffer.from(script,'utf16le')).toString('base64');
  const bootstrap=`$m=[IO.MemoryStream]::new([Convert]::FromBase64String('${compressed}'));$d=[IO.Compression.DeflateStream]::new($m,[IO.Compression.CompressionMode]::Decompress);$r=[IO.StreamReader]::new($d,[Text.Encoding]::Unicode);Invoke-Expression $r.ReadToEnd()`;
  const command=Buffer.from(bootstrap,'utf16le').toString('base64');
  const systemRoot=process.env.SystemRoot??'C:\\Windows';
  if(command.length>28000||!/^[a-z]:\\/i.test(systemRoot))throw new Error('Invalid Windows restore controller');
  this.ready=new Promise((resolve,reject)=>{this.readyResolve=resolve;this.readyReject=reject;});
  void this.ready.catch(()=>undefined);
  this.child=spawn(path.win32.join(systemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
   ['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',command],{windowsHide:true,shell:false,stdio:['pipe','pipe','ignore']});
  this.arm(30000);
  this.child.stdout?.on('data',(chunk:Buffer)=>this.receive(chunk));
  this.child.stdin?.on('error',()=>this.fail());
  this.child.on('error',()=>this.fail());
  this.child.on('close',()=>this.fail());
 }
 static async open(canonicalRoot:string):Promise<WindowsWorkspaceRestore>{
  if(process.platform!=='win32'||! /^[a-z]:\\/i.test(canonicalRoot))throw new Error('Local Windows workspace required');
  const root=await fs.realpath(canonicalRoot);
  if(path.win32.resolve(root).toLowerCase()!==path.win32.resolve(canonicalRoot).toLowerCase())throw new Error('Canonical workspace required');
  const stat=await fs.stat(root,{bigint:true});
  if(!stat.isDirectory())throw new Error('Workspace directory required');
  return new WindowsWorkspaceRestore(root,String(stat.dev),String(stat.ino));
 }
 private arm(ms:number):void {
  if(this.timer)clearTimeout(this.timer);
  this.timer=setTimeout(()=>this.fail(),ms);this.timer.unref();
 }
 private fail():void {
  if(this.closed)return;
  this.closed=true;if(this.timer)clearTimeout(this.timer);
  const error=new Error('Windows restore controller stopped; inspect the restore journal before retrying');
  if(!this.started)this.readyReject(error);
  this.pending?.reject(error);this.pending=undefined;
  try{this.child.kill();}catch{/* Already stopped. */}
 }
 private receive(chunk:Buffer):void {
  this.output+=chunk.toString('utf8');
  if(this.output.length>MAX_LINE){this.fail();return;}
  let index:number;
  while((index=this.output.indexOf('\n'))>=0){
   const line=this.output.slice(0,index).replace(/\r$/,'');this.output=this.output.slice(index+1);
   if(!this.started&&line==='READY'){this.started=true;this.readyResolve();this.arm(120000);continue;}
   const pending=this.pending;if(!pending){this.fail();return;}
   this.pending=undefined;this.arm(120000);
   if(/^ERR\|recovery\|(original|staging|directory|published|unknown)\|(?:\d+|unknown)$/.test(line))pending.reject(new Error('Workspace restore recovery required ('+line.split('|').slice(2).join(', ')+'); inspect the journal and backup'));
   else if(line.startsWith('ERR|refused|')){
    const reason=line.slice(12);
    pending.reject(new Error('Workspace restore refused: '+(reason==='reparse'?'symlink or reparse point':reason)));
   }
   else if(line.startsWith('OK|'))pending.resolve(line.slice(3));
   else {pending.reject(new Error('Invalid Windows restore response'));this.fail();return;}
  }
 }
 private async request(op:'read'|'apply'|'remove'|'backup'|'inspect',relative:string,stage=relative,expected?:string,
  desired?:Buffer,allowed:readonly (string|undefined)[]=[]):Promise<string>{
  const hashes=allowed.filter((hash):hash is string=>hash!==undefined);
  assertSafeRestorePath(relative,'win32');assertSafeRestorePath(stage,'win32');
  if(path.posix.dirname(relative)!==path.posix.dirname(stage)||relative.length>32760||stage.length>32760||
   expected!==undefined&&!validHash(expected)||allowed.length>4||hashes.some(hash=>!validHash(hash))||
   desired!==undefined&&(!isSupportedText(desired)||desired.length>MAX_BYTES))throw new Error('Invalid Windows restore request');
  if(this.busy)throw new Error('Windows restore requests must be sequential');
  this.busy=true;
  try{
   await this.ready;
   if(this.closed||!this.child.stdin?.writable)throw new Error('Windows restore controller is closed');
   const fields=[op,encode(this.root),this.dev,this.ino,encode(relative),encode(stage),expected??'~',
    desired===undefined?'~':desired.toString('base64'),hashes.join(',')];
   return await new Promise<string>((resolve,reject)=>{
    this.pending={resolve,reject};this.arm(60000);
    try{this.child.stdin!.write(fields.join('|')+'\n',error=>{if(error)this.fail();});}catch{this.fail();}
   });
  }finally{this.busy=false;}
 }
 async read(relative:string):Promise<string|undefined>{
  const result=await this.request('read',relative);
  if(result==='~')return undefined;
  const bytes=Buffer.from(result,'base64');
  if(!isSupportedText(bytes))throw new Error('Unsupported workspace text');
  return decodeUtf8Text(bytes);
 }
 async apply(relative:string,temporaryRelative:string,expected:string|undefined,desired:string|undefined,
  options:{allowedBackupHashes?:readonly (string|undefined)[]}={}):Promise<void>{
  if(relative.toLowerCase()===temporaryRelative.toLowerCase())throw new Error('Invalid restore staging path');
  await this.request('apply',relative,temporaryRelative,expected,desired===undefined?undefined:Buffer.from(desired,'utf8'),options.allowedBackupHashes);
 }
 async removeArtifact(relative:string,expected:string):Promise<void>{
  await this.request('remove',relative,relative,expected);
 }
 async inspectBackup(temporaryRelative:string):Promise<{original?:string;newContent?:string}|undefined>{
  const result=await this.request('inspect',temporaryRelative);
  if(result==='~')return undefined;
  const parts=result.split('|');if(parts.length!==2)throw new Error('Invalid Windows backup response');
  const decode=(value:string):string|undefined=>{
   if(value==='~')return undefined;
   const bytes=Buffer.from(value,'base64');if(!isSupportedText(bytes))throw new Error('Unsupported workspace backup text');
   return decodeUtf8Text(bytes);
  };
  return {original:decode(parts[0]!),newContent:decode(parts[1]!)};
 }
 async removeBackup(temporaryRelative:string,allowed:readonly (string|undefined)[]):Promise<void>{
  await this.request('backup',temporaryRelative,temporaryRelative,undefined,undefined,allowed);
 }
 dispose():void {this.fail();}
}
