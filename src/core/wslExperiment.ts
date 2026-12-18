import { ChildProcess, execFile, spawn } from 'child_process';
import { createHash, randomBytes } from 'crypto';
import * as fs from 'fs/promises';
import * as path from 'path';
import { deflateSync } from 'zlib';
import { LinuxExperimentConfiguration, LinuxExperimentInput, LinuxExperimentLimits,
 LinuxExperimentProvider, LinuxExperimentResult, parseLinuxExperimentOwnership } from './linuxExperiment';
import type { VerificationProfile } from './verificationExecution';

export interface WslExperimentConfiguration {
 /** Explicit opt-in. The named distribution must already have a delegated systemd user manager. */
 distribution:string;
 helperPath:string;
 limits:LinuxExperimentLimits;
}
const HASH=/^[a-f0-9]{64}$/;
const MAX_FILE=10*1024*1024,MAX_TOTAL=64*1024*1024,MAX_SCRIPT=256*1024;
const sha=(data:Buffer|string)=>createHash('sha256').update(data).digest('hex');
const validDistro=(name:string)=>/^[A-Za-z0-9][A-Za-z0-9._ -]{0,63}$/.test(name);
const sameWindowsPath=(a:string,b:string)=>path.win32.resolve(a).toLowerCase()===path.win32.resolve(b).toLowerCase();

/** A delayed WSL launch must not be mistaken for a completed cancellation. */
export function createWslShutdownGuard(actions:{
 closeInput():void;killClient():void;hasOwnership():boolean;stopScope():Promise<void>;onForced():void;
},graceMs=12000){
 let closed=false,stopping=false,forced=false,task:Promise<void>|undefined;
 return {
  stop(){
   if(stopping||closed)return;
   stopping=true;actions.closeInput();
   task=(async()=>{
    const deadline=Date.now()+graceMs;
    while(!closed&&Date.now()<deadline){
     if(actions.hasOwnership())try{await actions.stopScope();}catch{/* Retry until the deadline. */}
     if(!closed)await new Promise(resolve=>setTimeout(resolve,100));
    }
    if(!closed){forced=true;try{actions.killClient();}catch{/* Cleanup remains unknown. */}actions.onForced();}
   })();
  },
  clientClosed(){closed=true;},
  async wait(){await task;return {unknown:forced||stopping&&!actions.hasOwnership()};},
 };
}

/** Validate the only paths the bridge may ask the host to inspect or clean. */
export function parseWslOwnership(line:string,nonce:string):string|undefined {
 if(line.length>4096||!/^[a-f0-9]{32}$/.test(nonce))return undefined;
 try{
  const value=JSON.parse(line) as Record<string,unknown>,scope=value.scope;
  if(Object.keys(value).sort().join(',')!=='kind,nonce,scope,temporaryRoot,version'||
   value.version!==1||value.kind!=='wsl-ownership'||value.nonce!==nonce||
   value.temporaryRoot!=='/tmp/parallax-wsl-'+nonce||typeof scope!=='string'||
   scope.split('/').some(part=>part==='.'||part==='..')||
   !/^\/sys\/fs\/cgroup\/user\.slice\/user-(\d+)\.slice\/user@\1\.service\/(?:[A-Za-z0-9_.@-]+\/)*parallax-[a-f0-9]{32}\.scope$/.test(scope)||
   !scope.endsWith('/parallax-'+nonce+'.scope'))return undefined;
  return scope;
 }catch{return undefined;}
}

