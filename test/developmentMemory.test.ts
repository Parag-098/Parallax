import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { hashContent } from '../src/core/content';
import { DevelopmentMemoryStore, MemoryEvidence, searchMemoryNotes, exportMemoryNotes, MemoryCategory } from '../src/core/developmentMemory';

describe('local development notes',()=>{
 const workspace=hashContent('memory workspace');
 const evidence:MemoryEvidence={kind:'event',sessionId:'session-1',sequence:2,eventId:'event-2'};
 async function fixture(){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-memory-'));
  return{root,memory:new DevelopmentMemoryStore(root,workspace),close:()=>fs.rm(root,{recursive:true,force:true})};
 }
 it('rejects a directory without a stable filesystem identity',async()=>{
  const f=await fixture(),filesystem=require('fs/promises') as typeof fs,original=filesystem.lstat;
  filesystem.lstat=(async(...args:unknown[])=>{
   const stat=await Reflect.apply(original,filesystem,args);
   if(String(args[0]).endsWith('memory-v1')&&typeof args[1]==='object'&&args[1]!==null&&(args[1] as {bigint?:boolean}).bigint)
    Object.defineProperty(stat,'ino',{value:0n});
   return stat;
  }) as typeof filesystem.lstat;
  try{
   await fs.mkdir(path.join(f.root,'memory-v1'));
   await assert.rejects(f.memory.list(),/stable storage identity/);
  }finally{filesystem.lstat=original;await f.close();}
 });
 it('preserves old notes alongside categorized knowledge and exports only available evidence',async()=>{
  const f=await fixture();
  try{
   const old=await f.memory.add('Old note',evidence,async()=>true);
   const decision=await f.memory.add('Use a bounded parser',evidence,async()=>true,'decision');
   const failure=await f.memory.add('Parser failed', {kind:'verification',runId:'missing'},async()=>true,'failure');
   const page=await f.memory.list();
   assert.equal(old.schemaVersion,1);assert.equal(decision.schemaVersion,2);
   assert.deepEqual(searchMemoryNotes(page.notes,'PARSER','decision'),[decision]);
   assert.deepEqual(searchMemoryNotes(page.notes,'','note'),[old]);
   const result=await exportMemoryNotes(page.notes,async e=>e.kind==='event');
   assert.equal(result.omitted,1);assert.ok(!result.notes.some(n=>n.id===failure.id));
   await assert.rejects(exportMemoryNotes(page.notes,async()=>true,()=>true),/cancelled/);
   await assert.rejects(f.memory.add('invalid',evidence,async()=>true,'bogus' as MemoryCategory),/Invalid/);
  }finally{await f.close();}
 });
 it('stores searchable structured decisions with evidence and preserves older notes',async()=>{
  const f=await fixture();
  try{
   const legacy=await f.memory.add('Legacy decision',evidence,async()=>true,'decision');
   const details={rationale:'Bound memory consumption',alternatives:'Streaming parser',consequences:'More disk reads'};
   const decision=await f.memory.add('Use bounded snapshots',evidence,async()=>true,'decision',details);
   details.rationale='Changed after saving';
   assert.equal(decision.schemaVersion,3);assert.equal(decision.decision?.rationale,'Bound memory consumption');
   const page=await f.memory.list();assert.equal(page.unavailable,0);
   assert.deepEqual(searchMemoryNotes(page.notes,'STREAMING','decision'),[decision]);
   assert.deepEqual(searchMemoryNotes(page.notes,'legacy','decision'),[legacy]);
   const exported=await exportMemoryNotes(page.notes,async()=>true);
   assert.deepEqual(exported.notes.find(note=>note.id===decision.id)?.decision,decision.decision);
   await assert.rejects(f.memory.add('Bad category',evidence,async()=>true,'note',details),/Invalid decision/);
   await assert.rejects(f.memory.add('Missing rationale',evidence,async()=>true,'decision',{...details,rationale:' '}),/Invalid decision/);
   await assert.rejects(f.memory.add('Secret',evidence,async()=>true,'decision',{...details,alternatives:`ghp_${'A'.repeat(36)}`}),/Invalid decision/);
   await assert.rejects(f.memory.add('Too large',evidence,async()=>true,'decision',{...details,consequences:'x'.repeat(1001)}),/Invalid decision/);
   await assert.rejects(f.memory.add('Missing evidence',evidence,async()=>false,'decision',details),/unavailable/);
   const file=path.join(f.root,'memory-v1',decision.id+'.json');
   await fs.writeFile(file,JSON.stringify({...decision,decision:{...decision.decision,unexpected:'field'}}));
   assert.equal((await f.memory.list()).unavailable,1);
  }finally{await f.close();}
 });
 it('keeps note storage private on POSIX',async function(){
  if(process.platform==='win32')this.skip();
  const f=await fixture();
  try{
   const note=await f.memory.add('private note',evidence,async()=>true);
   const dir=path.join(f.root,'memory-v1');
   assert.equal((await fs.stat(dir)).mode&0o077,0);
   assert.equal((await fs.stat(path.join(dir,note.id+'.json'))).mode&0o077,0);
  }finally{await f.close();}
 });
 it('stores only explicit notes and references, and removes a selected note',async()=>{
  const f=await fixture();
  try{
   assert.deepStrictEqual(await f.memory.list(),{notes:[],unavailable:0});
   assert.deepStrictEqual(await fs.readdir(f.root),[]);
   const note=await f.memory.add('  Investigate the parser change  ',evidence,async()=>true);
   assert.strictEqual(note.text,'Investigate the parser change');
   const page=await f.memory.list();assert.deepStrictEqual(page.notes,[note]);assert.strictEqual(page.unavailable,0);
   const raw=await fs.readFile(path.join(f.root,'memory-v1',`${note.id}.json`),'utf8');
   assert.deepStrictEqual(JSON.parse(raw),note);
   await f.memory.remove(note.id);assert.deepStrictEqual(await f.memory.list(),{notes:[],unavailable:0});
  }finally{await f.close();}
 });
 it('rejects stale evidence, secrets, extra fields, and unsafe IDs',async()=>{
  const f=await fixture();
  try{
   await assert.rejects(f.memory.add('note',evidence,async()=>false),/unavailable/);
   await assert.rejects(f.memory.add(`ghp_${'A'.repeat(36)}`,evidence,async()=>true),/Invalid/);
   await assert.rejects(f.memory.add('note',{...evidence,extra:'source'} as MemoryEvidence,async()=>true),/Invalid/);
   await assert.rejects(f.memory.remove('../escape'),/Invalid/);
   assert.deepStrictEqual(await fs.readdir(f.root),[]);
  }finally{await f.close();}
 });
 it('serializes concurrent writers and isolates corrupt records',async()=>{
  const f=await fixture();
  try{
   const other=new DevelopmentMemoryStore(f.root,workspace);
   const notes=await Promise.all(Array.from({length:6},(_,i)=>(i%2?other:f.memory).add(`note ${i}`,{kind:'verification',runId:`run-${i}`},async()=>true)));
   assert.strictEqual(new Set(notes.map(n=>n.id)).size,6);
   await fs.writeFile(path.join(f.root,'memory-v1','invalid.json'),'not json');
   const page=await f.memory.list();assert.strictEqual(page.notes.length,6);assert.strictEqual(page.unavailable,1);
   assert.strictEqual((await new DevelopmentMemoryStore(f.root,hashContent('other')).list()).notes.length,0);
  }finally{await f.close();}
 });
 it('rechecks evidence after waiting for the writer lock and before publication',async()=>{
  const f=await fixture();
  try{
   await f.memory.add('existing',evidence,async()=>true);
   const dir=path.join(f.root,'memory-v1'),lock=path.join(dir,'.write-lock');await fs.mkdir(lock);
   let valid=true;
   const pending=f.memory.add('must not publish',evidence,async()=>valid);
   await new Promise(resolve=>setTimeout(resolve,75));valid=false;await fs.rmdir(lock);
   await assert.rejects(pending,/unavailable/);
   assert.deepStrictEqual((await f.memory.list()).notes.map(note=>note.text),['existing']);
  }finally{await f.close();}
 });
 it('removes a published note if the final evidence check throws',async()=>{
  const f=await fixture();
  try{
   let calls=0;
   await assert.rejects(f.memory.add('never retained',evidence,async()=>{if(++calls===4)throw new Error('unavailable');return true;}),/unavailable/);
   assert.deepStrictEqual(await f.memory.list(),{notes:[],unavailable:0});
  }finally{await f.close();}
 });
 it('cleans abandoned note temporary files only while holding the write lock',async()=>{
  const f=await fixture();
  try{
   await f.memory.add('existing',evidence,async()=>true);
   const dir=path.join(f.root,'memory-v1'),temp=path.join(dir,`${randomUUID()}.tmp`),other=path.join(dir,'keep.tmp');
   await fs.writeFile(temp,'partial');await fs.writeFile(other,'unrelated');
   await f.memory.add('next',evidence,async()=>true);
   await assert.rejects(fs.access(temp),{code:'ENOENT'});assert.strictEqual(await fs.readFile(other,'utf8'),'unrelated');
  }finally{await f.close();}
 });
 it('rejects a linked note and refuses an abandoned write lock',async()=>{
  const f=await fixture();
  try{
   const note=await f.memory.add('note',evidence,async()=>true),dir=path.join(f.root,'memory-v1');
   await fs.mkdir(path.join(dir,'.write-lock'));
   await assert.rejects(f.memory.add('second',evidence,async()=>true),/lock/);
   await fs.rmdir(path.join(dir,'.write-lock'));
   const file=path.join(dir,`${note.id}.json`);await fs.unlink(file);
   try{await fs.symlink(path.join(f.root,'missing'),file);}catch(error){
    if(['EPERM','EACCES','ENOSYS'].includes((error as NodeJS.ErrnoException).code??''))return;throw error;
   }
   assert.strictEqual((await f.memory.list()).unavailable,1);
   await assert.rejects(f.memory.remove(note.id),/Invalid/);
  }finally{await f.close();}
 });
});
