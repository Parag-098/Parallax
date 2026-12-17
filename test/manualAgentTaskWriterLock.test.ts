import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { ManualAgentTaskStore, validateManualTaskRecord } from '../src/core/manualAgentTasks';

describe('manual task writer coordination',()=>{
 const workspaceId='a'.repeat(64);
 const point={sessionId:'session-1',sequence:3,checkpointId:randomUUID()};
 let root:string,store:ManualAgentTaskStore;
 beforeEach(async()=>{
  root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'parallax-manual-lock-')));
  store=new ManualAgentTaskStore(root,workspaceId);
 });
 afterEach(async()=>{await fs.rm(root,{recursive:true,force:true});});
 it('serializes starts and permits only one finish',async()=>{
  const tasks=await Promise.all(Array.from({length:8},()=>new ManualAgentTaskStore(root,workspaceId).start('tool','task',point)));
  const outcomes=await Promise.allSettled([store.finish(tasks[0]!.id,'completed',point),store.finish(tasks[0]!.id,'failed',point)]);
  assert.equal(outcomes.filter(result=>result.status==='fulfilled').length,1);
  assert.equal((await store.list()).length,8);
  const row=(await store.list())[0]!.task;
  assert.throws(()=>validateManualTaskRecord({...row,extra:true},workspaceId,false));
  const end=(await store.list()).find(item=>item.end)?.end;
  assert.ok(end);assert.throws(()=>validateManualTaskRecord({...end,outcome:['completed']},workspaceId,true));
 });
 it('fails closed while maintenance owns the writer lock',async function(){
  this.timeout(5000);
  const task=await store.start('tool','task',point);
  const lock=path.join(root,'manual-agent-tasks-v1','.write-lock');await fs.mkdir(lock);
  const results=await Promise.allSettled([store.start('tool','another task',point),store.finish(task.id,'completed',point)]);
  assert.ok(results.every(result=>result.status==='rejected'));
  assert.equal((await store.list()).length,1);assert.equal((await store.list())[0]!.end,undefined);
  assert.ok((await fs.stat(lock)).isDirectory());await fs.rmdir(lock);
 });
 it('publishes a readable record while its temporary link remains',async()=>{
  const nativeFs=require('fs/promises') as typeof fs,link=nativeFs.link;
  let published!:()=>void,release!:()=>void;
  const visible=new Promise<void>(resolve=>{published=resolve;}),resume=new Promise<void>(resolve=>{release=resolve;});
  nativeFs.link=async (from,to)=>{
   await link(from,to);
   if(String(to).endsWith('.start.json')){published();await resume;}
  };
  const pending=store.start('tool','task',point);
  try{
   await visible;
   const rows=await store.list();assert.equal(rows.length,1);
   const file=path.join(root,'manual-agent-tasks-v1',rows[0]!.task.id+'.start.json');
   assert.equal((await fs.stat(file)).nlink,2);
  }finally{release();nativeFs.link=link;await pending;}
  assert.equal((await fs.stat(path.join(root,'manual-agent-tasks-v1',(await store.list())[0]!.task.id+'.start.json'))).nlink,1);
 });
 it('recovers only a matching temporary hard link after an interrupted publication',async()=>{
  const task=await store.start('tool','task',point),dir=path.join(root,'manual-agent-tasks-v1');
  const file=path.join(dir,task.id+'.start.json'),temp=path.join(dir,randomUUID()+'.tmp');
  await fs.link(file,temp);assert.equal((await store.list()).length,1);
  await store.start('tool','next',point);
  assert.equal((await fs.stat(file)).nlink,1);await assert.rejects(fs.stat(temp),{code:'ENOENT'});
 });
 it('rejects a substituted temporary record during publication',async()=>{
  const nativeFs=require('fs/promises') as typeof fs,link=nativeFs.link;
  let swapped=false;
  nativeFs.link=async (from,to)=>{
   if(!swapped&&String(to).endsWith('.start.json')){
    swapped=true;await fs.rename(from,String(from)+'.original');await fs.writeFile(from,'{}');
   }
   await link(from,to);
  };
  try{await assert.rejects(store.start('tool','task',point),/publication changed/);assert.equal(swapped,true);}
  finally{nativeFs.link=link;}
 });
 it('never publishes into a replacement directory during a swap',async function(){
  if(process.platform!=='linux')this.skip();
  const nativeFs=require('fs/promises') as typeof fs,rename=nativeFs.rename,link=nativeFs.link;
  const dir=path.join(root,'manual-agent-tasks-v1'),moved=path.join(root,'moved');
  let swapped=false;
  nativeFs.link=async (from,to)=>{
   if(!swapped&&String(to).endsWith('.start.json')){
    swapped=true;await rename(dir,moved);await fs.mkdir(dir);
   }
   await link(from,to);
  };
  try{
   await assert.rejects(store.start('tool','task',point),/directory changed/);
   assert.equal(swapped,true);assert.deepEqual(await fs.readdir(dir),[]);
  }finally{nativeFs.link=link;}
 });
 it('pins list reads and rejects a replaced directory',async function(){
  if(process.platform!=='linux')this.skip();
  await store.start('tool','task',point);
  const nativeFs=require('fs/promises') as typeof fs,opendir=nativeFs.opendir;
  const dir=path.join(root,'manual-agent-tasks-v1'),moved=path.join(root,'moved');let swapped=false;
  nativeFs.opendir=async (...args:Parameters<typeof fs.opendir>)=>{
   if(!swapped&&String(args[0]).startsWith('/proc/self/fd/')){
    swapped=true;await fs.rename(dir,moved);await fs.mkdir(dir);
   }
   return opendir(...args);
  };
  try{await assert.rejects(store.list(),/directory changed/);assert.equal(swapped,true);}
  finally{nativeFs.opendir=opendir;}
 });
});
