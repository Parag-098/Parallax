import { ChildProcess, spawn } from 'child_process';
import { createHash, randomBytes } from 'crypto';
import * as path from 'path';
import { containsLikelySecret } from './secretDetection';

export interface LinuxExperimentLimits {
  diskBytes:number;
  memoryBytes:number;
  tasks:number;
  timeoutMs:number;
  maxRuns:number;
}
export interface LinuxExperimentConfiguration {
  /** Installed Parallax resource, never a workspace supplied script. */
  helperPath:string;
  /** Existing, delegated cgroup v2 directory with memory and pids enabled. */
  cgroupPath:string;
  limits:LinuxExperimentLimits;
}
export type CausalTestFramework='unittest'|'pytest'|'doctest';
export interface LinuxExperimentTarget { testId:string; category:'assertion'|'error'; framework?:CausalTestFramework; }
export interface LinuxExperimentInput extends LinuxExperimentTarget {
  sourceRoot:string;
  files:Record<string,string>;
}
export type LinuxExperimentResult = {
  outcome:'pass'|'target-failure'|'other-failure'|'inconclusive';
  /** Hash of exception type and project traceback location, never the message. */
  signature?:string;
  reason?:'unsupported'|'busy'|'budget'|'cancelled'|'timed-out'|'error'|'cleanup';
  cleanup:'complete'|'unknown'|'incomplete';
  cleanupPath?:string;
};

/** Accept only the supervisor's bounded ownership record for this launch. */
export function parseLinuxExperimentOwnership(data:Buffer,cgroup:string,nonce:string):boolean {
  if(data.length<2||data.length>4096||data[data.length-1]!==10||!(/^[a-f0-9]{32}$/.test(nonce)))return false;
  try{
    const value=JSON.parse(data.toString('utf8')) as Record<string,unknown>;
    return !!value&&Object.keys(value).sort().join(',')==='group,kind,nonce,temporaryRoot,version'&&
      value.version===1&&value.kind==='ownership'&&value.nonce===nonce&&
      value.group===path.posix.join(cgroup,'parallax-'+nonce)&&
      value.temporaryRoot===path.posix.join('/tmp','parallax-experiment-'+nonce);
  }catch{return false;}
}

/** Bound shutdown even when the kernel does not deliver a child close event. */
export function createLinuxTerminationGuard(child:Pick<ChildProcess,'kill'>,onStuck:()=>void,
  graceMs=10000,watchdogMs=2000):{stop():void;clear():void} {
  let forced:NodeJS.Timeout|undefined,watchdog:NodeJS.Timeout|undefined,stopping=false,cleared=false;
  const signal=(name:NodeJS.Signals)=>{try{child.kill(name);}catch{/* Close or watchdog resolves the request. */}};
  return {
    stop(){
      if(stopping||cleared)return;
      stopping=true;signal('SIGTERM');
      forced=setTimeout(()=>{
        signal('SIGKILL');
        watchdog=setTimeout(()=>{if(!cleared)onStuck();},watchdogMs);
      },graceMs);
    },
    clear(){cleared=true;if(forced)clearTimeout(forced);if(watchdog)clearTimeout(watchdog);},
  };
}

const HASH=/^[a-f0-9]{64}$/;
const TEST=/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*){1,20}$/;
const PYTEST=/^(?:[A-Za-z_][A-Za-z0-9_-]*\/)*[A-Za-z_][A-Za-z0-9_]*\.py(?:::[A-Za-z_][A-Za-z0-9_]*){1,3}(?:\[[A-Za-z0-9_.-]{1,32}\])?$/;
const DOCTEST=/^(?:[A-Za-z_][A-Za-z0-9_]*\/){0,8}[A-Za-z_][A-Za-z0-9_]*\.py$/;
const digest=(value:unknown):string=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function checkLimits(l:LinuxExperimentLimits):void {
  for(const [value,min,max] of [[l.diskBytes,16*1024*1024,512*1024*1024],
    [l.memoryBytes,64*1024*1024,2*1024*1024*1024],[l.tasks,8,64],[l.timeoutMs,1000,120000],[l.maxRuns,1,200]]) {
    if(!Number.isSafeInteger(value)||value!<min!||value!>max!)throw new Error('Invalid experiment limits');
  }
  if(l.diskBytes%4096)throw new Error('Invalid disk limit alignment');
}
function safeFile(file:string):boolean {
  return file.length>0&&file.length<=4096&&!/[\\:\u0000-\u001f\u007f]/.test(file)&&
    file.split('/').every(part=>!!part&&part!=='.'&&part!=='..');
}
export function validateExperimentTarget(target:LinuxExperimentTarget):void {
  const framework=target.framework??'unittest';
  if(typeof target.testId!=='string'||target.testId.length>256||
    !(framework==='unittest'?TEST.test(target.testId):framework==='pytest'?PYTEST.test(target.testId):framework==='doctest'&&DOCTEST.test(target.testId))||
    !['assertion','error'].includes(target.category)||framework==='pytest'&&containsLikelySecret(target.testId))throw new Error('Invalid Python test target');
}

