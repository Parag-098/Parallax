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

export const CHECKPOINT_TRIGGERS=['before-recovery','after-recovery','before-experiment','interval'] as const;
export type CheckpointTrigger=typeof CHECKPOINT_TRIGGERS[number];
export function checkpointTriggerEnabled(policy:unknown,trigger:CheckpointTrigger):boolean{
  return Array.isArray(policy)&&policy.every(item=>typeof item==='string'&&
    (CHECKPOINT_TRIGGERS as readonly string[]).includes(item))&&policy.includes(trigger);
}

/** Tracks observed file changes since the last automatic checkpoint in this session. */
export class CheckpointActivityTracker{
  private changed=false;
  observe(kind:string):void{if(['create','modify','save','delete','rename'].includes(kind))this.changed=true;}
  checkpoint():void{this.changed=false;}
  hasChanges():boolean{return this.changed;}
}
