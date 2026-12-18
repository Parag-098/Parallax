import { spawn, ChildProcess, SpawnOptions } from 'child_process';
import * as path from 'path';
import * as fs from 'fs/promises';
import { VerificationProcessResult } from './verification';
import { cancelWindowsJobController, spawnWindowsJobController } from './windowsJobRunner';
import { hashContent } from './content';
import { containsLikelySecret } from './secretDetection';

export interface VerificationProfile {
 id:string;
 label:string;
 program:string;
 args:string[];
 cwd:string;
 timeoutMs:number;
 /** Explicit machine-profile opt-in. Report paths are supplied by Parallax. */
 evidence?:{environment?:boolean;jestReport?:boolean;junitReport?:boolean;junitFileIdentity?:boolean;mutations?:boolean;mutationPaths?:boolean};
}

/** An opaque comparison key for the executable configuration. Labels do not affect execution. */
export function verificationProfileFingerprint(profile:VerificationProfile):string|undefined{
 const configuration=JSON.stringify([1,profile.id,profile.program,profile.args,profile.cwd,profile.timeoutMs,...(profile.evidence?[profile.evidence]:[])]);
 return containsLikelySecret(configuration)?undefined:hashContent(configuration);
}

export interface VerificationCancellationToken {
 isCancellationRequested:boolean;
 onCancellationRequested(listener:()=>void):{dispose():void};
}

export interface ProcessVerificationResult {
 result:VerificationProcessResult;
 startedAt:number;
 endedAt:number;
 durationMs:number;
 executionScopeStopped:boolean;
 exitCode?:number;
}

export interface VerificationExecutionOptions {
 spawnUtility?:(program:string,args:string[],options:SpawnOptions)=>ChildProcess;
 controllerStartupTimeoutMs?:number;
 controllerShutdownTimeoutMs?:number;
}

const PROFILE_ID=/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export function parseVerificationProfiles(value:unknown):VerificationProfile[]{
 if(!Array.isArray(value)||value.length>50)throw new Error('Verification profiles must be an array with at most 50 entries');
 const ids=new Set<string>();
 return value.map((entry,index)=>{
  if(!entry||typeof entry!=='object'||Array.isArray(entry))throw new Error(`Verification profile ${index+1} is invalid`);
  const profile=entry as Record<string,unknown>;
  if(typeof profile.id!=='string'||!PROFILE_ID.test(profile.id)||ids.has(profile.id))throw new Error(`Verification profile ${index+1} has an invalid or duplicate id`);
  ids.add(profile.id);
  if(typeof profile.label!=='string'||!profile.label.trim()||profile.label.length>80||/[\u0000-\u001f\u007f]/.test(profile.label))throw new Error(`Verification profile ${profile.id} needs a safe label of at most 80 characters`);
  if(typeof profile.program!=='string'||!profile.program.trim()||profile.program.length>1024||/[\u0000-\r\n]/.test(profile.program))throw new Error(`Verification profile ${profile.id} needs a safe executable program`);
  const rawArgs=profile.args===undefined?[]:profile.args;
  if(!Array.isArray(rawArgs)||rawArgs.length>128||rawArgs.some(arg=>typeof arg!=='string'||arg.length>2048||arg.includes('\0')))throw new Error(`Verification profile ${profile.id} has invalid arguments`);
  const args=rawArgs as string[];
  if(args.reduce((length,arg)=>length+arg.length,0)>16384)throw new Error(`Verification profile ${profile.id} arguments exceed the total size limit`);
  const cwd=profile.cwd===undefined?'.':profile.cwd;
  if(typeof cwd!=='string'||cwd.length>512||/[\u0000-\r\n]/.test(cwd)||path.isAbsolute(cwd)||path.win32.isAbsolute(cwd)||cwd.split(/[\\/]/).some(part=>part==='..'))throw new Error(`Verification profile ${profile.id} must use a relative working directory without parent traversal`);
  const timeoutValue=profile.timeoutMs===undefined?120000:profile.timeoutMs;
  if(typeof timeoutValue!=='number'||!Number.isSafeInteger(timeoutValue)||timeoutValue<1000||timeoutValue>3600000)throw new Error(`Verification profile ${profile.id} timeout must be between 1000 and 3600000 milliseconds`);
  const timeoutMs=timeoutValue;
  let evidence:VerificationProfile['evidence'];
  if(profile.evidence!==undefined){
   if(!profile.evidence||typeof profile.evidence!=='object'||Array.isArray(profile.evidence))throw new Error('Invalid verification evidence options');
   const options=profile.evidence as Record<string,unknown>;
   if(Object.keys(options).some(key=>!['environment','jestReport','junitReport','junitFileIdentity','mutations','mutationPaths'].includes(key))||Object.values(options).some(option=>typeof option!=='boolean')||options.jestReport===true&&options.junitReport===true||options.junitFileIdentity===true&&options.junitReport!==true||options.mutationPaths===true&&options.mutations!==true)throw new Error('Invalid verification evidence options');
   evidence={...(options.environment===true?{environment:true}:{}),...(options.jestReport===true?{jestReport:true}:{}),...(options.junitReport===true?{junitReport:true}:{}),...(options.junitFileIdentity===true?{junitFileIdentity:true}:{}),...(options.mutations===true?{mutations:true}:{}),...(options.mutationPaths===true?{mutationPaths:true}:{})};
  }
  const reportArgs=args.filter(arg=>arg.includes('{parallaxReport}'));
  if(evidence?.jestReport||evidence?.junitReport?reportArgs.length!==1||reportArgs[0]!.split('{parallaxReport}').length!==2:reportArgs.length>0)throw new Error('Report evidence requires exactly one {parallaxReport} argument placeholder');
  return{id:profile.id,label:profile.label.trim(),program:profile.program,args:[...args] as string[],cwd,timeoutMs,...(evidence?{evidence}:{})};
 });
}

