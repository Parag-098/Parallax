import { randomUUID } from 'crypto';
import { HistoryEvent } from './model';
import { SerialQueue } from './serial';
import { HistoryStore } from './store';

export type HistoryEventInput=Pick<HistoryEvent,'kind'|'path'|'oldPath'|'contentHash'|'previousHash'|'name'|'metadata'>;
type EventAppendStore=Pick<HistoryStore,'append'|'hasEvent'>;

/** Keeps event sequence advancement tied to confirmed JSONL persistence. */
export class HistoryEventSequencer {
 private currentSequence=0;
 private blocked?:Error;
 private readonly queue=new SerialQueue();
 constructor(
  private readonly store:EventAppendStore,
  private readonly workspaceId:string,
  private readonly sessionId:string,
  private readonly maxEvents:()=>number,
  private readonly onPersistedAppendError:(error:unknown)=>void=()=>undefined,
 ){}
 get sequence():number{return this.currentSequence;}

 append(input:HistoryEventInput):Promise<void>{return this.queue.run(()=>this.appendSerial(input));}

 private async appendSerial(input:HistoryEventInput):Promise<void>{
  if(this.blocked)throw new Error(`Parallax event sequence is blocked after an unresolved append failure: ${this.blocked.message}`);
  // Leave the final representable sequence for session-end so event reconciliation never needs an out-of-range lookup.
  if(!Number.isSafeInteger(this.currentSequence)||this.currentSequence<0||this.currentSequence>=Number.MAX_SAFE_INTEGER-1||this.currentSequence>=Number.MAX_SAFE_INTEGER-2&&input.kind!=='session-end')throw new Error('Parallax event sequence exhausted');
  const nextSequence=this.currentSequence+1,event:HistoryEvent={schemaVersion:1,id:randomUUID(),workspaceId:this.workspaceId,sessionId:this.sessionId,sequence:nextSequence,timestamp:Date.now(),...input};
  try{await this.store.append(event,this.maxEvents());this.currentSequence=nextSequence;}
  catch(appendError){
   try{if(await this.store.hasEvent(this.sessionId,nextSequence,event.id)){this.currentSequence=nextSequence;this.onPersistedAppendError(appendError);return;}}
   catch(reconcileError){this.blocked=new AggregateError([appendError,reconcileError],'Could not determine whether the Parallax event append was persisted');throw this.blocked;}
   throw appendError;
  }
 }
}
