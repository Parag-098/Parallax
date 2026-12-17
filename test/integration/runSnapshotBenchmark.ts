import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { spawn } from 'child_process';
import { downloadAndUnzipVSCode } from '@vscode/test-electron';
import { HistoryStore } from '../../src/core/store';
import { extensionIdentifier } from '../../src/core/extensionSettings';
import { cancelWindowsJobController, spawnWindowsJobController } from '../../src/core/windowsJobRunner';
import { contentHash, sessionId, snapshotBytes, workspaceId, writePaddedManifestSnapshot } from '../snapshotManifestBound.bench';

const delay=(ms:number):Promise<void>=>new Promise(resolve=>setTimeout(resolve,ms));

async function withTimeout<T>(promise:Promise<T>,ms:number,label:string):Promise<T>{
 let timer:NodeJS.Timeout|undefined;
 try{return await Promise.race([promise,new Promise<never>((_resolve,reject)=>{timer=setTimeout(()=>reject(new Error(label)),ms);})]);}
 finally{if(timer)clearTimeout(timer);}
}

function launchWindowsHost(executable:string,args:string[],environment:NodeJS.ProcessEnv){
 const child=spawnWindowsJobController(executable,args,process.cwd(),(program,controllerArgs,options)=>
  spawn(program,controllerArgs,{...options,env:{...process.env,...environment}}));
 let log='',confirmed=false,exited=false,started=false,pipeError:Error|undefined;
 const completion=new Promise<number>((resolve,reject)=>{
  child.stdout?.setEncoding('utf8');
  child.stdout?.on('data',(chunk:string)=>{
   log=(log+chunk).slice(-4096);
   if(!started&&/(?:^|\n)PARALLAX_JOB_READY\r?\n/.test(log)){started=true;try{child.stdin?.write('START\n');}catch(error){pipeError=error as Error;cancelWindowsJobController(child);}}
  });
  child.stdin?.on('error',error=>{pipeError=error;cancelWindowsJobController(child);});
  child.once('error',error=>{exited=true;reject(error);});
  child.once('close',code=>{
   exited=true;const match=/(?:^|\n)PARALLAX_JOB_RESULT\t(stopped|launch-error|runtime-error|incomplete)\t(\d+)/.exec(log);
   confirmed=!!match&&match[1]!=='incomplete';
   if(pipeError)reject(pipeError);
   else if(!confirmed||!match)reject(new Error(`Windows benchmark job did not confirm shutdown: ${log}`));
   else resolve(match[1]==='stopped'?Number(match[2]):code||1);
  });
 });
 void completion.catch(()=>undefined);
 const stop=async():Promise<void>=>{
  if(!exited){
   cancelWindowsJobController(child);
   try{await withTimeout(completion.catch(()=>0),15000,'Windows benchmark job did not stop');}
   catch{try{child.kill('SIGKILL');}catch{/* Controller may have exited. */}await withTimeout(completion.catch(()=>0),5000,'Windows controller did not exit');}
  }
  if(!confirmed)throw new Error('Windows benchmark job shutdown was not confirmed');
 };
 return{completion,stop,get exited(){return exited;},get log(){return log;}};
}

async function groupStopped(pid:number,ms:number):Promise<boolean>{
 const deadline=Date.now()+ms;
 while(Date.now()<deadline){
  try{process.kill(-pid,0);}catch(error){if((error as NodeJS.ErrnoException).code==='ESRCH')return true;throw error;}
  await delay(50);
 }
 return false;
}

