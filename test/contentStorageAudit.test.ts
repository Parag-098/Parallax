import * as assert from 'assert';
import * as fs from 'fs/promises';
import { writeFileSync, utimesSync } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { auditContentStorage } from '../src/core/contentStorageAudit';

describe('read-only content storage audit',()=>{
 let root:string;
 const used='a'.repeat(64),unused='b'.repeat(64);
 beforeEach(async()=>{
  root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-content-audit-'));
  await fs.mkdir(path.join(root,'content'));
  await fs.writeFile(path.join(root,'content',used),'used');
  await fs.writeFile(path.join(root,'content',unused),'unused');
  await fs.writeFile(path.join(root,'events-one.jsonl'),JSON.stringify({contentHash:used})+'\n');
 });
 afterEach(async()=>{await fs.rm(root,{recursive:true,force:true});});
 it('reports only unreferenced names without modifying storage',async()=>{
  const before=await fs.readFile(path.join(root,'events-one.jsonl'),'utf8');
  const audit=await auditContentStorage(root);
  assert.equal(audit.complete,true);assert.equal(audit.contentFiles,2);assert.equal(audit.contentBytes,10);
  assert.deepEqual(audit.candidates,[unused]);assert.equal(audit.candidateBytes,6);assert.equal(audit.deletionSupported,false);
  assert.equal(await fs.readFile(path.join(root,'events-one.jsonl'),'utf8'),before);
  assert.equal(await fs.readFile(path.join(root,'content',unused),'utf8'),'unused');
 });
 it('includes nested metadata references and bounds reported candidates',async()=>{
  await fs.mkdir(path.join(root,'sidecar'));await fs.writeFile(path.join(root,'sidecar','data.json'),JSON.stringify({nested:[unused]}));
  assert.deepEqual((await auditContentStorage(root)).candidates,[]);
  await fs.writeFile(path.join(root,'content','c'.repeat(64)),'x');
  await fs.writeFile(path.join(root,'content','d'.repeat(64)),'y');
  const audit=await auditContentStorage(root,()=>false,{maxEntries:100,maxMetadataBytes:10000,maxFileBytes:10000,maxCandidates:1});
  assert.equal(audit.candidateCount,2);assert.equal(audit.candidates.length,1);assert.equal(audit.candidatesTruncated,true);
 });
 it('suppresses candidates on unknown, escaped or over-budget metadata',async()=>{
  const file=path.join(root,'unknown.bin');await fs.writeFile(file,'opaque');
  let audit=await auditContentStorage(root);assert.equal(audit.complete,false);assert.deepEqual(audit.candidates,[]);
  await fs.unlink(file);await fs.writeFile(path.join(root,'extra.json'),'{"value":"\\u0061"}');
  audit=await auditContentStorage(root);assert.equal(audit.complete,false);assert.deepEqual(audit.candidates,[]);
  audit=await auditContentStorage(root,()=>false,{maxEntries:1,maxMetadataBytes:1,maxFileBytes:1,maxCandidates:1});
  assert.equal(audit.complete,false);assert.deepEqual(audit.candidates,[]);
 });
 it('honors cancellation and rejects invalid limits',async()=>{
  await assert.rejects(auditContentStorage(root,()=>true),/cancelled/);
  await assert.rejects(auditContentStorage(root,()=>false,{maxEntries:0,maxMetadataBytes:1,maxFileBytes:1,maxCandidates:1}),/limits/);
 });
 it('suppresses candidates when root or content changes during the scan',async()=>{
  for(const target of ['root','content'] as const){
   let changed=false;
   const audit=await auditContentStorage(root,()=>{
    if(!changed){changed=true;writeFileSync(target==='root'?path.join(root,'new.json'):path.join(root,'content','c'.repeat(64)),'new');
     const future=new Date(Date.now()+10000);utimesSync(target==='root'?root:path.join(root,'content'),future,future);}
    return false;
   });
   assert.equal(audit.complete,false);assert.deepEqual(audit.candidates,[]);
   await fs.unlink(target==='root'?path.join(root,'new.json'):path.join(root,'content','c'.repeat(64)));
  }
 });
});