/** Nested doctests require explicit, verified packages in the candidate manifest. */
export function hasDoctestManifestTarget(files:Readonly<Record<string,string>>,target:string):boolean{
 if(!DOCTEST.test(target)||target.length>256||!Object.hasOwn(files,target))return false;
 const parts=target.split('/');
 for(let i=1;i<parts.length;i++)if(!Object.hasOwn(files,parts.slice(0,i).join('/')+'/__init__.py'))return false;
 return true;
}

/**
 * Linux only. The installed Python supervisor verifies the sandbox and cgroup
 * on every launch. No normal verification runner is used as a fallback.
 */
export class LinuxExperimentProvider {
  private busy=false;
  private stuck:LinuxExperimentResult|undefined;
  private runs=0;
  private readonly config:LinuxExperimentConfiguration;
  constructor(config:LinuxExperimentConfiguration) {
    checkLimits(config.limits);
    if(!path.isAbsolute(config.helperPath)||!config.cgroupPath.startsWith('/sys/fs/cgroup/')||
      path.posix.normalize(config.cgroupPath)!==config.cgroupPath)throw new Error('Invalid experiment provider paths');
    this.config={...config,limits:{...config.limits}};
  }
  get descriptor():LinuxExperimentConfiguration {
    return {...this.config,limits:{...this.config.limits}};
  }
  describe(input:LinuxExperimentInput):string {
    validateExperimentTarget(input);
    if(!path.isAbsolute(input.sourceRoot)||Object.keys(input.files).length>5000)throw new Error('Invalid experiment source');
    const files=Object.entries(input.files).sort(([a],[b])=>a<b?-1:a>b?1:0);
    if(files.some(([name,hash])=>!safeFile(name)||!HASH.test(hash)))throw new Error('Invalid experiment manifest');
    if(input.framework==='pytest'&&!Object.hasOwn(input.files,input.testId.split('::')[0]!))throw new Error('Pytest target is not in the experiment manifest');
    if(input.framework==='doctest'&&!hasDoctestManifestTarget(input.files,input.testId))throw new Error('Doctest target or package initializer is not in the experiment manifest');
    return digest({version:1,provider:this.config,sourceRoot:input.sourceRoot,files,
      testId:input.testId,category:input.category,...(input.framework==='pytest'||input.framework==='doctest'?{framework:input.framework}:{})});
  }
  async probe(isCancelled:()=>boolean=()=>false):Promise<LinuxExperimentResult> {
    if(this.stuck)return {...this.stuck,reason:'busy'};
    if(this.busy)return {outcome:'inconclusive',reason:'busy',cleanup:'complete'};
    this.busy=true;
    try{return await this.invoke({version:1,mode:'probe',files:[],...this.controls()},isCancelled,true);}
    finally{this.busy=false;}
  }
  async run(input:LinuxExperimentInput,confirmation:string,isCancelled:()=>boolean=()=>false):Promise<LinuxExperimentResult> {
    if(this.describe(input)!==confirmation)throw new Error('Experiment confirmation does not match');
    if(this.stuck)return {...this.stuck,reason:'busy'};
    if(this.busy)return {outcome:'inconclusive',reason:'busy',cleanup:'complete'};
    if(this.runs>=this.config.limits.maxRuns)return {outcome:'inconclusive',reason:'budget',cleanup:'complete'};
    if(isCancelled())return {outcome:'inconclusive',reason:'cancelled',cleanup:'complete'};
    this.busy=true;this.runs++;
    try{
      return await this.invoke({version:1,mode:'test',...this.controls(),source:input.sourceRoot,
        files:Object.entries(input.files).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([name,hash])=>({path:name,hash})),
        testId:input.testId,category:input.category,...(input.framework==='pytest'||input.framework==='doctest'?{framework:input.framework}:{})},isCancelled,false);
    }finally{this.busy=false;}
  }
  private controls() {
    const {diskBytes,memoryBytes,tasks,timeoutMs}=this.config.limits;
    return {cgroup:this.config.cgroupPath,diskBytes,memoryBytes,tasks,timeoutMs};
  }
  private async invoke(request:object,isCancelled:()=>boolean,probe:boolean):Promise<LinuxExperimentResult> {
    if(process.platform!=='linux')return {outcome:'inconclusive',reason:'unsupported',cleanup:'complete'};
    if(isCancelled())return {outcome:'inconclusive',reason:'cancelled',cleanup:'complete'};
    const nonce=randomBytes(16).toString('hex');
    const expectedGroup=path.posix.join(this.config.cgroupPath,'parallax-'+nonce);
    const expectedTemporary=path.posix.join('/tmp','parallax-experiment-'+nonce);
    const payload=JSON.stringify({...request,nonce});
    if(Buffer.byteLength(payload)>1024*1024)return {outcome:'inconclusive',reason:'error',cleanup:'complete'};
    return new Promise(resolve=>{
      let ownership=false,metadata=Buffer.alloc(0);
      const possiblePaths=()=>[expectedGroup,expectedTemporary].join(' and ');
      const unknown=():LinuxExperimentResult=>({outcome:'inconclusive',reason:'error',cleanup:'unknown',
        ...(ownership?{cleanupPath:possiblePaths()}:{})});
      let child:ReturnType<typeof spawn>;
      try{
        child=spawn('/usr/bin/python3',['-I',this.config.helperPath],{cwd:'/',env:{},shell:false,stdio:['pipe','pipe','pipe']});
      }catch{resolve({outcome:'inconclusive',reason:'unsupported',cleanup:'complete'});return;}
      let output=Buffer.alloc(0),finished=false,stuck:LinuxExperimentResult|undefined;
      const detachStuck=()=>{
        child.stdin?.destroy();child.stdout?.destroy();child.stderr?.destroy();child.unref();
      };
      const guard=createLinuxTerminationGuard(child,()=>{
        stuck=unknown();this.stuck=stuck;detachStuck();finish(stuck);
      });
      const stop=()=>guard.stop();
      const poll=setInterval(()=>{if(isCancelled())stop();},50);
      const deadline=setTimeout(stop,this.config.limits.timeoutMs+30000);
      const finish=(result:LinuxExperimentResult)=>{
        if(finished)return;finished=true;clearInterval(poll);clearTimeout(deadline);guard.clear();resolve(result);
      };
      child.stdout?.on('data',(chunk:Buffer)=>{
        if(output.length+chunk.length>4096){stop();return;}
        output=Buffer.concat([output,chunk]);
      });
      // The supervisor alone owns stderr. The sandbox receives /dev/null.
      child.stderr?.on('data',(chunk:Buffer)=>{
        if(metadata.length+chunk.length>4096){stop();return;}
        metadata=Buffer.concat([metadata,chunk]);
        if(metadata[metadata.length-1]!==10)return;
        ownership=parseLinuxExperimentOwnership(metadata,this.config.cgroupPath,nonce);
        if(!ownership)stop();
      });
      child.stdin?.on('error',()=>stop());
      child.once('error',()=>{
        if(child.pid&&child.exitCode===null&&child.signalCode===null){stuck=unknown();this.stuck=stuck;detachStuck();}
        finish(stuck??unknown());
      });
      child.once('close',code=>{
        if(stuck&&this.stuck===stuck)this.stuck=undefined;
        if(finished)return;
        if(code!==0){finish(unknown());return;}
        try{
          const value=JSON.parse(output.toString('utf8')) as Record<string,unknown>;
          const cleanup=value.cleanup;
          if(!ownership||value.version!==1||!['complete','unknown','incomplete'].includes(String(cleanup))){finish(unknown());return;}
          if(cleanup!=='complete'){
            const paths=[value.group===expectedGroup?expectedGroup:undefined,
              value.temporaryRoot===expectedTemporary?expectedTemporary:undefined].filter((p):p is string=>!!p);
            finish({outcome:'inconclusive',reason:'cleanup',cleanup:cleanup as 'unknown'|'incomplete',
              cleanupPath:paths.length?paths.join(' and '):possiblePaths()});return;
          }
          if(probe&&value.kind==='probe'&&value.ok===true){finish({outcome:'pass',cleanup:'complete'});return;}
          if(!probe&&value.kind==='test'&&['pass','target-failure','other-failure'].includes(String(value.outcome))){
            if(value.outcome==='target-failure'&&(typeof value.signature!=='string'||!HASH.test(value.signature))){finish(unknown());return;}
            finish({outcome:value.outcome as LinuxExperimentResult['outcome'],cleanup:'complete',
              ...(value.outcome==='target-failure'?{signature:value.signature as string}:{})});return;
          }
          finish({outcome:'inconclusive',reason:value.kind==='cancelled'?'cancelled':
            value.kind==='timed-out'?'timed-out':probe?'unsupported':'error',cleanup:'complete'});
        }catch{finish(unknown());}
      });
      child.stdin?.end(payload);
    });
  }
}
