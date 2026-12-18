import { strict as assert } from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { pathToFileURL } from 'url';
import { hashContent } from '../src/core/content';
import { readLastKnownWorkingStatePreviewMarker } from '../src/core/lastKnownWorkingStatePreview';
import { HistoryStore } from '../src/core/store';
import { createVerificationState, VerificationStore } from '../src/core/verification';
import { materializeVerifiedMultiRootPreview } from '../src/core/verifiedWorkspaceMaterialization';

async function fixture(text='historical text'){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-verified-preview-test-'));
 const dirs=['one','two'].map(name=>path.join(root,name));
 for(const dir of dirs){await fs.mkdir(dir);await fs.writeFile(path.join(dir,'original.txt'),'current workspace');}
 const uris=dirs.map(dir=>pathToFileURL(dir).toString());
 const workspaceId=hashContent([...uris].sort((a,b)=>a.localeCompare(b)).join('\n'));
 const history=new HistoryStore(path.join(root,'history'),workspaceId),session=await history.startSession();
 const refs:Record<string,string>={};
 for(let index=0;index<uris.length;index++)refs['@'+hashContent(uris[index]!).slice(0,12)+'/src/file.txt']=await history.storeContent(text+index);
 const event={schemaVersion:1 as const,workspaceId,sessionId:session.id,timestamp:1};
 await history.append({...event,id:'start',sequence:1,kind:'session-start'},100);
 await history.append({...event,id:'baseline',sequence:2,kind:'workspace-baseline'},100);
 await history.snapshot(session.id,2,refs,true);
 const expected=createVerificationState(refs,true,0),verification=new VerificationStore(path.join(root,'verification'),workspaceId),runId=randomUUID();
 await verification.append({schemaVersion:1,kind:'started',runId,workspaceId,sessionId:session.id,profileId:'test',startedAt:1,before:expected});
 await verification.append({schemaVersion:1,kind:'completed',runId,workspaceId,profileId:'test',endedAt:2,durationMs:1,result:'passed',exitCode:0,after:expected,stateRelation:'exact'});
 const link={schemaVersion:1 as const,kind:'endpoint-link' as const,runId,workspaceId,sessionId:session.id,sequence:2,rootCount:2,fingerprint:expected.fingerprint,linkedAt:1};
 await verification.appendHistoryLink({...link,phase:'before'});
 await verification.appendHistoryLink({...link,phase:'after',linkedAt:2});
 return{root,dirs,uris,history,verification,runId,refs,workspaceId,expected};
}

