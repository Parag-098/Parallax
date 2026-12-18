import * as fs from 'fs/promises';
import { constants } from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import type { CausalExperimentResult } from './causalExperiment';
import type { RegressionInvestigation } from './regressionInvestigation';
import { assertCausalPlanInvestigation, CausalChangePlan, validateCausalChangePlan } from './causalChangePlan';
import { assertHistoryActivityWritable } from './historyLinkedActivityWriter';
import { DevelopmentMemoryStore } from './developmentMemory';

const HASH=/^[a-f0-9]{64}$/,UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/,SESSION=/^[\w-]{1,128}$/;
const MAX_REPORTS=32;
export const MAX_CAUSAL_REPORT_BYTES=2*1024*1024;
const REASONS=new Set(['cancelled','deadline','budget','baseline','reproduction','unstable','unknown-removal']);
const OUTCOMES=new Set(['pass','target-failure','other-failure','inconclusive']);
class InvalidCausalReportError extends Error {}
export interface StoredCausalResult {
  schemaVersion:1|2;id:string;workspaceId:string;sessionId:string;fingerprint:string;
  unitPlan?:CausalChangePlan;
  passingRunId:string;failingRunId:string;createdAt:number;result:CausalExperimentResult;
}
export function validateStoredCausalResult(value:unknown,workspaceId:string,id:string):StoredCausalResult{
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid causal result');
  const r=value as StoredCausalResult;
  if(Object.keys(r).some(k=>!['schemaVersion','id','workspaceId','sessionId','fingerprint','passingRunId','failingRunId','createdAt','result','unitPlan'].includes(k))||
    ![1,2].includes(r.schemaVersion)||r.schemaVersion===1&&r.unitPlan!==undefined||r.schemaVersion===2&&!r.unitPlan||r.id!==id||!UUID.test(id)||r.workspaceId!==workspaceId||
    typeof r.sessionId!=='string'||!SESSION.test(r.sessionId)||typeof r.fingerprint!=='string'||!HASH.test(r.fingerprint)||
    typeof r.passingRunId!=='string'||!SESSION.test(r.passingRunId)||typeof r.failingRunId!=='string'||!SESSION.test(r.failingRunId)||
    !Number.isSafeInteger(r.createdAt)||r.createdAt<0)throw new Error('Invalid causal result identity');
  if(r.unitPlan){validateCausalChangePlan(r.unitPlan);if(r.unitPlan.investigationFingerprint!==r.fingerprint)throw new Error('Invalid causal result plan');}
  const result=r.result;
  const units=(v:unknown):v is string[]=>Array.isArray(v)&&v.length<=128&&new Set(v).size===v.length&&v.every(x=>typeof x==='string'&&HASH.test(x));
  if(!result||typeof result!=='object'||Object.keys(result).some(k=>!['status','units','reason','observations','cleanup'].includes(k))||
    !['one-minimal','inconclusive'].includes(result.status)||!['complete','unknown','incomplete'].includes(result.cleanup)||
    !units(result.units)||result.reason!==undefined&&!REASONS.has(result.reason)||
    !Array.isArray(result.observations)||result.observations.length>200||
    result.observations.some(row=>!row||Object.keys(row).some(k=>!['units','outcome'].includes(k))||!units(row.units)||!OUTCOMES.has(row.outcome)))
    throw new Error('Invalid causal result evidence');
  if(r.unitPlan){
    const allowed=new Set(r.unitPlan.units.map(unit=>unit.id));
    if([...result.units,...result.observations.flatMap(row=>row.units)].some(id=>!allowed.has(id)))
      throw new Error('Unknown causal result unit');
  }
  if(result.status==='one-minimal'){
    if(!result.units.length||result.reason!==undefined)throw new Error('Invalid minimality evidence');
    const key=(ids:readonly string[])=>[...ids].sort().join(',');
    const observations=new Map<string,string[]>();
    for(const row of result.observations){
      const id=key(row.units),values=observations.get(id)??[];values.push(row.outcome);observations.set(id,values);
    }
    const confirmed=(ids:readonly string[],outcome:string)=>{
      const values=observations.get(key(ids));return !!values&&values.length>=2&&values.every(value=>value===outcome);
    };
    if(!confirmed([],'pass')||!confirmed(result.units,'target-failure')||
      result.units.some(id=>!confirmed(result.units.filter(unit=>unit!==id),'pass')))
      throw new Error('Invalid minimality evidence');
  }
  return r;
}

