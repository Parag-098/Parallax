import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { hashContent } from '../src/core/content';
import { compareHistoricalStates } from '../src/core/historicalStateComparison';
import { HistoryStore } from '../src/core/store';

describe('historical state comparison',()=>{
 it('compares eligible files while omitting known binary and symlink paths',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-compare-omissions-'));
  try{
   const workspaceId=hashContent('workspace'),history=new HistoryStore(root,workspaceId);
   const a=await history.startSession(),b=await history.startSession();
   const one=await history.storeContent('one'),two=await history.storeContent('two');
   for(const session of [a,b]){
    const common={schemaVersion:1 as const,workspaceId,sessionId:session.id,timestamp:1};
    await history.append({...common,id:randomUUID(),sequence:1,kind:'session-start'},1000);
    await history.append({...common,id:randomUUID(),sequence:2,kind:'workspace-baseline'},1000);
    await history.snapshot(session.id,2,{'src/a.ts':session===a?one:two},true,['image.png','linked']);
   }
   const result=await compareHistoricalStates(history,{sessionId:a.id,sequence:2},{sessionId:b.id,sequence:2},{patterns:[],rootPrefixes:[]});
   assert.deepStrictEqual(result.changes,[{path:'src/a.ts',kind:'modified'}]);
   assert.equal(result.omitted,2);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
 it('compares separate sessions and omits excluded rename lineage',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-compare-'));
  try{
   const workspaceId=hashContent('workspace'),history=new HistoryStore(root,workspaceId);
   const a=await history.startSession(),b=await history.startSession();
   const one=await history.storeContent('one'),two=await history.storeContent('two');
   for(const session of [a,b]){
    const common={schemaVersion:1 as const,workspaceId,sessionId:session.id,timestamp:1};
    await history.append({...common,id:randomUUID(),sequence:1,kind:'session-start'},1000);
    await history.append({...common,id:randomUUID(),sequence:2,kind:'workspace-baseline'},1000);
    await history.snapshot(session.id,2,{'src/a.ts':session===a?one:two,'private/b.ts':one},true);
   }
   const common={schemaVersion:1 as const,workspaceId,sessionId:b.id,timestamp:1};
   await history.append({...common,id:randomUUID(),sequence:3,kind:'rename',oldPath:'private/b.ts',path:'src/b.ts'},1000);
   await history.append({...common,id:randomUUID(),sequence:4,kind:'modify',path:'src/b.ts',contentHash:two},1000);
   const policy={patterns:['private/**'],rootPrefixes:[]};
   const result=await compareHistoricalStates(history,{sessionId:a.id,sequence:2},{sessionId:b.id,sequence:4},policy);
   assert.deepStrictEqual(result.changes,[{path:'src/a.ts',kind:'modified'}]);
   assert.equal(result.omitted,1);
   await assert.rejects(compareHistoricalStates(history,{sessionId:a.id,sequence:3},{sessionId:b.id,sequence:4},policy),/prefix/);
   await assert.rejects(compareHistoricalStates(history,{sessionId:a.id,sequence:2},{sessionId:b.id,sequence:4},policy,()=>true),/cancelled/);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
});
