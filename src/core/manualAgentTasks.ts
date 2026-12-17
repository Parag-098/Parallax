import * as fs from 'fs/promises';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { containsLikelySecret } from './secretDetection';

export interface ManualTaskPoint {sessionId:string;sequence:number;checkpointId:string;}
export interface ManualAgentTask {
 schemaVersion:1;id:string;workspaceId:string;agent:string;description:string;startedAt:number;start:ManualTaskPoint;
}
export interface ManualTaskEnd {schemaVersion:1;id:string;workspaceId:string;endedAt:number;outcome:'completed'|'failed'|'interrupted';end:ManualTaskPoint;}
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const ID=/^[\w-]{1,128}$/;
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const fields=(v:Record<string,unknown>,names:string[])=>Object.keys(v).length===names.length&&Object.keys(v).every(k=>names.includes(k));
const timestamp=(v:unknown)=>Number.isSafeInteger(v)&&Number(v)>=0&&Number(v)<=8_640_000_000_000_000;
export function validManualTaskLabel(v:unknown,max:number):v is string{
 return typeof v==='string'&&!!v.trim()&&v.length<=max&&!/[\x00-\x1f\x7f]/.test(v)&&!containsLikelySecret(v);
}
function validPoint(v:unknown):v is ManualTaskPoint{
 return obj(v)&&fields(v,['sessionId','sequence','checkpointId'])&&typeof v.sessionId==='string'&&ID.test(v.sessionId)&&
  Number.isSafeInteger(v.sequence)&&Number(v.sequence)>=2&&typeof v.checkpointId==='string'&&UUID.test(v.checkpointId);
}
function validate(v:unknown,workspaceId:string,end:boolean):asserts v is ManualAgentTask|ManualTaskEnd{
 if(!obj(v)||v.schemaVersion!==1||v.workspaceId!==workspaceId||typeof v.id!=='string'||!UUID.test(v.id))throw new Error('Invalid manual task');
 if(end){
  if(!fields(v,['schemaVersion','id','workspaceId','endedAt','outcome','end'])||!timestamp(v.endedAt)||
   !['completed','failed','interrupted'].includes(String(v.outcome))||!validPoint(v.end))throw new Error('Invalid manual task end');
 }else if(!fields(v,['schemaVersion','id','workspaceId','agent','description','startedAt','start'])||
  !validManualTaskLabel(v.agent,64)||!validManualTaskLabel(v.description,256)||!timestamp(v.startedAt)||!validPoint(v.start))
  throw new Error('Invalid manual task start');
}

/** Explicit user-reported boundaries. Immutable records never alter the history stream. */
export class ManualAgentTaskStore {
 private readonly dir:string;
 constructor(root:string,private readonly workspaceId:string){
  if(!path.isAbsolute(root)||!/^[a-f0-9]{64}$/.test(workspaceId))throw new Error('Invalid manual task storage');
  this.dir=path.join(root,'manual-agent-tasks-v1');
 }
 private async directory(create:boolean):Promise<boolean>{
  if(create)await fs.mkdir(this.dir,{mode:0o700}).catch(e=>{if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;});
  try{const stat=await fs.lstat(this.dir);if(!stat.isDirectory()||stat.isSymbolicLink())throw new Error('Invalid manual task directory');return true;}
  catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return false;throw e;}
 }
 private async read(id:string,end:boolean):Promise<ManualAgentTask|ManualTaskEnd>{
  if(!UUID.test(id))throw new Error('Invalid manual task ID');
  const file=path.join(this.dir,`${id}.${end?'end':'start'}.json`),stat=await fs.lstat(file);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size>4096)throw new Error('Invalid manual task file');
  const handle=await fs.open(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0));
  try{
   const info=await handle.stat();if(!info.isFile()||info.size>4096)throw new Error('Invalid manual task file');
   const bytes=Buffer.alloc(info.size);let offset=0;
   while(offset<bytes.length){const r=await handle.read(bytes,offset,bytes.length-offset,offset);if(!r.bytesRead)throw new Error('Manual task changed');offset+=r.bytesRead;}
   if((await handle.read(Buffer.alloc(1),0,1,bytes.length)).bytesRead)throw new Error('Manual task changed');
   const value:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));validate(value,this.workspaceId,end);
   if(value.id!==id)throw new Error('Manual task identity mismatch');return value;
  }finally{await handle.close();}
 }
 private async publish(value:ManualAgentTask|ManualTaskEnd,end:boolean):Promise<void>{
  validate(value,this.workspaceId,end);await this.directory(true);
  const temp=path.join(this.dir,`${randomUUID()}.tmp`),target=path.join(this.dir,`${value.id}.${end?'end':'start'}.json`);
  const handle=await fs.open(temp,'wx',0o600);
  try{await handle.writeFile(JSON.stringify(value),'utf8');await handle.sync();await handle.close();await fs.link(temp,target);}
  finally{await handle.close().catch(()=>undefined);await fs.unlink(temp).catch(()=>undefined);}
 }
 async start(agent:string,description:string,point:ManualTaskPoint):Promise<ManualAgentTask>{
  if((await this.list()).length>=500)throw new Error('Manual task storage exceeds its limit');
  const task:ManualAgentTask={schemaVersion:1,id:randomUUID(),workspaceId:this.workspaceId,agent:agent.trim(),description:description.trim(),startedAt:Date.now(),start:point};
  await this.publish(task,false);return task;
 }
 async finish(id:string,outcome:ManualTaskEnd['outcome'],point:ManualTaskPoint):Promise<ManualTaskEnd>{
  if(!await this.directory(false))throw new Error('Manual task unavailable');
  const task=await this.read(id,false) as ManualAgentTask;
  if(point.sessionId===task.start.sessionId&&point.sequence<task.start.sequence)throw new Error('Invalid task endpoint');
  const end:ManualTaskEnd={schemaVersion:1,id,workspaceId:this.workspaceId,endedAt:Date.now(),outcome,end:point};
  if(end.endedAt<task.startedAt)throw new Error('Invalid task time');
  await this.publish(end,true);return end;
 }
 async list():Promise<{task:ManualAgentTask;end?:ManualTaskEnd}[]>{
  if(!await this.directory(false))return[];
  const rows:{task:ManualAgentTask;end?:ManualTaskEnd}[]=[];let entries=0;
  for await(const entry of await fs.opendir(this.dir)){
   if(++entries>1500)throw new Error('Manual task storage exceeds its limit');
   const match=/^(.+)\.start\.json$/.exec(entry.name);if(!match||!UUID.test(match[1]!))continue;
   const task=await this.read(match[1]!,false) as ManualAgentTask;
   let end:ManualTaskEnd|undefined;
   try{end=await this.read(task.id,true) as ManualTaskEnd;}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
   if(end&&(end.endedAt<task.startedAt||end.end.sessionId===task.start.sessionId&&end.end.sequence<task.start.sequence))throw new Error('Invalid manual task interval');
   rows.push({task,...(end?{end}:{})});if(rows.length>500)throw new Error('Manual task storage exceeds its limit');
  }
  return rows.sort((a,b)=>b.task.startedAt-a.task.startedAt||a.task.id.localeCompare(b.task.id));
 }
}
