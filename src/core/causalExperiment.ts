import { createHash } from 'crypto';
import { constants } from 'fs';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { performance } from 'perf_hooks';
import { hashContent } from './content';
import { materializeVerificationEndpoint } from './causalRewind';
import { applyCausalHunks, assertCausalPlanInvestigation, buildCausalChangePlan, CausalChangePlan } from './causalChangePlan';
import { CausalMinimizationResult, minimizeCausalChanges } from './causalMinimizer';
import { causalDependencyGroups } from './causalDependencyGroups';
import { CausalTestFramework, hasDoctestManifestTarget, LinuxExperimentProvider, LinuxExperimentTarget, validateExperimentTarget } from './linuxExperiment';
import { resolveWslCausalProfile, WslExperimentProvider } from './wslExperiment';
import { assertSafeRestorePath } from './pathSafety';
import { buildRegressionInvestigation, RegressionInvestigation } from './regressionInvestigation';
import { HistoryStore } from './store';
import { canonicalManifestFingerprint, VerificationStore } from './verification';
import { assertCausalEndpointProvenance } from './causalProvenance';
import { VerificationProfile, verificationProfileFingerprint } from './verificationExecution';

/** Resolve only the exact Python command supported by the selected isolation provider. */
export function resolveCausalPythonProfile(profile:VerificationProfile,provider:LinuxExperimentProvider):
 {framework:CausalTestFramework;testId:string}|undefined{
 if(provider instanceof WslExperimentProvider)return resolveWslCausalProfile(profile,provider.descriptor.distribution);
 if(profile.program!=='/usr/bin/python3'||profile.cwd!=='.'||profile.args.length!==3||profile.args[0]!=='-m'||
  !(profile.args[1]==='unittest'||profile.args[1]==='pytest'||profile.args[1]==='doctest')||!profile.args[2])return undefined;
 return {framework:profile.args[1],testId:profile.args[2]};
}

export interface CausalExperimentOptions { maxCalls:number; maxDurationMs:number; isCancelled?:()=>boolean; }
export interface CausalExperimentTarget extends LinuxExperimentTarget { profile:VerificationProfile; }
export type CausalExperimentResult=CausalMinimizationResult&{
  cleanup:'complete'|'unknown'|'incomplete'; cleanupPath?:string;
};
type Manifest=Record<string,string>;
const MAX_FILE=10*1024*1024,MAX_TOTAL=64*1024*1024,MAX_FILES=5000;
const hash=(bytes:Buffer):string=>createHash('sha256').update(bytes).digest('hex');
const samePath=(a:string,b:string):boolean=>path.relative(a,b)==='';
class CandidateCleanupError extends Error {
  constructor(readonly root:string){super('Causal candidate cleanup failed at '+root);}
}
function checkOptions(options:CausalExperimentOptions,provider:LinuxExperimentProvider):void{
  if(!Number.isSafeInteger(options.maxCalls)||options.maxCalls<4||options.maxCalls>Math.min(200,provider.descriptor.limits.maxRuns)||
    !Number.isSafeInteger(options.maxDurationMs)||options.maxDurationMs<1000||options.maxDurationMs>600000)
    throw new Error('Invalid causal experiment budget');
}

