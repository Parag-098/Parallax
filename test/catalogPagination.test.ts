import { strict as assert } from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { createHash } from 'crypto';
import { JSDOM } from 'jsdom';
import { isWebviewMessage } from '../src/core/protocol';
import { HistoryStore } from '../src/core/store';
import { collectCatalogPages } from '../src/core/catalogTraversal';
import { searchHistory } from '../src/core/historySearch';

describe('bounded catalog pagination',()=>{
 it('reuses authoritative legacy page records without reading returned rows twice',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-catalog-reuse-'));
  try{
   for(let i=0;i<40;i++){
    const id='s'+i,checkpoint='c'+i;
    await fs.writeFile(path.join(root,'session-'+id+'.json'),JSON.stringify({id,workspaceId:'workspace',startedAt:i}));
    await fs.writeFile(path.join(root,'checkpoint-'+checkpoint+'.json'),JSON.stringify({
     id:checkpoint,workspaceId:'workspace',sessionId:id,sequence:1,name:checkpoint,timestamp:i}));
   }
   const store=new HistoryStore(root,'workspace');
   // Exercise the authoritative fallback independently of the migration batch size.
   (store as unknown as {migrateCatalogBatch:()=>Promise<boolean>}).migrateCatalogBatch=async()=>false;
   let sessionReads=0,checkpointReads=0;
   const getSession=store.getSession.bind(store),getCheckpoint=store.getCheckpoint.bind(store);
   store.getSession=async id=>{sessionReads++;return getSession(id);};
   store.getCheckpoint=async id=>{checkpointReads++;return getCheckpoint(id);};
   const sessions=await store.sessionsPage(5),checkpoints=await store.checkpointsPage(5);
   assert.equal(sessions.complete,true);assert.equal(checkpoints.complete,true);
   assert.deepEqual(sessions.items.map(item=>item.id),['s39','s38','s37','s36','s35']);
   assert.deepEqual(checkpoints.items.map(item=>item.id),['c39','c38','c37','c36','c35']);
   assert.equal(sessionReads,40);assert.equal(checkpointReads,40);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
 it('reads legacy rows concurrently within a fixed bound and preserves cursor order',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-catalog-workers-'));
  try{
   for(let i=0;i<40;i++){
    const id='s'+String(i).padStart(2,'0');
    await fs.writeFile(path.join(root,`session-${id}.json`),JSON.stringify({id,workspaceId:'workspace',startedAt:Math.floor(i/2)}));
    const checkpoint='c'+String(i).padStart(2,'0');
    await fs.writeFile(path.join(root,`checkpoint-${checkpoint}.json`),JSON.stringify({id:checkpoint,workspaceId:'workspace',sessionId:id,sequence:1,name:checkpoint,timestamp:Math.floor(i/2)}));
   }
   const store=new HistoryStore(root,'workspace',true);
   let active=0,peak=0;
   const track=<T>(read:(id:string)=>Promise<T>)=>async(id:string):Promise<T>=>{
    active++;peak=Math.max(peak,active);
    try{await new Promise(resolve=>setTimeout(resolve,2));return await read(id);}finally{active--;}
   };
   store.getSession=track(store.getSession.bind(store));
   store.getCheckpoint=track(store.getCheckpoint.bind(store));
   const first=await store.sessionsPage(5),next=await store.sessionsPage(5,first.nextCursor);
   assert.equal(first.complete,true);assert.equal(next.complete,true);
   assert.deepEqual(first.items.map(item=>item.id),['s38','s39','s36','s37','s34']);
   assert.deepEqual(next.items.map(item=>item.id),['s35','s32','s33','s30','s31']);
   const checkpoints=await store.checkpointsPage(5);
   assert.deepEqual(checkpoints.items.map(item=>item.id),['c38','c39','c36','c37','c34']);
   assert.ok(peak>1&&peak<=16,'legacy reads must be concurrent and bounded');
  }finally{await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
 });
 it('cancels catalog fingerprint scans without claiming complete coverage',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-catalog-cancel-scan-'));
  try{
   const store=new HistoryStore(root,'workspace');
   for(let index=0;index<30;index++)await fs.writeFile(path.join(root,`session-legacy-${index}.json`),
    JSON.stringify({id:`legacy-${index}`,workspaceId:'workspace',startedAt:index+1}));
   let checks=0;
   const page=await store.sessionsPage(10,undefined,()=>++checks>=8);
   assert.equal(page.complete,false);assert.equal(page.hasMore,true);assert.deepEqual(page.items,[]);
  }finally{await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
 });
 it('pages sessions and checkpoints beyond the 1,000-row index without losing ties',async function(){
  this.timeout(60000);
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-catalog-pages-'));
  try{
   const store=new HistoryStore(root,'workspace');await store.sessionsPage(1);
   const sessions:Array<{timestamp:number;id:string}>=[],checkpoints:Array<{timestamp:number;id:string}>=[];
   for(let start=0;start<1005;start+=40){
    await Promise.all(Array.from({length:Math.min(40,1005-start)},async(_,offset)=>{
     const index=start+offset,suffix=String(index).padStart(4,'0'),timestamp=2000-Math.floor(index/2);
     const sessionId='s'+suffix,checkpointId='c'+suffix;
     await fs.writeFile(path.join(root,'session-'+sessionId+'.json'),JSON.stringify({id:sessionId,workspaceId:'workspace',startedAt:timestamp}));
     await fs.writeFile(path.join(root,'checkpoint-'+checkpointId+'.json'),JSON.stringify({id:checkpointId,workspaceId:'workspace',sessionId,sequence:1,name:checkpointId,timestamp}));
     sessions[index]={id:sessionId,timestamp};checkpoints[index]={id:checkpointId,timestamp};
    }));
   }
   const stat=await fs.stat(root,{bigint:true}),sourceStamp=String(stat.mtimeNs)+':'+String(stat.ctimeNs);
   const state={schemaVersion:1,fingerprint:'',sessions:{complete:true,overflow:true,sourceStamp,rows:sessions.slice(0,1000)},
    checkpoints:{complete:true,overflow:true,sourceStamp,rows:checkpoints.slice(0,1000)}};
   state.fingerprint=createHash('sha256').update(JSON.stringify({schemaVersion:1,sessions:state.sessions,checkpoints:state.checkpoints})).digest('hex');
   await fs.writeFile(path.join(root,'catalog-v1','state.json'),JSON.stringify(state));
   const first=await store.sessionsPage(1000);assert.equal(first.complete,true);assert.equal(first.hasMore,true);
   const second=await store.sessionsPage(10,first.nextCursor);
   assert.deepEqual(second.items.map(item=>item.id),sessions.slice(1000).map(item=>item.id));assert.equal(second.complete,true);assert.equal(second.hasMore,false);
   const cp=await store.checkpointsPage(1000);assert.equal(cp.hasMore,true);
   const tail=await store.checkpointsPage(10,cp.nextCursor);
   assert.deepEqual(tail.items.map(item=>item.id),checkpoints.slice(1000).map(item=>item.id));assert.equal(tail.complete,true);assert.equal(tail.hasMore,false);
   const sessionWindow=await store.sessionCatalogWindow(1003),checkpointWindow=await store.checkpointCatalogWindow(5000);
   assert.deepEqual(sessionWindow.items.map(item=>item.id),sessions.slice(0,1003).map(item=>item.id));
   assert.equal(sessionWindow.complete,true);assert.equal(sessionWindow.hasMore,true);
   assert.deepEqual(checkpointWindow.items.map(item=>item.id),checkpoints.map(item=>item.id));
   assert.equal(checkpointWindow.complete,true);assert.equal(checkpointWindow.hasMore,false);
   const found=await searchHistory(store,'session:s1004');
   assert.ok(found.results.some(item=>item.sessionId==='s1004'));assert.equal(found.catalogIncomplete,false);
   const reader=new HistoryStore(root,'workspace',true),read=reader.getSession.bind(reader);let reads=0;
   reader.getSession=async id=>{
    if(++reads===1)await fs.writeFile(path.join(root,'session-added.json'),JSON.stringify({id:'added',workspaceId:'workspace',startedAt:3000}));
    return read(id);
   };
   const changed=await reader.sessionCatalogWindow(5000);assert.equal(changed.complete,false,'a concurrent catalog addition marks the window incomplete');
   assert.deepEqual(await store.sessionCatalogWindow(5000,()=>true),{items:[],hasMore:true,complete:false});
   await assert.rejects(store.checkpointCatalogWindow(5001),/Invalid catalog window/);
   assert.deepEqual(await store.sessionsPage(10,first.nextCursor,()=>true),{items:[],hasMore:true,complete:false});
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
 it('stops on repeated cursors and cancellation',async()=>{
  let calls=0;
  const page=await collectCatalogPages(async()=>{calls++;return{items:[{id:'a'}],complete:true,hasMore:true,nextCursor:{timestamp:1,id:'a'}};},5000);
  assert.equal(calls,2);assert.equal(page.complete,false);assert.equal(page.hasMore,true);
  assert.deepEqual(await collectCatalogPages(async()=>{throw new Error('unexpected read');},1000,()=>true),{items:[],complete:false,hasMore:true});
 });
 it('searches session metadata beyond the first catalog page',async()=>{
  const rows=Array.from({length:1001},(_,i)=>({id:'s'+String(i).padStart(4,'0'),workspaceId:'workspace',startedAt:2000-i}));
  const store={workspaceId:'workspace',sessionCatalogWindow:async()=>({items:rows,complete:true,hasMore:false}),
   checkpointCatalogWindow:async()=>({items:[],complete:true,hasMore:false}),firstEvent:async()=>undefined,eventPage:async()=>[]} as unknown as HistoryStore;
  const result=await searchHistory(store,'session:s1000',{maxSequenceSlots:10});
  assert.ok(result.results.some(item=>item.sessionId==='s1000'));assert.equal(result.catalogIncomplete,false);
 });
 it('loads older sessions in the webview and ignores stale catalog responses',async()=>{
  const dom=new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>',{url:'vscode-webview://test/',runScripts:'outside-only',pretendToBeVisual:true});
  const {window}=dom,messages:Record<string,unknown>[]=[];
  Object.assign(window,{acquireVsCodeApi:()=>({postMessage:(message:Record<string,unknown>)=>messages.push(message)})});
  const wait=async(predicate:()=>boolean):Promise<void>=>{const deadline=Date.now()+3000;while(Date.now()<deadline){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,10));}throw new Error('Timed out waiting for session paging');};
  const send=(data:unknown):void=>{window.dispatchEvent(new window.MessageEvent('message',{data}));};
  try{
   window.eval(await fs.readFile(path.join(process.cwd(),'media','main.js'),'utf8'));
   await wait(()=>messages.some(message=>message.type==='refresh'));
   const head={type:'history',events:[],sessions:[{id:'new',startedAt:20}],
    checkpoints:[{id:'cp-new',sessionId:'new',name:'New',timestamp:20,sequence:1}],viewedSessionId:'new',
    checkpointCatalogVersion:1,checkpointHasMore:true,checkpointNextCursor:{timestamp:20,id:'cp-new'},
    sessionCatalogVersion:1,sessionCatalogId:'workspace',sessionHasMore:true,sessionNextCursor:{timestamp:20,id:'new'}};
   send(head);await wait(()=>!!window.document.querySelector('.session-load-more'));
   (window.document.querySelector('.session-load-more') as HTMLButtonElement).click();
   await wait(()=>messages.some(message=>message.type==='load-sessions'));
   const request=messages.find(message=>message.type==='load-sessions')!;
   assert.equal(isWebviewMessage(request),true);
   assert.equal(isWebviewMessage({...request,before:{timestamp:-1,id:'../bad'}}),false);
   const checkpointButton=window.document.querySelector('.checkpoint-field .session-load-more') as HTMLButtonElement;
   assert.ok(checkpointButton);checkpointButton.click();
   await wait(()=>messages.some(message=>message.type==='load-checkpoints'));
   const checkpointRequest=messages.find(message=>message.type==='load-checkpoints')!;
   assert.equal(isWebviewMessage(checkpointRequest),true);
   send({type:'checkpoint-catalog-page',sessionId:'new',requestId:checkpointRequest.requestId,
    items:[{id:'cp-old',sessionId:'new',name:'Old',timestamp:10,sequence:0}],hasMore:false,nextCursor:{timestamp:10,id:'cp-old'}});
   await wait(()=>window.document.querySelectorAll('#parallax-checkpoint option').length===3);
   send({type:'session-page',catalogId:'workspace',requestId:request.requestId,items:[{id:'old',startedAt:10}],hasMore:false,nextCursor:{timestamp:10,id:'old'}});
   await wait(()=>window.document.querySelectorAll('#parallax-session option').length===2);
   send(head);await wait(()=>window.document.querySelectorAll('#parallax-checkpoint option').length===3);
   send({...head,viewedSessionId:'old'});await wait(()=>window.document.querySelectorAll('#parallax-session option').length===2);
   send({...head,sessionCatalogId:'other',sessions:[{id:'other',startedAt:30}],sessionNextCursor:{timestamp:30,id:'other'}});
   await wait(()=>window.document.querySelectorAll('#parallax-session option').length===1);
   send({type:'session-page',catalogId:'workspace',requestId:request.requestId,items:[{id:'stale',startedAt:1}],hasMore:false});
   await new Promise(resolve=>setTimeout(resolve,30));
   assert.equal(window.document.querySelectorAll('#parallax-session option').length,1);
   const retry=window.document.querySelector('.checkpoint-field .session-load-more') as HTMLButtonElement;
   assert.ok(retry);retry.click();await wait(()=>messages.filter(message=>message.type==='load-checkpoints').length===2);
   const latest=messages.filter(message=>message.type==='load-checkpoints').at(-1)!;
   send({type:'checkpoint-catalog-page',sessionId:'new',requestId:latest.requestId,complete:false,items:[{id:'unsafe'}],hasMore:false});
   await wait(()=>window.document.body.textContent?.includes('checkpoint catalog changed')===true);
   assert.equal(window.document.querySelector('option[value="unsafe"]'),null);
  }finally{window.close();}
 });

 it('pages checkpoints for the selected session without mixing other sessions',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-session-checkpoints-'));
  try{
   const store=new HistoryStore(root,'workspace');
   for(let index=0;index<8;index++){
    const id='cp'+index,sessionId=index%2?'selected':'other';
    await fs.writeFile(path.join(root,'checkpoint-'+id+'.json'),JSON.stringify({id,sessionId,workspaceId:'workspace',timestamp:Math.floor(index/2),sequence:index,name:id}));
   }
   const first=await store.sessionCheckpointsPage('selected',2);
   assert.deepEqual(first.items.map(item=>item.id),['cp7','cp5']);assert.equal(first.hasMore,true);
   const second=await store.sessionCheckpointsPage('selected',2,first.nextCursor);
   assert.deepEqual(second.items.map(item=>item.id),['cp3','cp1']);assert.equal(second.hasMore,false);assert.equal(second.complete,true);
   assert.deepEqual(await store.sessionCheckpointsPage('selected',2,undefined,()=>true),{items:[],hasMore:true,complete:false});
   await assert.rejects(store.sessionCheckpointsPage('../other'),/Invalid session checkpoint/);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
 it('validates checkpoint paging requests',()=>{
  const request={type:'load-checkpoints',sessionId:'session',requestId:1,before:{timestamp:10,id:'checkpoint'}};
  assert.equal(isWebviewMessage(request),true);
  assert.equal(isWebviewMessage({...request,sessionId:'../session'}),false);
  assert.equal(isWebviewMessage({...request,before:{timestamp:NaN,id:'checkpoint'}}),false);
 });

});