/** Bounded local evidence. Stored results never authorize a recovery operation. */
export class CausalResultStore {
  private readonly directory:string;
  constructor(root:string,private readonly workspaceId:string){
    if(!path.isAbsolute(root)||!HASH.test(workspaceId))throw new Error('Invalid causal result storage');
    this.directory=path.join(root,'causal-results-v1');
  }
  private async ensure(create:boolean):Promise<boolean>{
    if(create)await fs.mkdir(this.directory).catch(error=>{if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;});
    try{const stat=await fs.lstat(this.directory);if(!stat.isDirectory()||stat.isSymbolicLink())throw new Error('Invalid causal result directory');return true;}
    catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return false;throw error;}
  }
  private async read(id:string):Promise<StoredCausalResult>{
    if(!UUID.test(id))throw new Error('Invalid causal result ID');
    const file=path.join(this.directory,id+'.json'),prior=await fs.lstat(file);
    if(!prior.isFile()||prior.isSymbolicLink()||prior.nlink!==1)throw new Error('Invalid causal result file');
    if(prior.size>MAX_CAUSAL_REPORT_BYTES)throw new InvalidCausalReportError('Causal result exceeds its size limit');
    const handle=await fs.open(file,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
    try{
      const stat=await handle.stat();
      if(!stat.isFile()||stat.nlink!==1||stat.dev!==prior.dev||stat.ino!==prior.ino||stat.size>MAX_CAUSAL_REPORT_BYTES)throw new Error('Causal result changed');
      const bytes=Buffer.alloc(stat.size);let offset=0;
      while(offset<bytes.length){const n=await handle.read(bytes,offset,bytes.length-offset,offset);if(!n.bytesRead)throw new Error('Causal result changed');offset+=n.bytesRead;}
      if((await handle.read(Buffer.alloc(1),0,1,offset)).bytesRead)throw new Error('Causal result changed');
      try{return validateStoredCausalResult(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)) as unknown,this.workspaceId,id);}
      catch{throw new InvalidCausalReportError('Invalid causal result content');}
    }finally{await handle.close();}
  }

  /** Read one validated report from this workspace without creating storage. */
  async get(id:string):Promise<StoredCausalResult|undefined>{
    if(!UUID.test(id)||!await this.ensure(false))return undefined;
    try{return await this.read(id);}
    catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw error;}
  }
  async list():Promise<{reports:StoredCausalResult[];unavailable:number;unreadableIds:string[]}>{
    if(!await this.ensure(false))return {reports:[],unavailable:0,unreadableIds:[]};
    const reports:StoredCausalResult[]=[],unreadableIds:string[]=[];let unavailable=0,entries=0;
    const directory=await fs.opendir(this.directory);
    for await(const entry of directory){
      if(++entries>MAX_REPORTS+8)throw new Error('Causal result directory exceeds its limit');
      if(!entry.name.endsWith('.json'))continue;
      const id=entry.name.slice(0,-5);
      try{reports.push(await this.read(id));}catch{unavailable++;if(UUID.test(id))unreadableIds.push(id);}
    }
    return {reports:reports.sort((a,b)=>b.createdAt-a.createdAt||b.id.localeCompare(a.id)),unavailable,unreadableIds};
  }
  private async locked<T>(action:()=>Promise<T>):Promise<T>{
    await assertHistoryActivityWritable(path.dirname(this.directory),this.workspaceId);
    await this.ensure(true);
    const lock=path.join(this.directory,'.write-lock');let acquired=false;
    for(let i=0;i<20;i++){
      try{await fs.mkdir(lock);acquired=true;break;}
      catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;await new Promise(resolve=>setTimeout(resolve,50));}
    }
    if(!acquired)throw new Error('Causal result storage is busy or has an abandoned lock');
    try{
      // Pending history operations fence cleanup as well as report publication.
      await assertHistoryActivityWritable(path.dirname(this.directory),this.workspaceId);
      const dir=await fs.opendir(this.directory);let count=0;
      for await(const entry of dir){
        if(++count>MAX_REPORTS+32)throw new Error('Causal result directory exceeds its limit');
        const id=entry.name.endsWith('.tmp')?entry.name.slice(0,-4):'';
        if(!UUID.test(id))continue;
        const file=path.join(this.directory,entry.name),stat=await fs.lstat(file);
        if(stat.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1)await fs.unlink(file);
      }
      return await action();
    }
    finally{await fs.rmdir(lock);}
  }
  async add(investigation:RegressionInvestigation,result:CausalExperimentResult,unitPlan?:CausalChangePlan):Promise<void>{
    await this.locked(async()=>{
      await assertHistoryActivityWritable(path.dirname(this.directory),this.workspaceId);
      const {reports,unavailable}=await this.list();
      if(unavailable||reports.length>=MAX_REPORTS)throw new Error('Causal result storage is full or contains unreadable reports');
      const id=randomUUID();
      if(unitPlan)assertCausalPlanInvestigation(unitPlan,investigation);
      const allowed=new Set(unitPlan?unitPlan.units.map(unit=>unit.id):investigation.changes.map(change=>change.id));
      if([...result.units,...result.observations.flatMap(row=>row.units)].some(unit=>!allowed.has(unit)))
        throw new Error('Causal result references an unknown change');
      // Cleanup paths can contain private host paths and are shown only to the current user.
      const {cleanupPath:_path,...safeResult}=result;
      const report=validateStoredCausalResult({schemaVersion:unitPlan?2:1,...(unitPlan?{unitPlan}:{}),id,workspaceId:this.workspaceId,sessionId:investigation.sessionId,
        fingerprint:investigation.fingerprint,passingRunId:investigation.passingRunId,failingRunId:investigation.failingRunId,
        createdAt:Date.now(),result:safeResult},this.workspaceId,id);
      const bytes=Buffer.from(JSON.stringify(report),'utf8');
      await assertHistoryActivityWritable(path.dirname(this.directory),this.workspaceId,investigation.sessionId);
      if(bytes.length>MAX_CAUSAL_REPORT_BYTES)throw new Error('Causal result exceeds its storage limit');
      const temp=path.join(this.directory,id+'.tmp'),file=path.join(this.directory,id+'.json');
      const handle=await fs.open(temp,'wx',0o600);
      try{await handle.writeFile(bytes);await handle.sync();await handle.close();
        await assertHistoryActivityWritable(path.dirname(this.directory),this.workspaceId,investigation.sessionId);
        await fs.rename(temp,file);}
      finally{await handle.close().catch(()=>undefined);await fs.unlink(temp).catch(()=>undefined);}
    });
  }
  async remove(id:string):Promise<void>{
    if(!UUID.test(id))throw new Error('Invalid causal result ID');
    await new DevelopmentMemoryStore(path.dirname(this.directory),this.workspaceId).withUnreferencedCausalReport(id,()=>this.locked(async()=>{
      await this.read(id);
      await assertHistoryActivityWritable(path.dirname(this.directory),this.workspaceId);
      await fs.unlink(path.join(this.directory,id+'.json'));
    }));
  }
  async removeUnreadable(id:string):Promise<void>{
    if(!UUID.test(id))throw new Error('Invalid causal result ID');
    await new DevelopmentMemoryStore(path.dirname(this.directory),this.workspaceId).withUnreferencedCausalReport(id,()=>this.locked(async()=>{
      await assertHistoryActivityWritable(path.dirname(this.directory),this.workspaceId);
      const file=path.join(this.directory,id+'.json'),before=await fs.lstat(file);
      if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1)throw new Error('Invalid causal result file');
      let invalid=false;
      try{await this.read(id);}catch(error){if(!(error instanceof InvalidCausalReportError))throw error;invalid=true;}
      if(!invalid)throw new Error('Report is readable; use the normal delete action');
      const stat=await fs.lstat(file);
      if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.dev!==before.dev||stat.ino!==before.ino||
        stat.size!==before.size||stat.mtimeMs!==before.mtimeMs||stat.ctimeMs!==before.ctimeMs)
        throw new Error('Causal result changed');
      await fs.unlink(file);
    }));
  }
}
