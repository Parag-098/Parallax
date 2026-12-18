import { strict as assert } from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { hashContent } from '../src/core/content';
import { HistoryStore } from '../src/core/store';
import { historicalDependencyGraph } from '../src/core/changeImpact';
import { DependencyGraphIndex } from '../src/core/dependencyGraphIndex';

describe('historical dependency graph index',()=>{
 it('reuses verified historical references and rebuilds corrupt entries under current exclusions',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-graph-'));
  try{
   const workspaceId=hashContent('graph-workspace'),store=new HistoryStore(root,workspaceId),session=await store.startSession();
   const files:Record<string,string>={};
   for(const [name,source] of Object.entries({
    'aaa/tsconfig.base.json':'{}','pkg/__init__.py':'','pkg/core.py':'def run(): pass\n','pkg/use.py':'from .core import run\n',
    'private/secret.py':'from pkg.core import run\n',
   }))files[name]=await store.storeContent(source);
   const common={schemaVersion:1 as const,workspaceId,sessionId:session.id,timestamp:1};
   await store.append({...common,id:'start',sequence:1,kind:'session-start'},1000);
   await store.append({...common,id:'baseline',sequence:2,kind:'workspace-baseline'},1000);
   await store.snapshot(session.id,2,files,true);
   const read=store.getContentBounded.bind(store);let reads=0;
   store.getContentBounded=async(...args)=>{reads++;return read(...args);};
   const first=await historicalDependencyGraph(store,session.id,2,['private/**']);
   assert.ok(first.edges.some(e=>e.importer==='pkg/use.py'&&e.dependency==='pkg/core.py'));
   assert.ok(!first.edges.some(e=>e.importer.startsWith('private/')));
   assert.ok(reads>0);reads=0;
   assert.deepEqual(await historicalDependencyGraph(store,session.id,2,['private/**']),first);
   assert.equal(reads,0);
   const dir=path.join(root,'dependency-graphs-v1'),entries=await fs.readdir(dir);
   assert.equal(entries.length,1);
   await fs.writeFile(path.join(dir,entries[0]!),'corrupt');
   assert.deepEqual(await historicalDependencyGraph(store,session.id,2,['private/**']),first);
   assert.ok(reads>0);
   const expanded=await historicalDependencyGraph(store,session.id,2,[]);
   assert.ok(expanded.edges.some(e=>e.importer==='private/secret.py'));
   const core=files['pkg/core.py']!;
   store.getContentBounded=async(hash,max)=>{if(hash===core)throw new Error('temporarily unavailable');return read(hash,max);};
   const partial=await historicalDependencyGraph(store,session.id,2,['unused/**']);
   assert.equal(partial.incomplete,true);
   store.getContentBounded=read;
   const restored=await historicalDependencyGraph(store,session.id,2,['unused/**']);
   assert.ok(restored.edges.some(e=>e.importer==='pkg/use.py'&&e.dependency==='pkg/core.py'));
   await assert.rejects(historicalDependencyGraph(store,session.id,2,[],()=>true),/cancelled/);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
 it('rejects a cache whose edges refer to paths outside the authorized endpoint',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-graph-index-'));
  try{
   const index=new DependencyGraphIndex(root),key=hashContent('key');
   const graph={edges:[{importer:'a.py',dependency:'b.py'}],incomplete:false,unresolvedImports:0};
   await index.write(key,graph);
   assert.deepEqual(await index.read(key,new Set(['a.py','b.py'])),graph);
   assert.equal(await index.read(key,new Set(['a.py'])),undefined);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
});
