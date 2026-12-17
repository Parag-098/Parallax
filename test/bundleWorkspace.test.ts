import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { hashContent } from '../src/core/content';
import { createBundleWorkspace, previewBundleWorkspace } from '../src/core/bundleWorkspace';
import { bundleCandidates } from '../src/core/bundleCandidates';
import { HistoryStore } from '../src/core/store';

describe('portable bundle workspace import',()=>{
 it('withholds export choices carried through an excluded rename',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-bundle-picker-'));
  try{
   const workspaceId=hashContent('picker'),history=new HistoryStore(root,workspaceId),session=await history.startSession();
   const hash=await history.storeContent('example'),common={schemaVersion:1 as const,workspaceId,sessionId:session.id,timestamp:1};
   await history.append({...common,id:'start',sequence:1,kind:'session-start'},1000);
   await history.append({...common,id:'baseline',sequence:2,kind:'workspace-baseline'},1000);
   await history.snapshot(session.id,2,{'private/a.ts':hash,'src/visible.ts':hash},true);
   await history.append({...common,id:'rename',sequence:3,kind:'rename',oldPath:'private/a.ts',path:'src/copied.ts'},1000);
   await history.append({...common,id:'hidden',sequence:4,kind:'modify',path:'src/copied.ts',contentHash:hash},1000);
   await history.append({...common,id:'visible',sequence:5,kind:'modify',path:'src/visible.ts',contentHash:hash},1000);
   assert.deepStrictEqual((await bundleCandidates(history,session.id,policy.patterns,[])).map(event=>event.path),['src/visible.ts']);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
 const policy={patterns:['private/**'],rootPrefixes:[]};
 const bundle=(entries:{path:string;sequence:number;text:string}[])=>Buffer.from(JSON.stringify({schemaVersion:1,
  kind:'parallax-reproduction',workspaceId:hashContent('workspace'),entries:entries.map(e=>({sessionId:'s1',sequence:e.sequence,
   path:e.path,contentHash:hashContent(e.text),base64:Buffer.from(e.text,'utf8').toString('base64')}))}));
 it('previews and creates a new workspace without overwriting files or modifying history',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-import-'));
  try{
   const store=path.join(root,'history'),output=path.join(root,'new-workspace');await fs.mkdir(store);
   const bytes=bundle([{path:'src/a.ts',sequence:3,text:'one\r\ntwo\n'},{path:'README.md',sequence:4,text:'hello 🌍'}]);
   const preview=await previewBundleWorkspace(bytes,policy,output,store);
   await assert.rejects(fs.stat(output),{code:'ENOENT'});
   await assert.rejects(createBundleWorkspace(bytes,policy,output,store,'0'.repeat(64)),/confirmation/);
   await assert.rejects(fs.stat(output),{code:'ENOENT'});
   await createBundleWorkspace(bytes,policy,output,store,preview.confirmation);
   assert.equal(await fs.readFile(path.join(output,'src','a.ts'),'utf8'),'one\r\ntwo\n');
   assert.equal(await fs.readFile(path.join(output,'README.md'),'utf8'),'hello 🌍');
   assert.deepStrictEqual(await fs.readdir(store),[]);
   await assert.rejects(createBundleWorkspace(bytes,policy,output,store,preview.confirmation),/already exists/);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
 it('rejects protected destinations, ambiguous versions and excluded paths',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-import-'));
  try{
   const store=path.join(root,'history');await fs.mkdir(store);
   const bytes=bundle([{path:'src/a.ts',sequence:3,text:'a'}]);
   await assert.rejects(previewBundleWorkspace(bytes,policy,path.join(store,'new'),store),/Unsafe/);
   await assert.rejects(previewBundleWorkspace(bytes,policy,path.join(root,'new')+path.sep,store),/Invalid import destination/);
   await assert.rejects(previewBundleWorkspace(bundle([{path:'src/a.ts',sequence:3,text:'a'},
    {path:'src/a.ts',sequence:4,text:'b'}]),policy,path.join(root,'new'),store),/non-conflicting/);
   await assert.rejects(previewBundleWorkspace(bundle([{path:'private/a.ts',sequence:3,text:'a'}]),policy,path.join(root,'new'),store),/excluded/);
   await assert.rejects(previewBundleWorkspace(bundle([{path:'src',sequence:3,text:'a'},
    {path:'src/a.ts',sequence:4,text:'b'}]),policy,path.join(root,'new'),store),/non-conflicting/);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
});
