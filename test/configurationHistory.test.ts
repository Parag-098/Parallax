import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { configurationKind,listConfigurationHistory } from '../src/core/configurationHistory';
import { hashContent } from '../src/core/content';
import { HistoryStore } from '../src/core/store';

describe('configuration history',()=>{
  it('classifies supported manifests, settings and migrations',()=>{
    assert.equal(configurationKind('web/package-lock.json'),'dependency');
    assert.equal(configurationKind('src/tsconfig.build.json'),'configuration');
    assert.equal(configurationKind('.vscode/settings.json'),'configuration');
    assert.equal(configurationKind('db/migrations/001.sql'),'migration');
    assert.equal(configurationKind('src/app.ts'),undefined);
  });
  it('includes baseline and later changes while excluding hidden rename origins',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-config-history-'));
    try{
      const workspaceId=hashContent('workspace'),store=new HistoryStore(root,workspaceId),session=await store.startSession();
      const common={schemaVersion:1 as const,workspaceId,sessionId:session.id,timestamp:1};
      const hash=await store.storeContent('{}');
      await store.append({...common,id:'start',sequence:1,kind:'session-start'},1000);
      await store.append({...common,id:'baseline',sequence:2,kind:'workspace-baseline'},1000);
      await store.snapshot(session.id,2,{'package.json':hash,'private/tsconfig.json':hash},true);
      await store.append({...common,id:'modify',sequence:3,kind:'modify',path:'package.json',contentHash:hash},1000);
      await store.append({...common,id:'rename',sequence:4,kind:'rename',oldPath:'private/tsconfig.json',path:'tsconfig.json'},1000);
      const found=await listConfigurationHistory(store,{patterns:['private'],rootPrefixes:[]});
      assert.deepStrictEqual(found.changes.map(item=>item.change),['modify','baseline']);
      assert.ok(found.changes.every(item=>item.path==='package.json'));
      await assert.rejects(listConfigurationHistory(store,{patterns:[],rootPrefixes:[],isCancelled:()=>true}),/cancelled/);
    }finally{await fs.rm(root,{recursive:true,force:true});}
  });
  it('continues after an oversized baseline and marks coverage incomplete',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-config-large-'));
    try{
      const workspaceId=hashContent('workspace'),store=new HistoryStore(root,workspaceId),session=await store.startSession();
      const common={schemaVersion:1 as const,workspaceId,sessionId:session.id,timestamp:1};
      await store.append({...common,id:'start',sequence:1,kind:'session-start'},1000);
      await store.append({...common,id:'baseline',sequence:2,kind:'workspace-baseline'},1000);
      const hash=await store.storeContent('x');
      const files=Object.fromEntries(Array.from({length:5001},(_,i)=>['src/'+i+'.ts',hash]));
      await store.snapshot(session.id,2,files,true);
      await store.append({...common,id:'change',sequence:3,kind:'modify',path:'package.json'},1000);
      const result=await listConfigurationHistory(store,{patterns:[],rootPrefixes:[]});
      assert.equal(result.incomplete,true);
      assert.deepStrictEqual(result.changes.map(item=>item.path),['package.json']);
    }finally{await fs.rm(root,{recursive:true,force:true});}
  });
});
