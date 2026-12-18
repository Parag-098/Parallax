import { strict as assert } from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { HistoryStore } from '../src/core/store';

async function seed(root:string,count:number):Promise<void>{
 for(let offset=0;offset<count;offset+=32)await Promise.all(Array.from({length:Math.min(32,count-offset)},async(_,index)=>{
  const n=offset+index,id='s'+String(n).padStart(4,'0');
  await fs.writeFile(path.join(root,'session-'+id+'.json'),JSON.stringify({id,workspaceId:'w',startedAt:n+1}));
 }));
}

type MetadataReader={readBoundedJson:(file:string,maxBytes?:number)=>Promise<unknown>};
async function state(root:string):Promise<{sessions:{cursor?:string;complete:boolean;rows:{id:string}[];overflow:boolean}}>{
 return JSON.parse(await fs.readFile(path.join(root,'catalog-v1','state.json'),'utf8'));
}

describe('batched catalog migration',()=>{
 it('shares identical scans without canceling another subscriber',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-catalog-shared-'));
  try{
   await seed(root,80);
   const store=new HistoryStore(root,'w',true);
   const scans=store as unknown as {readOnlySessionsPage:(...args:unknown[])=>Promise<unknown>};
   const scan=scans.readOnlySessionsPage.bind(scans);let calls=0,cancelled=false;
   scans.readOnlySessionsPage=async(...args)=>{
    calls++;await new Promise(resolve=>setTimeout(resolve,80));return scan(...args);
   };
   const first=store.sessionsPage(10,undefined,()=>cancelled),second=store.sessionsPage(10);
   setTimeout(()=>{cancelled=true;},5);
   assert.deepEqual(await first,{items:[],hasMore:true,complete:false});
   const result=await second;assert.equal(result.complete,true);assert.equal(result.items.length,10);
   assert.equal(calls,1);
  }finally{await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
 });

 it('serializes migrations and bounds metadata reads across different catalog requests',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-catalog-shared-reads-'));
  try{
   await seed(root,80);
   for(let i=0;i<40;i++){
    const id='c'+i;
    await fs.writeFile(path.join(root,'checkpoint-'+id+'.json'),JSON.stringify({
     id,workspaceId:'w',sessionId:'s0000',timestamp:i+1,sequence:1,name:id
    }));
   }
   const store=new HistoryStore(root,'w');
   const internals=store as unknown as MetadataReader&{
    performCatalogMigrationBatch:(...args:unknown[])=>Promise<boolean>;
   };
   const read=internals.readBoundedJson.bind(internals),migrate=internals.performCatalogMigrationBatch.bind(internals);
   let reads=0,peakReads=0,migrations=0,peakMigrations=0,calls=0;
   internals.readBoundedJson=async(file,maxBytes)=>{
    if(!/^(session|checkpoint)-/.test(path.basename(file)))return read(file,maxBytes);
    reads++;peakReads=Math.max(peakReads,reads);
    try{await new Promise(resolve=>setTimeout(resolve,2));return await read(file,maxBytes);}finally{reads--;}
   };
   internals.performCatalogMigrationBatch=async(...args)=>{
    migrations++;calls++;peakMigrations=Math.max(peakMigrations,migrations);
    try{return await migrate(...args);}finally{migrations--;}
   };
   const pages=await Promise.all([store.sessionsPage(5),store.sessionsPage(10),store.checkpointsPage(5)]);
   assert.ok(pages.every(page=>page.complete));assert.equal(calls,2);assert.equal(peakMigrations,1);
   assert.ok(peakReads>1&&peakReads<=16);
  }finally{await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
 });

 it('merges competing batches under the catalog lock and preserves the bounded head',async function(){
  this.timeout(60000);
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-catalog-batch-'));
  try{
   await seed(root,1100);
   const a=new HistoryStore(root,'w'),b=new HistoryStore(root,'w');
   for(let i=0;i<5;i++){
    const pages=await Promise.all([a.sessionsPage(10),b.sessionsPage(10)]);
    for(const page of pages){
     assert.equal(page.complete,true);
     assert.deepEqual(page.items.map(item=>item.id),Array.from({length:10},(_,n)=>'s'+String(1099-n).padStart(4,'0')));
    }
    if((await state(root)).sessions.complete)break;
   }
   const bucket=(await state(root)).sessions;
   assert.equal(bucket.complete,true);assert.equal(bucket.overflow,true);assert.equal(bucket.rows.length,1000);
   assert.equal(bucket.rows[0]?.id,'s1099');assert.equal(bucket.rows.at(-1)?.id,'s0100');
   await assert.rejects(fs.access(path.join(root,'catalog-v1','catalog.lock')));
   const first=await a.sessionsPage(1000),last=await a.sessionsPage(1000,first.nextCursor);
   assert.equal(last.complete,true);assert.equal(last.items.length,100);
   assert.equal(last.items.at(-1)?.id,'s0000');
  }finally{await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
 });

 it('does not publish a partially read batch after cancellation',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-catalog-batch-cancel-'));
  try{
   await seed(root,80);
   const store=new HistoryStore(root,'w'),reader=store as unknown as MetadataReader;
   const read=reader.readBoundedJson.bind(reader);let cancelled=false,reads=0;
   reader.readBoundedJson=async(file,maxBytes)=>{
    if(path.basename(file).startsWith('session-')&&++reads===5)cancelled=true;
    return read(file,maxBytes);
   };
   const page=await store.sessionsPage(10,undefined,()=>cancelled);
   assert.equal(page.complete,false);assert.deepEqual(page.items,[]);
   const saved=await state(root).catch(()=>undefined);
   assert.ok(!saved?.sessions.complete&&!saved?.sessions.cursor);
   cancelled=false;reader.readBoundedJson=read;
   assert.equal((await store.sessionsPage(10)).complete,true);
   assert.equal((await state(root)).sessions.complete,true);
  }finally{await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
 });

 it('restarts discovery when a source name appears during the batch',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-catalog-batch-change-'));
  try{
   await seed(root,80);
   const store=new HistoryStore(root,'w'),reader=store as unknown as MetadataReader;
   const read=reader.readBoundedJson.bind(reader);let added=false;
   reader.readBoundedJson=async(file,maxBytes)=>{
    if(!added&&path.basename(file).startsWith('session-')){
     added=true;
     await fs.writeFile(path.join(root,'session-added.json'),JSON.stringify({id:'added',workspaceId:'w',startedAt:999}));
    }
    return read(file,maxBytes);
   };
   const page=await store.sessionsPage(10);
   assert.equal(page.items[0]?.id,'added');
   const bucket=(await state(root)).sessions;
   assert.equal(bucket.complete,false);assert.equal(bucket.cursor,undefined);
   assert.equal((await store.sessionsPage(10)).items[0]?.id,'added');
   assert.equal((await state(root)).sessions.complete,true);
  }finally{await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
 });
});