export async function readVerifiedCausalBytes(root:string,name:string,expected:string,maxBytes=MAX_FILE):Promise<Buffer>{
  assertSafeRestorePath(name);
  const target=path.join(root,...name.split('/')),parent=path.dirname(target);
  if(!samePath(await fs.realpath(parent),parent))throw new Error('Experiment source contains a path alias');
  const before=await fs.lstat(target);
  if(!before.isFile()||before.isSymbolicLink()||before.size>Math.min(MAX_FILE,maxBytes))throw new Error('Invalid experiment source file');
  const handle=await fs.open(target,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
  try{
    const info=await handle.stat();
    if(!info.isFile()||info.size>Math.min(MAX_FILE,maxBytes))throw new Error('Invalid experiment source file');
    const bytes=Buffer.alloc(info.size);let offset=0;
    while(offset<bytes.length){
      const read=await handle.read(bytes,offset,bytes.length-offset,offset);
      if(!read.bytesRead)throw new Error('Experiment source changed');offset+=read.bytesRead;
    }
    if((await handle.read(Buffer.alloc(1),0,1,offset)).bytesRead||hash(bytes)!==expected)
      throw new Error('Experiment source integrity failed');
    return bytes;
  }finally{await handle.close();}
}

/** Read only Parallax's freshly materialized copies and verify the endpoint fingerprint. */
export async function readCausalManifest(root:string,expected:string,isCancelled:()=>boolean=()=>false):Promise<Manifest>{
  const check=()=>{if(isCancelled())throw new Error('Causal experiment cancelled or deadline exceeded');};
  check();
  if(!path.isAbsolute(root)||!samePath(await fs.realpath(root),root))throw new Error('Invalid experiment root');
  const entries:[string,string][]=[];let bytes=0,directories=0;
  const visit=async(relative:string):Promise<void>=>{
    check();
    if(++directories>MAX_FILES)throw new Error('Experiment directory limit exceeded');
    const dir=await fs.opendir(path.join(root,...relative.split('/').filter(Boolean)));
    for await(const entry of dir){
      check();
      const name=relative?relative+'/'+entry.name:entry.name;assertSafeRestorePath(name);
      if(entry.isSymbolicLink())throw new Error('Experiment source contains a symbolic link');
      if(entry.isDirectory()){await visit(name);continue;}
      if(!entry.isFile()||entries.length>=MAX_FILES)throw new Error('Experiment file limit exceeded');
      const file=path.join(root,...name.split('/')),info=await fs.lstat(file);
      if(!info.isFile()||info.isSymbolicLink()||info.size>MAX_FILE||bytes+info.size>MAX_TOTAL)
        throw new Error('Experiment source exceeds its bounds');
      if(!samePath(await fs.realpath(path.dirname(file)),path.dirname(file)))throw new Error('Experiment source contains a path alias');
      const handle=await fs.open(file,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
      try{
        const stat=await handle.stat();if(!stat.isFile()||stat.size>MAX_FILE||bytes+stat.size>MAX_TOTAL)throw new Error('Experiment source exceeds its bounds');
        const data=Buffer.alloc(stat.size);let offset=0;
        while(offset<data.length){check();const read=await handle.read(data,offset,data.length-offset,offset);if(!read.bytesRead)throw new Error('Experiment source changed');offset+=read.bytesRead;}
        if((await handle.read(Buffer.alloc(1),0,1,offset)).bytesRead)throw new Error('Experiment source changed');
        bytes+=data.length;entries.push([name,hash(data)]);
      }finally{await handle.close();}
    }
  };
  await visit('');
  const manifest=Object.fromEntries(entries);
  if(canonicalManifestFingerprint(manifest)!==expected)throw new Error('Materialized endpoint fingerprint does not match');
  return manifest;
}

/** Build a disposable full copy with the selected file changes applied. */
export async function materializeCausalCandidate(
  goodRoot:string,badRoot:string,good:Manifest,bad:Manifest,investigation:RegressionInvestigation,selected:readonly string[],
  isCancelled:()=>boolean=()=>false,
  plan?:CausalChangePlan,
):Promise<{root:string;files:Manifest;dispose():Promise<void>}>{
  const check=()=>{if(isCancelled())throw new Error('Causal experiment cancelled or deadline exceeded');};
  check();
  const ids=new Set(selected);
  if(plan)assertCausalPlanInvestigation(plan,investigation);
  const allowed=new Set(plan?plan.units.map(unit=>unit.id):investigation.changes.map(change=>change.id));
  if(ids.size!==selected.length||selected.some(id=>!allowed.has(id)))
    throw new Error('Invalid causal candidate selection');
  const changes=new Map(investigation.changes.map(change=>[change.path,change]));
  const names=[...new Set([...Object.keys(good),...Object.keys(bad)])].sort();
  for(const name of names){
    check();
    assertSafeRestorePath(name);
    const a=Object.hasOwn(good,name)?good[name]:undefined,b=Object.hasOwn(bad,name)?bad[name]:undefined;
    const change=changes.get(name);
    if(a!==b&&(!change||change.beforeHash!==a||change.afterHash!==b)||a===b&&change)
      throw new Error('Causal changes do not match the endpoint manifests');
  }
  if(changes.size!==investigation.changes.length||[...changes.keys()].some(name=>!names.includes(name)))
    throw new Error('Invalid causal change list');
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-candidate-'));
  try{
    const entries:[string,string][]=[];let total=0;
    for(const name of names){
      check();
      const change=changes.get(name),units=plan&&change?plan.units.filter(unit=>unit.changeId===change.id):undefined;
      const useBad=!!change&&(units?units.some(unit=>unit.kind==='file'&&ids.has(unit.id)):ids.has(change.id));
      const source=useBad?bad:good,expected=Object.hasOwn(source,name)?source[name]:undefined;
      if(!expected)continue;
      let bytes=await readVerifiedCausalBytes(useBad?badRoot:goodRoot,name,expected);
      if(change&&units?.some(unit=>unit.kind==='hunk'&&ids.has(unit.id))){
        if(!change.beforeHash||!change.afterHash||units.some(unit=>unit.kind!=='hunk'))throw new Error('Invalid causal hunk selection');
        const target=await readVerifiedCausalBytes(badRoot,name,change.afterHash);
        bytes=await applyCausalHunks(change,bytes,target,units,ids);
      }
      check();
      total+=bytes.length;if(total>MAX_TOTAL||entries.length>=MAX_FILES)throw new Error('Causal candidate exceeds its bounds');
      const destination=path.join(root,...name.split('/'));
      await fs.mkdir(path.dirname(destination),{recursive:true,mode:0o700});
      check();
      await fs.writeFile(destination,bytes,{flag:'wx',mode:0o600});
      entries.push([name,createHash('sha256').update(bytes).digest('hex')]);
    }
    return {root,files:Object.fromEntries(entries),dispose:()=>fs.rm(root,{recursive:true,force:true})};
  }catch(error){
    try{await fs.rm(root,{recursive:true,force:true});}
    catch{throw new CandidateCleanupError(root);}
    throw error;
  }
}

/** Bind confirmation to the exact evidence, provider, test and budget. */
export function describeRegressionExperiment(investigation:RegressionInvestigation,provider:LinuxExperimentProvider,
  target:CausalExperimentTarget,options:CausalExperimentOptions,plan?:CausalChangePlan):string{
  validateExperimentTarget(target);checkOptions(options,provider);
  const profile=target.profile,python=profile&&resolveCausalPythonProfile(profile,provider);
  if(!profile||profile.id!==investigation.profileId||!python||python.framework!==(target.framework??'unittest')||python.testId!==target.testId||
    !verificationProfileFingerprint(profile)||investigation.profileMatch!=='same')
    throw new Error('Causal experiments require the matching Python test verification profile');
  if(investigation.excludedChanges||!investigation.changes.length||investigation.changes.length>128)
    throw new Error('Causal experiments require 1 to 128 eligible changes and no excluded changes');
  if(plan)assertCausalPlanInvestigation(plan,investigation);
  return hashContent(JSON.stringify({version:1,investigation,provider:provider.descriptor,
    target:{testId:target.testId,category:target.category,profileFingerprint:verificationProfileFingerprint(profile)},
    maxCalls:options.maxCalls,maxDurationMs:options.maxDurationMs,...(plan?{planFingerprint:plan.fingerprint}:{})}));
}

/** Run a confirmed investigation using the isolated Linux unittest provider. */
export async function runRegressionExperiment(history:HistoryStore,verification:VerificationStore,
  investigation:RegressionInvestigation,patterns:string[],provider:LinuxExperimentProvider,target:CausalExperimentTarget,
  options:CausalExperimentOptions,confirmation:string,plan?:CausalChangePlan):Promise<CausalExperimentResult>{
  if(describeRegressionExperiment(investigation,provider,target,options,plan)!==confirmation)
    throw new Error('Causal experiment confirmation does not match');
  const deadline=performance.now()+options.maxDurationMs;
  const cancelled=()=>!!options.isCancelled?.()||performance.now()>=deadline;
  if(cancelled())throw new Error('Causal experiment cancelled');
  const fresh=await buildRegressionInvestigation(history,verification,investigation.failingRunId,patterns);
  if(fresh.fingerprint!==investigation.fingerprint||JSON.stringify(fresh)!==JSON.stringify(investigation))
    throw new Error('Causal investigation changed; review it again');
  if(plan){
    const freshPlan=await buildCausalChangePlan(history,verification,investigation,patterns,plan.mode,cancelled);
    if(JSON.stringify(freshPlan)!==JSON.stringify(plan))throw new Error('Causal change plan changed; review it again');
  }
  const runs=await verification.runs(),goodRun=runs.find(run=>run.runId===investigation.passingRunId),
    badRun=runs.find(run=>run.runId===investigation.failingRunId);
  if(!goodRun?.after||!badRun?.after)throw new Error('Causal verification endpoints are unavailable');
  if(!goodRun.profileFingerprint||goodRun.profileFingerprint!==badRun.profileFingerprint||
    goodRun.profileFingerprint!==verificationProfileFingerprint(target.profile))
    throw new Error('Causal verification profiles lack matching configuration evidence');
  // Validate both endpoints before the materializer reads any content blobs.
  await assertCausalEndpointProvenance(history,investigation.sessionId,investigation.passingSequence,goodRun.after,patterns,cancelled);
  await assertCausalEndpointProvenance(history,investigation.sessionId,investigation.failingSequence,badRun.after,patterns,cancelled);
  if(cancelled())throw new Error('Causal experiment cancelled');
  const probe=await provider.probe(cancelled);
  if(probe.cleanup!=='complete')throw new Error('Linux experiment probe cleanup could not be confirmed'+(probe.cleanupPath?' at '+probe.cleanupPath:''));
  if(probe.outcome!=='pass')throw new Error('Linux experiment isolation is unavailable');
  const staged:Awaited<ReturnType<typeof materializeVerificationEndpoint>>[]=[];
  let cleanup:CausalExperimentResult['cleanup']='complete',cleanupPath:string|undefined;
  try{
    const good=await materializeVerificationEndpoint(history,verification,investigation.passingRunId,'after',{excludePatterns:patterns,isCancelled:cancelled});
    staged.push(good);
    if(cancelled())throw new Error('Causal experiment cancelled');
    const bad=await materializeVerificationEndpoint(history,verification,investigation.failingRunId,'after',{excludePatterns:patterns,isCancelled:cancelled});
    staged.push(bad);
    const [before,after]=await Promise.all([readCausalManifest(good.root,good.fingerprint,cancelled),readCausalManifest(bad.root,bad.fingerprint,cancelled)]);
    const sources=new Map<string,string[]>();let hintBytes=0;
    for(const change of investigation.changes){
      if(cancelled())throw new Error('Causal experiment cancelled');
      if(!change.path.endsWith('.py'))continue;
      const texts:string[]=[];
      for(const [root,expected] of [[good.root,change.beforeHash],[bad.root,change.afterHash]] as const){
        if(!expected)continue;
        const stat=await fs.lstat(path.join(root,...change.path.split('/')));
        if(!stat.isFile()||stat.size>128*1024||hintBytes+stat.size>8*1024*1024)continue;
        const bytes=await readVerifiedCausalBytes(root,change.path,expected,128*1024);
        hintBytes+=bytes.length;texts.push(bytes.toString('utf8'));
      }
      sources.set(change.id,texts);
    }
    const units=plan?plan.units:investigation.changes.map(change=>({id:change.id,changeId:change.id}));
    const dependencyGroups=await causalDependencyGroups(investigation.changes,units,sources,()=>cancelled()||performance.now()>=deadline);
    let targetSignature:string|undefined;
    const result=await minimizeCausalChanges(units.map(unit=>unit.id),async(units,shouldStop)=>{
      if(shouldStop()||cleanup!=='complete')return 'inconclusive';
      let candidate:Awaited<ReturnType<typeof materializeCausalCandidate>>;
      try{candidate=await materializeCausalCandidate(good.root,bad.root,before,after,investigation,units,()=>shouldStop()||cancelled(),plan);}
      catch(error){if(error instanceof CandidateCleanupError){cleanup='incomplete';cleanupPath=error.root;}return 'inconclusive';}
      try{
        const input={sourceRoot:candidate.root,files:candidate.files,testId:target.testId,category:target.category,
          ...(target.framework==='pytest'||target.framework==='doctest'?{framework:target.framework}:{})};
        if(target.framework==='pytest'&&!Object.hasOwn(candidate.files,target.testId.split('::')[0]!))return 'inconclusive';
        if(target.framework==='doctest'&&!hasDoctestManifestTarget(candidate.files,target.testId))return 'inconclusive';
        const run=await provider.run(input,provider.describe(input),()=>shouldStop()||cleanup!=='complete');
        if(run.cleanup!=='complete'){cleanup=run.cleanup;cleanupPath=run.cleanupPath;return 'inconclusive';}
        if(run.outcome==='target-failure'){
          if(!run.signature)return 'inconclusive';
          // Establish the signature only from the full failing endpoint.
          if(!targetSignature&&units.length===(plan?plan.units.length:investigation.changes.length))targetSignature=run.signature;
          if(!targetSignature||run.signature!==targetSignature)return 'other-failure';
        }
        return run.outcome;
      }finally{
        try{await candidate.dispose();}catch{cleanup='incomplete';cleanupPath=candidate.root;}
      }
    },{dependencyGroups,maxCalls:options.maxCalls,
      maxDurationMs:Math.max(1,Math.floor(deadline-performance.now())),isCancelled:()=>cancelled()||cleanup!=='complete'});
    return {...result,cleanup,...(cleanupPath?{cleanupPath}:{})};
  }finally{
    for(const item of staged.reverse()){
      try{await item.dispose();}catch{cleanup='incomplete';cleanupPath=item.root;}
    }
    // A failed endpoint cleanup must reach the caller even after a successful search.
    if(cleanup==='incomplete'&&cleanupPath&&staged.some(item=>item.root===cleanupPath))
      throw new Error('Causal endpoint cleanup failed at '+cleanupPath);
  }
}
