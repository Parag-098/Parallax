import * as assert from 'assert';
import { checkpointBrowserPage } from '../src/core/checkpointBrowser';
import type { Checkpoint } from '../src/core/model';

describe('checkpoint browser',()=>{
 const checkpoint:Checkpoint={id:'checkpoint',workspaceId:'workspace',sessionId:'session',sequence:2,timestamp:10,name:'Point'};
 it('accepts an advancing session-scoped page',async()=>{
  const page={items:[checkpoint],complete:true,hasMore:true,nextCursor:{timestamp:10,id:'checkpoint'}};
  assert.deepEqual(await checkpointBrowserPage(async()=>page,'session',{timestamp:11,id:'previous'}),page);
 });
 it('rejects stale, foreign and nonadvancing pages',async()=>{
  const page={items:[checkpoint],complete:true,hasMore:true,nextCursor:{timestamp:10,id:'checkpoint'}};
  await assert.rejects(checkpointBrowserPage(async()=>page,'other'),/Invalid/);
  await assert.rejects(checkpointBrowserPage(async()=>page,'session',page.nextCursor),/advance/);
  await assert.rejects(checkpointBrowserPage(async()=>({...page,complete:false}),'session'),/incomplete/);
 });
});
