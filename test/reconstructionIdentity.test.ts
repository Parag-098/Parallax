import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { hashContent } from '../src/core/content';
import type { HistoryEvent } from '../src/core/model';
import { reconstructAt, reconstructWorkspaceAt, reconstructWorkspaceReferences } from '../src/core/reconstruct';
import { HistoryStore } from '../src/core/store';

describe('reconstruction event identity',()=>{
  it('rejects foreign workspace and session records with or without a final newline',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-replay-identity-'));
    try{
      const workspaceId=hashContent('workspace'),store=new HistoryStore(root,workspaceId),session=await store.startSession();
      const common={schemaVersion:1 as const,workspaceId,sessionId:session.id,timestamp:1};
      const start:HistoryEvent={...common,id:'start',sequence:1,kind:'session-start'};
      const changed:HistoryEvent={...common,id:'change',sequence:2,kind:'create',path:'a.ts',contentHash:hashContent('foreign')};
      const file=path.join(root,`events-${session.id}.jsonl`);
      for(const foreign of [{...changed,workspaceId:hashContent('other')},{...changed,sessionId:'other'}]){
        for(const ending of ['','\n']){
          await fs.writeFile(file,JSON.stringify(start)+'\n'+JSON.stringify(foreign)+ending);
          await assert.rejects(store.eventsBetween(session.id,0,2),/another workspace or session/);
          await assert.rejects(reconstructWorkspaceAt(store,session.id,2,{shouldReadContent:()=>false}),/another workspace or session/);
          await assert.rejects(reconstructAt(store,session.id,2,'a.ts'),/another workspace or session/);
        }
      }
      await assert.rejects(reconstructWorkspaceReferences(store,[start,{...changed,workspaceId:hashContent('other')}],2),/another workspace or session/);
    }finally{await fs.rm(root,{recursive:true,force:true});}
  });
  it('does not apply content references on metadata events',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-replay-metadata-'));
    try{
      const workspaceId=hashContent('workspace'),store=new HistoryStore(root,workspaceId),session=await store.startSession();
      const common={schemaVersion:1 as const,workspaceId,sessionId:session.id,timestamp:1};
      const events:HistoryEvent[]=[{...common,id:'start',sequence:1,kind:'session-start'},
        {...common,id:'metadata',sequence:2,kind:'checkpoint',path:'a.ts',contentHash:hashContent('foreign')}];
      await fs.writeFile(path.join(root,`events-${session.id}.jsonl`),events.map(event=>JSON.stringify(event)).join('\n')+'\n');
      assert.equal((await reconstructWorkspaceAt(store,session.id,2,{shouldReadContent:()=>false})).size,0);
    }finally{await fs.rm(root,{recursive:true,force:true});}
  });
});