async function boundedFile(file:string,limit:number,expected?:string):Promise<Buffer>{
 const before=await fs.lstat(file);
 if(!before.isFile()||before.isSymbolicLink()||before.size>limit||
  !sameWindowsPath(await fs.realpath(file),file))throw new Error('Invalid WSL experiment input');
 const handle=await fs.open(file,'r');
 try{
  const stat=await handle.stat();
  if(!stat.isFile()||stat.dev!==before.dev||stat.ino!==before.ino||stat.size>limit)
   throw new Error('WSL experiment input changed');
  const data=Buffer.alloc(stat.size);let offset=0;
  while(offset<data.length){const read=await handle.read(data,offset,data.length-offset,offset);
   if(!read.bytesRead)throw new Error('WSL experiment input changed');offset+=read.bytesRead;}
  if((await handle.read(Buffer.alloc(1),0,1,offset)).bytesRead||expected&&sha(data)!==expected)
   throw new Error('WSL experiment input integrity failed');
  return data;
 }finally{await handle.close();}
}
function executable():string{
 const root=process.env.SystemRoot??'C:\\Windows';
 if(!/^[a-z]:\\/i.test(root))throw new Error('Invalid Windows system directory');
 return path.win32.join(root,'System32','wsl.exe');
}
/** Only an explicit system WSL executable and the configured distribution qualify. */
export function resolveWslCausalProfile(profile:VerificationProfile,distribution:string):
 {framework:'unittest'|'pytest'|'doctest';testId:string}|undefined{
 if(process.platform!=='win32'||!validDistro(distribution)||profile.cwd!=='.')return undefined;
 let systemWsl:string;
 try{systemWsl=executable();}catch{return undefined;}
 const args=profile.args;
 if(!path.win32.isAbsolute(profile.program)||!sameWindowsPath(profile.program,systemWsl)||args.length!==7||
  args[0]!=='--distribution'||args[1]!==distribution||args[2]!=='--exec'||args[3]!=='/usr/bin/python3'||
  args[4]!=='-m'||!(args[5]==='unittest'||args[5]==='pytest'||args[5]==='doctest')||!args[6])return undefined;
 return {framework:args[5],testId:args[6]};
}
function callWsl(distro:string,args:string[],timeout:number):Promise<string>{
 return new Promise((resolve,reject)=>execFile(executable(),['--distribution',distro,'--exec',...args],
  {timeout,windowsHide:true,maxBuffer:8192,encoding:'utf8'},(error,stdout)=>{
   if(error)reject(error);else resolve(stdout);
  }));
}
const VERIFY=String.raw`import os,subprocess,sys
nonce=sys.argv[1]
if len(nonce)!=32 or any(c not in '0123456789abcdef' for c in nonce): sys.exit(2)
unit='parallax-'+nonce+'.scope'
p=subprocess.run(['/usr/bin/systemctl','--user','show',unit,'--property=LoadState','--value'],
                 stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=4)
gone=p.stdout.strip()==b'not-found'
print('clean' if gone and not os.path.lexists('/tmp/parallax-wsl-'+nonce)
      and not os.path.lexists('/tmp/parallax-experiment-'+nonce) else 'unknown')`;

/**
 * Explicit Windows-to-WSL transport. Only an existing systemd user manager
 * can delegate the scope. Project bytes travel over stdin into private Linux
 * storage, and the existing Linux supervisor verifies the sandbox again.
 */