export async function resolveVerificationWorkingDirectory(rootPath:string,relativeCwd:string):Promise<string>{
 if(typeof relativeCwd!=='string'||path.isAbsolute(relativeCwd)||path.win32.isAbsolute(relativeCwd)||relativeCwd.split(/[\\/]/).some(part=>part==='..'))throw new Error('Working directory must stay inside the selected workspace folder');
 const root=await fs.realpath(rootPath),candidate=path.resolve(root,relativeCwd),relative=path.relative(root,candidate);
 if(relative==='..'||relative.startsWith(`..${path.sep}`)||path.isAbsolute(relative))throw new Error('Working directory escapes its selected workspace folder');
 const real=await fs.realpath(candidate),realRelative=path.relative(root,real);
 if(realRelative==='..'||realRelative.startsWith(`..${path.sep}`)||path.isAbsolute(realRelative))throw new Error('Working directory resolves outside its selected workspace folder');
 if(!(await fs.stat(real)).isDirectory())throw new Error('Working directory is not a directory');return real;
}

/** Runs only the configured executable and argv, without a shell and without retaining output. */
export function runVerificationProcess(profile:VerificationProfile,cwd:string,token:VerificationCancellationToken,options:VerificationExecutionOptions={}):Promise<ProcessVerificationResult>{
 const startedAt=Date.now();
 if(token.isCancellationRequested){const endedAt=Date.now();return Promise.resolve({result:'cancelled',startedAt,endedAt,durationMs:Math.max(0,endedAt-startedAt),executionScopeStopped:true});}
 if(process.platform==='win32')return runWindowsJobVerification(profile,cwd,token,options,startedAt);
 return new Promise(resolve=>{
  let child:ChildProcess;
  try{child=spawn(profile.program,profile.args,{cwd,shell:false,windowsHide:true,stdio:'ignore',detached:process.platform!=='win32'});}catch{
   const endedAt=Date.now();resolve({result:'error',startedAt,endedAt,durationMs:Math.max(0,endedAt-startedAt),executionScopeStopped:true});return;
  }
  let termination:'cancelled'|'timed-out'|undefined,settled=false,closed=false,cleanupFinished=false,exitCode:number|null=null,executionScopeStopped=false,cleanup:Promise<boolean>|undefined;
  let cancellation:{dispose():void}={dispose:()=>undefined};
  const settle=():void=>{if(settled||!cleanupFinished)return;settled=true;clearTimeout(timeout);cancellation.dispose();const endedAt=Date.now();resolve({result:executionScopeStopped?(termination??(exitCode===0?'passed':exitCode===null?'error':'failed')):'error',startedAt,endedAt,durationMs:Math.max(0,endedAt-startedAt),executionScopeStopped,...(exitCode!==null?{exitCode}:{})});};
  const ensureTreeStopped=():void=>{if(cleanup)return;cleanup=terminateProcessTree(child).then(stopped=>{executionScopeStopped=stopped;cleanupFinished=true;settle();return stopped;},()=>{executionScopeStopped=false;cleanupFinished=true;settle();return false;});};
  const terminate=(reason:'cancelled'|'timed-out'):void=>{
   if(termination||settled||closed)return;termination=reason;ensureTreeStopped();
  };
  const timeout=setTimeout(()=>terminate('timed-out'),profile.timeoutMs);
  cancellation=token.onCancellationRequested(()=>terminate('cancelled'));
  child.once('error',()=>{if(!termination){closed=true;exitCode=null;ensureTreeStopped();}});
  child.once('close',(code)=>{
   closed=true;exitCode=code;clearTimeout(timeout);ensureTreeStopped();settle();
  });
  if(token.isCancellationRequested)terminate('cancelled');
 });
}

