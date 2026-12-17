import { Checkpoint, HistoryEvent } from './model';

/** Explicit IDs support checkpoints created for earlier verified positions. */
export function checkpointMatchesEvent(checkpoint:Checkpoint,event:HistoryEvent):boolean{
 if(event.kind!=='checkpoint'||checkpoint.workspaceId!==event.workspaceId||checkpoint.sessionId!==event.sessionId||
  checkpoint.name!==event.name||!Number.isSafeInteger(checkpoint.sequence)||checkpoint.sequence<0||checkpoint.sequence>=event.sequence)return false;
 const id=event.metadata?.checkpointId;
 return id===undefined?checkpoint.sequence+1===event.sequence:id===checkpoint.id;
}