export class WslExperimentProvider extends LinuxExperimentProvider {
 private readonly wsl:WslExperimentConfiguration;
 private running=false;
 private count=0;
 private uncertain=false;
 constructor(config:WslExperimentConfiguration){
  if(process.platform!=='win32'||!validDistro(config.distribution)||!path.win32.isAbsolute(config.helperPath)||
   path.win32.basename(config.helperPath)!=='linux-experiment.py')
   throw new Error('Explicit local WSL distribution and installed helper required');
  super({helperPath:config.helperPath,cgroupPath:'/sys/fs/cgroup/user.slice',limits:config.limits});
  this.wsl={...config,limits:{...config.limits}};
 }
 override get descriptor():LinuxExperimentConfiguration&{provider:'wsl-user-scope-v1';distribution:string}{
  return {...super.descriptor,provider:'wsl-user-scope-v1',distribution:this.wsl.distribution};
 }
 override describe(input:LinuxExperimentInput):string{
  return sha(JSON.stringify([super.describe(input),this.descriptor]));
 }
 override async probe(isCancelled:()=>boolean=()=>false):Promise<LinuxExperimentResult>{
  if(this.running||this.uncertain)return {outcome:'inconclusive',reason:'busy',cleanup:this.uncertain?'unknown':'complete'};
  this.running=true;try{return await this.invokeWsl(undefined,isCancelled);}finally{this.running=false;}
 }
 override async run(input:LinuxExperimentInput,confirmation:string,isCancelled:()=>boolean=()=>false):Promise<LinuxExperimentResult>{
  if(this.describe(input)!==confirmation)throw new Error('Experiment confirmation does not match');
  if(this.running||this.uncertain)return {outcome:'inconclusive',reason:'busy',cleanup:this.uncertain?'unknown':'complete'};
  if(this.count>=this.wsl.limits.maxRuns)return {outcome:'inconclusive',reason:'budget',cleanup:'complete'};
  if(isCancelled())return {outcome:'inconclusive',reason:'cancelled',cleanup:'complete'};
  this.running=true;this.count++;
  try{return await this.invokeWsl(input,isCancelled);}finally{this.running=false;}
 }
 private async invokeWsl(input:LinuxExperimentInput|undefined,isCancelled:()=>boolean):Promise<LinuxExperimentResult>{
  if(isCancelled())return {outcome:'inconclusive',reason:'cancelled',cleanup:'complete'};
  const nonce=randomBytes(16).toString('hex'),unit='parallax-'+nonce+'.scope',distro=this.wsl.distribution;
  const cleanupPath='systemd user unit '+unit+' and /tmp/parallax-wsl-'+nonce+' and /tmp/parallax-experiment-'+nonce;
  const unknown=():LinuxExperimentResult=>{this.uncertain=true;return {outcome:'inconclusive',reason:'cleanup',cleanup:'unknown',cleanupPath};};
  // Never ask WSL to run the bridge under a root default account.
  try{
   const uid=(await callWsl(distro,['/usr/bin/id','-u'],6000)).trim();
   if(!/^\d+$/.test(uid)||uid==='0')return {outcome:'inconclusive',reason:'unsupported',cleanup:'complete'};
  }catch{return {outcome:'inconclusive',reason:'unsupported',cleanup:'complete'};}
  if(isCancelled())return {outcome:'inconclusive',reason:'cancelled',cleanup:'complete'};
  let bridge:Buffer,scripts:Buffer[];
  try{
   const directory=path.win32.dirname(this.wsl.helperPath);
   bridge=await boundedFile(path.win32.join(directory,'wsl-experiment-bridge.py'),MAX_SCRIPT);
   scripts=await Promise.all(['linux-experiment.py','causal-pytest.py'].map(name=>boundedFile(path.win32.join(directory,name),MAX_SCRIPT)));
  }catch{return {outcome:'inconclusive',reason:'unsupported',cleanup:'complete'};}
  const encoded=deflateSync(bridge).toString('base64');
  const bootstrap="exec(__import__('zlib').decompress(__import__('base64').b64decode('"+encoded+"')))";
  if(bootstrap.length>24000)return {outcome:'inconclusive',reason:'unsupported',cleanup:'complete'};
  const entries=input?Object.entries(input.files).sort(([a],[b])=>a<b?-1:a>b?1:0):[];
  const {diskBytes,memoryBytes,tasks,timeoutMs}=this.wsl.limits;
  const header={version:1,mode:input?'test':'probe',nonce,diskBytes,memoryBytes,tasks,timeoutMs,
   files:entries.map(([name,hash])=>({path:name,hash})),
   scripts:scripts.map((data,i)=>({name:i?'causal-pytest.py':'linux-experiment.py',size:data.length,hash:sha(data)})),
   ...(input?{testId:input.testId,category:input.category,...(input.framework==='pytest'||input.framework==='doctest'?{framework:input.framework}:{})}:{})};
  const line=Buffer.from(JSON.stringify(header)+'\n');
  if(line.length>1024*1024)return {outcome:'inconclusive',reason:'error',cleanup:'complete'};
  let child:ChildProcess;
  try{
   child=spawn(executable(),['--distribution',distro,'--exec','/usr/bin/systemd-run','--user','--scope','--quiet',
    '--unit=parallax-'+nonce,'--property=Delegate=yes','--property=RuntimeMaxSec=180',
    '/usr/bin/python3','-I','-c',bootstrap],{windowsHide:true,shell:false,stdio:['pipe','pipe','pipe']});
  }catch{return {outcome:'inconclusive',reason:'unsupported',cleanup:'complete'};}
  let output=Buffer.alloc(0),errors=Buffer.alloc(0),scope:string|undefined,helperOwned=false,invalid=false,cancelled=false,stopping=false;
  let forceResolve:(()=>void)|undefined;
  const shutdown=createWslShutdownGuard({
   closeInput:()=>{stopping=true;child.stdin?.destroy();},
   killClient:()=>{child.kill();},
   hasOwnership:()=>!!scope,
   stopScope:async()=>{await callWsl(distro,['/usr/bin/systemctl','--user','stop',unit],2000);},
   onForced:()=>forceResolve?.(),
  });
  const stop=()=>shutdown.stop();
  child.stdout?.on('data',(chunk:Buffer)=>{if(output.length+chunk.length>4096){invalid=true;stop();}else output=Buffer.concat([output,chunk]);});
  child.stderr?.on('data',(chunk:Buffer)=>{
   if(errors.length+chunk.length>8192){invalid=true;stop();return;}
   errors=Buffer.concat([errors,chunk]);
   for(const line of errors.toString('utf8').split('\n').slice(0,-1)){
    if(!line.startsWith('{'))continue;
    const found=parseWslOwnership(line,nonce);
    if(found){if(scope&&scope!==found){invalid=true;stop();}scope=found;continue;}
    if(scope&&parseLinuxExperimentOwnership(Buffer.from(line+'\n'),scope,nonce))helperOwned=true;
    else{invalid=true;stop();}
   }
  });
  child.stdin?.on('error',()=>{if(!stopping)invalid=true;});
  const write=async(data:Buffer)=>{
   if(stopping||!child.stdin?.writable)throw new Error('WSL bridge stopped');
   await new Promise<void>((resolve,reject)=>child.stdin!.write(data,error=>error?reject(error):resolve()));
  };
  const feed=async()=>{
   await write(line);for(const script of scripts)await write(script);
   let total=0;
   for(const [name,hash] of entries){
    if(stopping||isCancelled())throw new Error('Cancelled');
    if(!HASH.test(hash))throw new Error('Invalid manifest');
    const file=path.win32.join(input!.sourceRoot,...name.split('/'));
    const data=await boundedFile(file,Math.min(MAX_FILE,MAX_TOTAL-total),hash);total+=data.length;
    const size=Buffer.alloc(4);size.writeUInt32BE(data.length);await write(size);await write(data);
   }
   child.stdin?.end();
  };
  void feed().catch(()=>{if(isCancelled())cancelled=true;else invalid=true;stop();});
  const poll=setInterval(()=>{if(isCancelled()){cancelled=true;stop();}},100);
  const deadline=setTimeout(()=>{invalid=true;stop();},timeoutMs+60000);
  const code=await new Promise<number|undefined>(resolve=>{
   let done=false;const finish=(code?:number)=>{if(done)return;done=true;clearInterval(poll);clearTimeout(deadline);clearTimeout(watchdog);resolve(code);};
   const watchdog=setTimeout(()=>{stop();},timeoutMs+75000);
   forceResolve=()=>finish();
   child.once('close',code=>{shutdown.clientClosed();finish(code??undefined);});
   child.once('error',()=>{if(!child.pid){shutdown.clientClosed();finish();}else{invalid=true;stop();}});
  });
  const stopped=await shutdown.wait();
  // A client killed before its scope was observed can still have a delayed
  // launch in WSL. An absence check at this instant cannot prove shutdown.
  if(stopped.unknown)return unknown();
  let clean=false;
  for(let i=0;i<6&&!clean;i++){
   try{clean=(await callWsl(distro,['/usr/bin/python3','-I','-c',VERIFY,nonce],6000)).trim()==='clean';}catch{/* fail closed */}
   if(!clean&&i<5)await new Promise(resolve=>setTimeout(resolve,250));
  }
  if(!clean)return unknown();
  if(cancelled)return {outcome:'inconclusive',reason:'cancelled',cleanup:'complete'};
  if(code!==0||invalid||!scope||!helperOwned)return {outcome:'inconclusive',reason:input?'error':'unsupported',cleanup:'complete'};
  try{
   const envelope=JSON.parse(output.toString('utf8')) as {version:number;kind:string;cleanup:string;result:Record<string,unknown>};
   const r=envelope.result;
   if(envelope.version!==1||envelope.kind!=='bridge-result'||envelope.cleanup!=='complete'||
    !r||r.version!==1||r.cleanup!=='complete')return unknown();
   if(!input&&r.kind==='probe'&&r.ok===true)return {outcome:'pass',cleanup:'complete'};
   if(input&&r.kind==='test'&&['pass','target-failure','other-failure'].includes(String(r.outcome))&&
    (r.outcome!=='target-failure'||typeof r.signature==='string'&&HASH.test(r.signature)))
    return {outcome:r.outcome as LinuxExperimentResult['outcome'],cleanup:'complete',
     ...(r.outcome==='target-failure'?{signature:r.signature as string}:{})};
   return {outcome:'inconclusive',reason:input?'error':'unsupported',cleanup:'complete'};
  }catch{return {outcome:'inconclusive',reason:'error',cleanup:'complete'};}
 }
}
