import * as assert from 'assert';
import { randomUUID } from 'crypto';
import { assertManualTaskHistory } from '../src/core/manualTaskMaintenance';
import type { ManualAgentTask } from '../src/core/manualAgentTasks';
import type { Checkpoint, HistoryEvent } from '../src/core/model';

describe('manual task checkpoint links',()=>{
 const workspaceId='a'.repeat(64),checkpointId=randomUUID(),sessionId=randomUUID();
 const point={sessionId,sequence:3,checkpointId};
 const task:ManualAgentTask={schemaVersion:1,id:randomUUID(),workspaceId,agent:'tool',description:'task',startedAt:10,start:point};
 const checkpoint:Checkpoint={id:checkpointId,workspaceId,sessionId,sequence:3,timestamp:10,name:'Before manual agent task'};
 const event:HistoryEvent={schemaVersion:1,id:randomUUID(),workspaceId,sessionId,sequence:4,timestamp:10,kind:'checkpoint',
  name:checkpoint.name,metadata:{checkpointId}};
 it('requires the exact checkpoint event',()=>{
  const checkpoints=new Map([[checkpointId,checkpoint]]);
  assert.doesNotThrow(()=>assertManualTaskHistory([{task}],checkpoints,new Map([[checkpointId,event]])));
  for(const wrong of [{...event,sequence:5},{...event,name:'other'},{...event,sessionId:'other'},
   {...event,metadata:{checkpointId:randomUUID()}}])
   assert.throws(()=>assertManualTaskHistory([{task}],checkpoints,new Map([[checkpointId,wrong]])),/Unlinked/);
 });
 it('rejects reuse across task boundaries',()=>{
  assert.throws(()=>assertManualTaskHistory([{task},{task:{...task,id:randomUUID()}}],
   new Map([[checkpointId,checkpoint]]),new Map([[checkpointId,event]])),/Duplicate/);
 });
});