function launchHost(executable:string,args:string[],environment:NodeJS.ProcessEnv){
 if(process.platform==='win32')return launchWindowsHost(executable,args,environment);
 const child=spawn(executable,args,{env:{...process.env,...environment},windowsHide:true,detached:true,stdio:['ignore','pipe','pipe']});
 let log='',exited=false;
 const collect=(chunk:Buffer)=>{log=(log+chunk.toString()).slice(-12000);};
 child.stdout.on('data',collect);child.stderr.on('data',collect);
 const completion=new Promise<number>((resolve,reject)=>{
  child.once('error',error=>{exited=true;reject(error);});
  child.once('exit',(code,signal)=>{exited=true;child.stdout.destroy();child.stderr.destroy();if(code===null)reject(new Error(`Benchmark host stopped (${signal}): ${log}`));else resolve(code);});
 });
 void completion.catch(()=>undefined);
 const stop=async():Promise<void>=>{
  if(child.pid&&!await groupStopped(child.pid,100)){
   try{process.kill(-child.pid,'SIGTERM');}catch(error){if((error as NodeJS.ErrnoException).code!=='ESRCH')throw error;}
   if(!await groupStopped(child.pid,1500)){
    try{process.kill(-child.pid,'SIGKILL');}catch(error){if((error as NodeJS.ErrnoException).code!=='ESRCH')throw error;}
    if(!await groupStopped(child.pid,2000))throw new Error('Benchmark process group shutdown was not confirmed');
   }
  }
  await withTimeout(completion.catch(()=>0),15000,'Could not confirm benchmark host shutdown');
 };
 return{completion,stop,get exited(){return exited;},get log(){return log;}};
}

async function monitorPeak(pid:number,stopFile:string):Promise<()=>Promise<number>>{
 if(process.platform==='win32'){
  const literal=stopFile.replace(/'/g,"''");
  const script=`
$parallaxTargetId=${pid}
$parallaxPeak=[int64]0
$parallaxReady=$false
while (!(Test-Path -LiteralPath '${literal}')) {
 try { $parallaxProcess=Get-Process -Id $parallaxTargetId -ErrorAction Stop } catch { break }
 $parallaxPeak=[Math]::Max($parallaxPeak,$parallaxProcess.PeakWorkingSet64)
 if (!$parallaxReady) { [Console]::WriteLine('READY'); [Console]::Out.Flush(); $parallaxReady=$true }
 Start-Sleep -Milliseconds 25
}
[Console]::WriteLine("PEAK:$parallaxPeak")
`;
  const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{windowsHide:true});
  let output='',errors='';
  child.stderr.on('data',(chunk:Buffer)=>{errors=(errors+chunk.toString()).slice(-4096);});
  const complete=new Promise<number>((resolve,reject)=>{
   child.once('error',reject);
   child.once('close',code=>{const match=/PEAK:(\d+)/.exec(output);if(code!==0||!match)reject(new Error(`Memory monitor failed: ${code} ${errors}`));else resolve(Number(match[1]));});
  });
  const ready=new Promise<void>((resolve,reject)=>{
   child.stdout.on('data',(chunk:Buffer)=>{output+=chunk.toString();if(output.includes('READY'))resolve();});
   void complete.then(()=>reject(new Error('Memory monitor exited before the host was ready')),reject);
  });
  try{await withTimeout(ready,15000,'Memory monitor did not start');}
  catch(error){child.kill();await complete.catch(()=>0);throw error;}
  return async()=>{await fs.writeFile(stopFile,'stop');return complete;};
 }
 if(process.platform==='linux'){
  let stopped=false,peak=0;
  const sample=async():Promise<void>=>{
   const status=await fs.readFile(`/proc/${pid}/status`,'utf8').catch(()=>''),match=/^VmHWM:\s*(\d+)\s*kB/m.exec(status);
   if(match)peak=Math.max(peak,Number(match[1])*1024);
  };
  await sample();if(!peak)throw new Error('Could not read the host memory high water mark');
  const loop=(async()=>{while(!stopped){await delay(25);await sample();}})();
  return async()=>{stopped=true;await loop;return peak;};
 }
 throw new Error('External peak monitoring is supported on Windows and Linux');
}