describe('verified multi-root preview materialization',()=>{
 it('creates a marked workspace with independent roots and cleans it without changing originals',async()=>{
  const f=await fixture();let preview:Awaited<ReturnType<typeof materializeVerifiedMultiRootPreview>>|undefined;
  try{
   preview=await materializeVerifiedMultiRootPreview(f.history,f.verification,f.runId,f.uris,{excludePatterns:[]});
   assert.equal(preview.files,2);assert.equal(preview.marker.workspaceId,f.workspaceId);
   assert.deepEqual(await readLastKnownWorkingStatePreviewMarker(preview.root),preview.marker);
   const workspace=JSON.parse(await fs.readFile(preview.workspaceFile,'utf8')) as {folders:{path:string}[]};
   assert.equal(workspace.folders.length,2);
   for(let index=0;index<f.uris.length;index++){
    const folder='root-'+hashContent(f.uris[index]!).slice(0,12);
    assert.ok(workspace.folders.some(item=>item.path===folder));
    assert.equal(await fs.readFile(path.join(preview.root,folder,'src','file.txt'),'utf8'),'historical text'+index);
    assert.equal(await fs.readFile(path.join(f.dirs[index]!,'original.txt'),'utf8'),'current workspace');
   }
   await preview.dispose();await preview.dispose();
   await assert.rejects(fs.access(preview.root));
  }finally{await preview?.dispose();await fs.rm(f.root,{recursive:true,force:true});}
 });

 it('rejects changed roots, cancellation and corrupt blobs while omitting currently excluded files',async()=>{
  const f=await fixture();
  try{
   const materialize=(uris=f.uris,patterns:string[]=[],isCancelled?:()=>boolean)=>
    materializeVerifiedMultiRootPreview(f.history,f.verification,f.runId,uris,{excludePatterns:patterns,isCancelled});
   await assert.rejects(()=>materialize([f.uris[0]!,f.uris[0]!]),/collision|Invalid/);
   await assert.rejects(()=>materialize([f.uris[0]!,f.uris[1]!+'-other']),/roots/);
   let excludedReads=0;const readExcluded=f.history.getContentBounded.bind(f.history);
   f.history.getContentBounded=async(...args)=>{excludedReads++;return readExcluded(...args);};
   const omitted=await materialize(f.uris,['**/file.txt']);
   try{assert.equal(omitted.files,0);assert.equal(excludedReads,0);}
   finally{await omitted.dispose();f.history.getContentBounded=readExcluded;}
   await assert.rejects(()=>materialize(f.uris,[],()=>true),/cancelled/);
   let cancelled=false;const read=f.history.getContentBounded.bind(f.history);
   f.history.getContentBounded=async(...args)=>{const result=await read(...args);cancelled=true;return result;};
   await assert.rejects(()=>materialize(f.uris,[],()=>cancelled),/cancelled/);
   f.history.getContentBounded=read;
   const hash=Object.values(f.refs)[0]!;
   await fs.writeFile(path.join(f.root,'history','content',hash),'corrupt');
   await assert.rejects(()=>materialize(),/integrity/);
  }finally{await fs.rm(f.root,{recursive:true,force:true});}
 });

 it('rejects credential-like content and refuses cleanup when the root identity changes',async()=>{
  const secret=await fixture('ghp_'+'A'.repeat(40));
  try{
   await assert.rejects(()=>materializeVerifiedMultiRootPreview(secret.history,secret.verification,secret.runId,secret.uris,{excludePatterns:[]}),/credential/);
  }finally{await fs.rm(secret.root,{recursive:true,force:true});}
  const f=await fixture();let preview:Awaited<ReturnType<typeof materializeVerifiedMultiRootPreview>>|undefined,moved:string|undefined;
  try{
   preview=await materializeVerifiedMultiRootPreview(f.history,f.verification,f.runId,f.uris,{excludePatterns:[]});
   moved=preview.root+'-moved';await fs.rename(preview.root,moved);await fs.mkdir(preview.root);
   await assert.rejects(()=>preview!.dispose(),/directory changed/);
   assert.ok((await fs.stat(preview.root)).isDirectory());
   await fs.rmdir(preview.root);await fs.rename(moved,preview.root);moved=undefined;
   await preview.dispose();
  }finally{
   if(moved&&preview){await fs.rmdir(preview.root).catch(()=>undefined);await fs.rename(moved,preview.root).catch(()=>undefined);}
   await preview?.dispose();await fs.rm(f.root,{recursive:true,force:true});
  }
 });

 it('removes a partially written temporary copy when cancellation arrives',async()=>{
  const f=await fixture(),module=require('fs/promises') as typeof fs,open=module.open;
  let cancelled=false,createdRoot:string|undefined;
  try{
   const replacement:typeof fs.open=async(...args)=>{
    const handle=await open(...args);
    const file=String(args[0]);
    if(file.includes('parallax-causal-')&&file.endsWith('file.txt')){
     let parent=path.dirname(file);
     while(!path.basename(parent).startsWith('parallax-causal-')&&path.dirname(parent)!==parent)parent=path.dirname(parent);
     createdRoot=parent;cancelled=true;
    }
    return handle;
   };
   assert.equal(Reflect.set(module,'open',replacement),true);
   await assert.rejects(()=>materializeVerifiedMultiRootPreview(f.history,f.verification,f.runId,f.uris,
    {excludePatterns:[],isCancelled:()=>cancelled}),/cancelled/);
   assert.ok(createdRoot);await assert.rejects(fs.access(createdRoot));
  }finally{Reflect.set(module,'open',open);await fs.rm(f.root,{recursive:true,force:true});}
 });
});
