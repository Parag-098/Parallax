import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { hashContent } from '../src/core/content';
import { ManualAgentTaskStore, validManualTaskLabel } from '../src/core/manualAgentTasks';

describe('manual agent tasks',()=>{
 it('records explicit boundaries and outcomes without rewriting starts',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-manual-'));
  try{
   const store=new ManualAgentTaskStore(root,hashContent('manual'));
   const point={sessionId:'session-1',sequence:3,checkpointId:randomUUID()};
   assert.deepStrictEqual(await store.list(),[]);
   const task=await store.start('Local tool','Investigate parser',point);
   const file=path.join(root,'manual-agent-tasks-v1',`${task.id}.start.json`),original=await fs.readFile(file);
   await assert.rejects(store.finish(task.id,'completed',{...point,sequence:2}),/endpoint/);
   const end=await store.finish(task.id,'failed',{...point,sequence:10,checkpointId:randomUUID()});
   await assert.rejects(store.finish(task.id,'completed',point));
   assert.deepStrictEqual(await fs.readFile(file),original);
   assert.deepStrictEqual(await store.list(),[{task,end}]);
   await assert.rejects(new ManualAgentTaskStore(root,hashContent('other')).list(),/Invalid manual task/);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
 it('rejects unsafe labels, identifiers, and malformed records',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-manual-'));
  try{
   const store=new ManualAgentTaskStore(root,hashContent('manual'));
   const point={sessionId:'session-1',sequence:3,checkpointId:randomUUID()};
   assert.equal(validManualTaskLabel(`ghp_${'A'.repeat(36)}`,64),false);
   await assert.rejects(store.start('tool','bad\ninput',point));
   await assert.rejects(store.start('tool','task',{...point,sessionId:'../escape'}));
   const task=await store.start('tool','task',point);
   await assert.rejects(store.finish('../escape','failed',point));
   const file=path.join(root,'manual-agent-tasks-v1',`${task.id}.start.json`);
   await fs.writeFile(file,'{bad');await assert.rejects(store.list());
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
});
