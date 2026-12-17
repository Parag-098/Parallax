import { strict as assert } from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { HistoryStore } from '../src/core/store';
import { prepareHistoryArchive } from '../src/core/historyArchive';
import { mergeHistoryArchives } from '../src/core/historyArchiveMerge';

describe('closed history merge staging', () => {
  it('combines distinct sessions in a new store and refuses conflicting identities', async () => {
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-merge-')),workspaceId='a'.repeat(64);
    const create=async(name:string,text:string)=>{
      const directory=path.join(root,name);await fs.mkdir(directory);
      const config={directory,workspaceId,patterns:[],rootPrefixes:[]},store=new HistoryStore(directory,workspaceId);
      await store.acquireWriterLease();
      try{
        const session=await store.startSession(),hash=await store.storeContent(text);
        for(const [sequence,kind] of [[1,'session-start'],[2,'workspace-baseline'],[3,'session-end']] as const)
          await store.append({schemaVersion:1,id:randomUUID(),workspaceId,sessionId:session.id,sequence,timestamp:Date.now(),kind},1000);
        await store.snapshot(session.id,2,{'src/a.ts':hash},true);
        await store.checkpoint(session.id,'baseline',2);await store.endSession(session);
        return {config,session};
      }finally{await store.releaseWriterLease();}
    };
    try{
      const first=await create('first','first'),second=await create('second','second');
      const incoming=await prepareHistoryArchive(second.config),output=path.join(root,'merged');
      const preview=await mergeHistoryArchives(first.config,incoming.bytes,output);
      assert.ok('confirmation' in preview);assert.equal(preview.sessions,2);
      await assert.rejects(fs.access(output));
      await assert.rejects(mergeHistoryArchives(first.config,incoming.bytes,output,'0'.repeat(64)),/changed/);
      await mergeHistoryArchives(first.config,incoming.bytes,output,preview.confirmation);
      const reader=new HistoryStore(output,workspaceId,true);
      assert.ok(await reader.getSession(first.session.id));assert.ok(await reader.getSession(second.session.id));
      const original=await prepareHistoryArchive(first.config);
      const duplicate=await mergeHistoryArchives(first.config,original.bytes,path.join(root,'duplicate'));
      assert.equal(duplicate.duplicateSessions,1);
      const conflict=JSON.parse(original.bytes.toString('utf8')) as {sessions:{checkpoints:{name:string}[]}[]};
      conflict.sessions[0]!.checkpoints[0]!.name='different';
      await assert.rejects(mergeHistoryArchives(first.config,Buffer.from(JSON.stringify(conflict)),path.join(root,'conflict')),/Conflicting session/);
    }finally{await fs.rm(root,{recursive:true,force:true});}
  });
});
