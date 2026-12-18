import { strict as assert } from 'assert';
import { randomUUID } from 'crypto';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { DevelopmentMemoryStore } from '../src/core/developmentMemory';

describe('memory maintenance fencing',()=>{
 it('refuses writes while deletion is pending and resumes after recovery',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-memory-pending-'));
  try{
   const memory=new DevelopmentMemoryStore(root,'a'.repeat(64));
   const evidence={kind:'event' as const,sessionId:randomUUID(),sequence:3,eventId:randomUUID()};
   const note=await memory.add('Recorded note',evidence,async()=>true);
   const marker=path.join(root,'.parallax-history-deletion-pending');
   await fs.writeFile(marker,'pending');
   await assert.rejects(()=>memory.add('Another note',evidence,async()=>true),/History deletion is pending/);
   await assert.rejects(()=>memory.remove(note.id),/History deletion is pending/);
   assert.equal((await memory.list()).notes.length,1);
   await fs.unlink(marker);
   await memory.remove(note.id);
   assert.equal((await memory.list()).notes.length,0);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
});