type WindowsJobOutcome={status:'stopped'|'launch-error'|'runtime-error'|'incomplete';exitCode:number};

function parseWindowsJobOutcome(output:string):WindowsJobOutcome|undefined{
 const match=/(?:^|\r?\n)PARALLAX_JOB_RESULT\t(stopped|launch-error|runtime-error|incomplete)\t(\d+)(?:\r?\n|$)/.exec(output);
 if(!match)return undefined;const exitCode=Number(match[2]);if(!Number.isSafeInteger(exitCode)||exitCode<0||exitCode>0xffffffff)return undefined;return{status:match[1] as WindowsJobOutcome['status'],exitCode};
}

function runWindowsJobVerification(profile:VerificationProfile,cwd:string,token:VerificationCancellationToken,options:VerificationExecutionOptions,startedAt:number):Promise<ProcessVerificationResult>{
 return new Promise(resolve=>{
  let child:ChildProcess;
  try{child=spawnWindowsJobController(profile.program,profile.args,cwd,options.spawnUtility);}catch{const endedAt=Date.now();resolve({result:'error',startedAt,endedAt,durationMs:Math.max(0,endedAt-startedAt),executionScopeStopped:true});return;}
  let output='',termination:'cancelled'|'timed-out'|undefined,settled=false,closed=false,scopeStopped=false,exitCode:number|null=null,runnerFailed=false,readyHandled=false,cancellation:{dispose():void}={dispose:()=>undefined};
  let timeoutTimer:NodeJS.Timeout|undefined,startupTimer:NodeJS.Timeout|undefined,controllerTimer:NodeJS.Timeout|undefined,forceTimer:NodeJS.Timeout|undefined;
  const settle=():void=>{
   if(settled)return;settled=true;if(timeoutTimer)clearTimeout(timeoutTimer);if(startupTimer)clearTimeout(startupTimer);if(controllerTimer)clearTimeout(controllerTimer);if(forceTimer)clearTimeout(forceTimer);cancellation.dispose();
   const endedAt=Date.now(),outcome=parseWindowsJobOutcome(output),confirmed=scopeStopped&&!runnerFailed&&outcome?.status==='stopped',result=confirmed?(termination??(outcome.exitCode===0?'passed':'failed')):'error';
   resolve({result,startedAt,endedAt,durationMs:Math.max(0,endedAt-startedAt),executionScopeStopped:scopeStopped,...(!termination&&exitCode!==null?{exitCode}:{})});
  };
  const startShutdownTimer=():void=>{if(controllerTimer||settled||closed)return;controllerTimer=setTimeout(()=>{if(closed)return;try{child.kill('SIGKILL');}catch{/* Controller may already have exited. */}forceTimer=setTimeout(()=>{if(closed)return;closed=true;scopeStopped=false;exitCode=null;settle();},1000);},Math.max(1000,Math.min(60000,options.controllerShutdownTimeoutMs??15000)));};
  const terminate=(reason:'cancelled'|'timed-out'):void=>{if(termination||settled||closed)return;termination=reason;cancelWindowsJobController(child);startShutdownTimer();};
  const stdout=child.stdout;
  child.stdin?.on('error',()=>{runnerFailed=true;cancelWindowsJobController(child);startShutdownTimer();});
  if(!stdout||typeof stdout.on!=='function'){try{child.kill('SIGKILL');}catch{/* Controller may already have exited. */}closed=true;runnerFailed=true;scopeStopped=false;settle();return;}
  stdout.setEncoding('utf8');stdout.on('data',(chunk:string)=>{
   output+=chunk;if(output.length>4096){output='';runnerFailed=true;cancelWindowsJobController(child);startShutdownTimer();return;}
   if(readyHandled||!/(?:^|\r?\n)PARALLAX_JOB_READY\r?\n/.test(output))return;
   readyHandled=true;
   if(startupTimer){clearTimeout(startupTimer);startupTimer=undefined;}
   if(token.isCancellationRequested&&!termination)terminate('cancelled');
   if(termination||runnerFailed||settled)return;
   try{child.stdin?.write('START\n');timeoutTimer=setTimeout(()=>terminate('timed-out'),profile.timeoutMs);}
   catch{runnerFailed=true;cancelWindowsJobController(child);startShutdownTimer();}
  });
  cancellation=token.onCancellationRequested(()=>terminate('cancelled'));
  startupTimer=setTimeout(()=>{if(settled||closed)return;runnerFailed=true;cancelWindowsJobController(child);startShutdownTimer();},Math.max(1000,Math.min(60000,options.controllerStartupTimeoutMs??15000)));
  child.once('error',()=>{if(!termination){closed=true;scopeStopped=true;exitCode=null;settle();}});
  child.once('close',code=>{closed=true;const outcome=parseWindowsJobOutcome(output);scopeStopped=outcome?.status==='stopped'||outcome?.status==='launch-error'||outcome?.status==='runtime-error';exitCode=outcome?.status==='stopped'&&!termination&&!runnerFailed?outcome.exitCode:null;if(!outcome)scopeStopped=false;if(code===null&&!outcome)scopeStopped=false;settle();});
  if(token.isCancellationRequested)terminate('cancelled');
 });
}

async function terminateProcessTree(child:ChildProcess):Promise<boolean>{
 if(!child.pid){try{child.kill();}catch{/* process already exited */}return false;}
 const groupId=child.pid;
 try{process.kill(-groupId,'SIGTERM');}catch(error){if((error as NodeJS.ErrnoException).code==='ESRCH')return true;try{child.kill('SIGTERM');}catch{/* process already exited */}}
 if(await waitForProcessGroupToStop(groupId,1500))return true;
 try{process.kill(-groupId,'SIGKILL');}catch(error){if((error as NodeJS.ErrnoException).code==='ESRCH')return true;try{child.kill('SIGKILL');}catch{/* process already exited */}}
 return await waitForProcessGroupToStop(groupId,1000);
}

async function waitForProcessGroupToStop(groupId:number,timeoutMs:number):Promise<boolean>{
 const deadline=Date.now()+timeoutMs;
 while(Date.now()<deadline){
  try{process.kill(-groupId,0);}catch(error){if((error as NodeJS.ErrnoException).code==='ESRCH')return true;}
  await new Promise<void>(resolve=>setTimeout(resolve,25));
 }
 try{process.kill(-groupId,0);return false;}catch(error){return(error as NodeJS.ErrnoException).code==='ESRCH';}
}
