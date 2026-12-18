import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { hashContent } from '../src/core/content';
import { reconstructAt } from '../src/core/reconstruct';
import { HistoryStore, snapshotHash } from '../src/core/store';
import { projectSnapshotFiles, UnsupportedSnapshotProjection } from '../src/core/snapshotFileProjection';

const hash=hashContent('fixture');
async function* chunks(bytes:Buffer,size:number):AsyncGenerator<Uint8Array>{
 for(let offset=0;offset<bytes.length;offset+=size)yield bytes.subarray(offset,offset+size);
}
function fixture(complete:boolean,omittedPaths:string[]=[],truncated=false):Record<string,unknown>{
 const entries=['z.ts','2','10','é.ts','a"quote.ts','line'+String.fromCharCode(10)+'name.ts','__proto__','constructor','nested/λ.ts'].map(name=>[name,hash] as const);
 const files=Object.fromEntries(entries.sort(([a],[b])=>a.localeCompare(b)));
 return {schemaVersion:1,sessionId:'session',sequence:3,timestamp:1,files,
  ...(complete?{inventoryComplete:true}:{}),...(omittedPaths.length?{omittedPaths}:{}),
  ...(truncated?{omissionsTruncated:true}:{}),fingerprint:snapshotHash(files,complete,omittedPaths,truncated)};
}
describe('Streaming snapshot projection',()=>{
 it('validates canonical fingerprints across chunk boundaries and retains selected paths',async()=>{
  for(const [complete,omissions,truncated] of [[false,[],false],[true,[],false],[false,['z','a','a'],true],[true,['a'],true]] as [boolean,string[],boolean][]){
   const bytes=Buffer.from(JSON.stringify(fixture(complete,omissions,truncated)));
   for(const size of [1,7,64,65536]){
    const result=await projectSnapshotFiles(chunks(bytes,size),'session',3,new Set(['é.ts','__proto__','nested/λ.ts','absent']),20);
    assert.strictEqual(result.sequence,3);
    assert.deepStrictEqual([...result.files].sort(),[['__proto__',hash],['nested/λ.ts',hash],['é.ts',hash]].sort());
   }
  }
 });
 it('rejects corrupt, unsafe, oversized and malformed snapshots',async()=>{
  const valid=fixture(false),badHash={...valid,fingerprint:'0'.repeat(64)};
  const badPath={...valid,files:{'../outside':hash}};
  const badReference={...valid,files:{'a.ts':'bad'}};
  for(const value of [badHash,badPath,badReference,{...valid,sessionId:'other'},{...valid,sequence:2}]){
   await assert.rejects(()=>projectSnapshotFiles(chunks(Buffer.from(JSON.stringify(value)),3),'session',3,new Set(),20));
  }
  await assert.rejects(()=>projectSnapshotFiles(chunks(Buffer.from(JSON.stringify(valid)),5),'session',3,new Set(),2),/file limit/);
  for(const bytes of [Buffer.from('{'),Buffer.from('{"x":'),Buffer.from([0xff]),Buffer.from(JSON.stringify(valid)+'x')]){
   await assert.rejects(()=>projectSnapshotFiles(chunks(bytes,2),'session',3,new Set(),20));
  }
 });
 it('delegates noncanonical and duplicate keys to the legacy reader',async()=>{
  const valid=fixture(false),files=valid.files as Record<string,string>;
  const unsorted={...valid,files:Object.fromEntries(Object.entries(files).reverse())};
  for(const json of [JSON.stringify(unsorted),'{"schemaVersion":1,"schemaVersion":1}']){
   await assert.rejects(()=>projectSnapshotFiles(chunks(Buffer.from(json),11),'session',3,new Set(),20),UnsupportedSnapshotProjection);
  }
 });
 it('streams bounded unordered legacy files using the v1 key and duplicate semantics',async()=>{
  const files=Object.fromEntries([['z.ts',hash],['10',hash],['2',hash],['é.ts',hash],['__proto__',hash],['e\u0301.ts',hash]]);
  const value={schemaVersion:1,sessionId:'session',sequence:3,timestamp:1,files,
   inventoryComplete:true,fingerprint:snapshotHash(files,true)};
  // JSON.parse keeps the last value for a repeated key.
  const json=JSON.stringify(value).replace('"z.ts":','"z.ts":"'+'0'.repeat(64)+'","z.ts":');
  for(const size of [1,19,65536]){
   const result=await projectSnapshotFiles(chunks(Buffer.from(json),size),'session',3,new Set(['z.ts','2','__proto__']),20,true);
   assert.deepStrictEqual([...result.files].sort(),[['z.ts',hash],['2',hash],['__proto__',hash]].sort());
  }
  await assert.rejects(()=>projectSnapshotFiles(chunks(Buffer.from(json.replace(value.fingerprint,'0'.repeat(64))),13),
   'session',3,new Set(),20,true),/fingerprint/);
 });
 it('projects all workspace references under explicit file and path budgets',async()=>{
  const value=fixture(true,['omitted.ts'],true),bytes=Buffer.from(JSON.stringify(value));
  const projected=await projectSnapshotFiles(chunks(bytes,31),'session',3,undefined,20,true,1024);
  assert.deepEqual([...projected.files].sort(),Object.entries(value.files as Record<string,string>).sort());
  assert.equal(projected.inventoryComplete,true);assert.deepEqual(projected.omittedPaths,['omitted.ts']);
  assert.equal(projected.omissionsTruncated,true);
  for(const legacy of [false,true]){
   const input=legacy?Buffer.from(JSON.stringify({...value,files:Object.fromEntries(Object.entries(value.files as Record<string,string>).reverse())})):bytes;
   await assert.rejects(()=>projectSnapshotFiles(chunks(input,64),'session',3,undefined,20,legacy,2));
  }
 });
 it('delegates oversized omission metadata before retaining it',async()=>{
  const value=fixture(false,['x'.repeat(65*1024)]);
  await assert.rejects(()=>projectSnapshotFiles(chunks(Buffer.from(JSON.stringify(value)),4096),'session',3,new Set(),20),UnsupportedSnapshotProjection);
 });
 it('validates candidates before requesting event tails',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-projection-validation-'));
  try{
   const store=new HistoryStore(root,'w'),session=await store.startSession(),stored=await store.storeContent('fixture');
   await store.snapshot(session.id,1,{'a.ts':stored},true);
   await store.snapshot(session.id,2,{'a.ts':stored},true);
   const corrupt=path.join(root,`snapshot-${session.id}-2.json`),value=JSON.parse(await fs.readFile(corrupt,'utf8')) as {fingerprint:string};
   value.fingerprint='0'.repeat(64);await fs.writeFile(corrupt,JSON.stringify(value));
   const selected:number[]=[];
   for await(const candidate of store.projectedSnapshotCandidates(session.id,2,'a.ts',async sequence=>{
    selected.push(sequence);return new Set(['a.ts']);
   })){assert.strictEqual(candidate.sequence,1);}
   assert.deepStrictEqual(selected,[1]);
   await store.snapshot(session.id,3,{'a.ts':stored},true);
   let calls=0;
   await assert.rejects(async()=>{
    for await(const candidate of store.projectedSnapshotCandidates(session.id,3,'a.ts',async()=>{
     calls++;throw new Error('event scan failed');
    })){void candidate;}
   },/event scan failed/);
   assert.strictEqual(calls,1,'event scan errors must not retry older valid snapshots');
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
 it('bounds legacy fallback on the checked handle and skips oversized unsupported candidates',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-projection-legacy-bound-'));
  try{
   const store=new HistoryStore(root,'w'),session=await store.startSession(),stored=await store.storeContent('fixture');
   await store.snapshot(session.id,1,{'a.ts':stored},true);
   await store.snapshot(session.id,2,{'a.ts':stored},true);
   const file=path.join(root,`snapshot-${session.id}-2.json`),value=JSON.parse(await fs.readFile(file,'utf8')) as object;
   // An unknown legacy field requires the full JSON parser.
   await fs.writeFile(file,JSON.stringify({legacyField:'small',...value}));
   assert.ok(await store.getSnapshotAt(session.id,2,1024*1024,10),'full-reader compatibility');
   const reader=store as unknown as {readSnapshotJson:()=>Promise<never>};
   let unsafeReads=0;reader.readSnapshotJson=async()=>{unsafeReads++;throw new Error('Path-based fallback');};
   const selected:number[]=[];
   for await(const candidate of store.projectedSnapshotCandidates(session.id,2,'a.ts',async sequence=>{
    selected.push(sequence);return new Set(['a.ts']);
   })){assert.strictEqual(candidate.files.get('a.ts'),stored);}
   assert.deepStrictEqual(selected,[2,1]);
   await fs.writeFile(file,JSON.stringify({legacyField:'x'.repeat(8*1024*1024),...value}));
   selected.length=0;
   for await(const candidate of store.projectedSnapshotCandidates(session.id,2,'a.ts',async sequence=>{
    selected.push(sequence);return new Set(['a.ts']);
   })){assert.strictEqual(candidate.sequence,1);}
   assert.deepStrictEqual(selected,[1]);
   assert.strictEqual(unsafeReads,0);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
 it('replays rename chains and reads legacy unsorted snapshots',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-projection-'));
  try{
   const store=new HistoryStore(root,'w'),session=await store.startSession();
   const a=await store.storeContent('a'),b=await store.storeContent('b');
   await store.append({schemaVersion:1,id:'1',workspaceId:'w',sessionId:session.id,sequence:1,timestamp:1,kind:'workspace-baseline'},100);
   await store.snapshot(session.id,1,{'a.ts':a,'b.ts':b,'c.ts':b},true);
   await store.append({schemaVersion:1,id:'2',workspaceId:'w',sessionId:session.id,sequence:2,timestamp:2,kind:'rename',oldPath:'a.ts',path:'b.ts'},100);
   await store.append({schemaVersion:1,id:'3',workspaceId:'w',sessionId:session.id,sequence:3,timestamp:3,kind:'rename',oldPath:'b.ts',path:'c.ts'},100);
   await store.append({schemaVersion:1,id:'4',workspaceId:'w',sessionId:session.id,sequence:4,timestamp:4,kind:'rename',oldPath:'missing.ts',path:'c.ts'},100);
   assert.strictEqual(await reconstructAt(store,session.id,4,'c.ts'),'a');
   assert.strictEqual(await reconstructAt(store,session.id,4,'b.ts'),undefined);
   const file=path.join(root,`snapshot-${session.id}-1.json`),snapshot=JSON.parse(await fs.readFile(file,'utf8')) as {files:Record<string,string>};
   snapshot.files=Object.fromEntries(Object.entries(snapshot.files).reverse());
   await fs.writeFile(file,JSON.stringify(snapshot));
   const reader=store as unknown as {readSnapshotJson:()=>Promise<never>};
   reader.readSnapshotJson=async()=>{throw new Error('Unexpected full snapshot read');};
   assert.strictEqual(await reconstructAt(store,session.id,4,'c.ts'),'a');
   assert.strictEqual(await reconstructAt(store,session.id,1,'b.ts'),'b');
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
});
