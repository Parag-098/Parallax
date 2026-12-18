import { configurationKind } from './configurationHistory';

/** Suggest only a recorded endpoint with matching, complete verification states. */
export function verifiedCheckpointSuggestion(input:{
  enabled:boolean; result:string; relation:string; linked:boolean; profileId:string;
}):string|undefined{
  if(!input.enabled||input.result!=='passed'||input.relation!=='exact'||!input.linked||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(input.profileId))return undefined;
  return `Verified: ${input.profileId}`;
}

/** Bound transient prompts and coalesce repeated runs at the same endpoint. */
export class CheckpointSuggestionClaims{
  private readonly seen=new Set<string>();
  claim(sessionId:string,sequence:number,name:string):boolean{
    const key=JSON.stringify([sessionId,sequence,name]);
    if(this.seen.has(key))return false;
    this.seen.add(key);
    if(this.seen.size>256)this.seen.delete(this.seen.values().next().value!);
    return true;
  }
}

export const CHECKPOINT_TRIGGERS=['before-recovery','after-recovery','before-experiment','interval','after-verification',
 'after-dependency-change','after-configuration-change','after-migration-change'] as const;
export type CheckpointTrigger=typeof CHECKPOINT_TRIGGERS[number];
export function checkpointTriggerEnabled(policy:unknown,trigger:CheckpointTrigger):boolean{
  return Array.isArray(policy)&&policy.every(item=>typeof item==='string'&&
    (CHECKPOINT_TRIGGERS as readonly string[]).includes(item))&&policy.includes(trigger);
}

/** Classify observed file mutations. Recovery backups are filtered by the caller. */
export function checkpointTransitions(input:{kind:string;path?:string;oldPath?:string}):CheckpointTrigger[]{
 if(!['create','modify','save','delete','rename'].includes(input.kind))return [];
 const kinds=[input.path,input.kind==='rename'?input.oldPath:undefined].filter((name):name is string=>!!name).map(configurationKind);
 const result:CheckpointTrigger[]=[];
 if(kinds.includes('migration'))result.push('after-migration-change');
 if(kinds.includes('dependency'))result.push('after-dependency-change');
 if(kinds.includes('configuration'))result.push('after-configuration-change');
 return result;
}

/** Coalesce each transition kind within a session for one minute. */
export class CheckpointTransitionClaims {
 private readonly last=new Map<string,number>();
 claim(sessionId:string,trigger:CheckpointTrigger,now=Date.now()):boolean{
  const key=JSON.stringify([sessionId,trigger]),previous=this.last.get(key);
  if(previous!==undefined&&now>=previous&&now-previous<60000)return false;
  this.last.delete(key);this.last.set(key,now);
  if(this.last.size>256)this.last.delete(this.last.keys().next().value!);
  return true;
 }
 release(sessionId:string,trigger:CheckpointTrigger):void{this.last.delete(JSON.stringify([sessionId,trigger]));}
}

/** Tracks observed file changes since the last automatic checkpoint in this session. */
export class CheckpointActivityTracker{
  private lastChange=0;
  observe(kind:string,sequence=Number.MAX_SAFE_INTEGER):void{
   if(['create','modify','save','delete','rename'].includes(kind))this.lastChange=Math.max(this.lastChange,sequence);
  }
  checkpoint(sequence=Number.MAX_SAFE_INTEGER):void{if(this.lastChange<=sequence)this.lastChange=0;}
  hasChanges():boolean{return this.lastChange>0;}
}