async function main():Promise<void>{
 const project=path.resolve(__dirname,'..','..','..');
 const manifest=JSON.parse(await fs.readFile(path.join(project,'package.json'),'utf8')) as {publisher:string;name:string};
 const extensionId=extensionIdentifier(manifest);
 const executable=process.env.PARALLAX_VSCODE_EXECUTABLE??await downloadAndUnzipVSCode({version:process.env.PARALLAX_VSCODE_VERSION??'1.150.0'});
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-snapshot-host-bench-'));
 let cleanupSafe=true;
 try{
  const fixture=path.join(root,'history'),workspace=path.join(root,'workspace');
  await fs.mkdir(fixture);await fs.mkdir(workspace);
  const store=new HistoryStore(fixture,workspaceId);
  assert.strictEqual(await store.storeContent('snapshot benchmark content'),contentHash);
  await writePaddedManifestSnapshot(fixture);
  assert.strictEqual((await fs.stat(path.join(fixture,`snapshot-${sessionId}-0.json`))).size,snapshotBytes);
  const results:unknown[]=[];
  for(const mode of ['direct','worker'] as const){
   const profile=path.join(root,`profile-${mode}`),extensions=path.join(root,`extensions-${mode}`),result=path.join(root,`result-${mode}.json`);
   await fs.mkdir(path.join(profile,'User'),{recursive:true});await fs.mkdir(extensions);
   await fs.writeFile(path.join(profile,'User','settings.json'),JSON.stringify({'parallax.recordingEnabled':false}));
   cleanupSafe=false;
   const host=launchHost(executable,[workspace,'--disable-updates','--skip-welcome','--skip-release-notes','--disable-workspace-trust','--disable-gpu',
    `--user-data-dir=${profile}`,`--extensions-dir=${extensions}`,`--extensionDevelopmentPath=${project}`,
    `--extensionTestsPath=${path.join(__dirname,'snapshotBenchmarkHost.js')}`],
    {PARALLAX_SNAPSHOT_BENCH_ROOT:fixture,PARALLAX_SNAPSHOT_BENCH_RESULT:result,PARALLAX_SNAPSHOT_BENCH_MODE:mode,PARALLAX_SNAPSHOT_EXTENSION_ID:extensionId});
   let stopMonitor:(()=>Promise<number>)|undefined,peak:number|undefined;
   try{
    let pid=0;const deadline=Date.now()+60_000;
    while(!pid&&Date.now()<deadline&&!host.exited){
     try{pid=Number(await fs.readFile(`${result}.pid`,'utf8'));}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
     if(!pid)await delay(50);
    }
    if(!Number.isSafeInteger(pid)||pid<=0)throw new Error(`Benchmark host did not announce its PID: ${host.log}`);
    stopMonitor=await monitorPeak(pid,`${result}.stop`);
    await fs.writeFile(`${result}.start`,'start');
    const status=await withTimeout(host.completion,180_000,'Benchmark host timed out');
    if(status!==0)throw new Error(`Benchmark host exited with status ${status}: ${host.log}`);
   }finally{
    try{await host.stop();cleanupSafe=true;}finally{if(stopMonitor)peak=await stopMonitor();}
   }
   assert.ok(peak!==undefined&&peak>0);
   const measured=JSON.parse(await fs.readFile(result,'utf8')) as Record<string,unknown>;
   results.push({...measured,externalProcessPeakBytes:peak});
  }
  process.stdout.write(`${JSON.stringify({fixture:'256 MiB schema-v1 key-heavy snapshot',results})}\n`);
 }finally{
  if(!cleanupSafe)throw new Error(`Benchmark host shutdown could not be confirmed; retained temporary directory: ${root}`);
  const real=await fs.realpath(root),temp=await fs.realpath(os.tmpdir());
  if(path.dirname(real).toLowerCase()!==temp.toLowerCase()||!path.basename(real).startsWith('parallax-snapshot-host-bench-'))throw new Error('Refusing to remove an unexpected benchmark directory');
  await fs.rm(real,{recursive:true,force:true,maxRetries:10,retryDelay:100});
 }
}

if(require.main===module)void main().catch(error=>{process.stderr.write(`${String(error)}\n`);process.exitCode=1;});
