import { strict as assert } from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { HistoryStore } from '../src/core/store';
import { reconstruct, reconstructWorkspaceAt, reconstructWorkspaceReferences } from '../src/core/reconstruct';

describe('reconstruction gaps', () => {
  it('refuses a missing target after a snapshot even when a later event exists', async () => {
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-gap-'));
    const store=new HistoryStore(root,'workspace');
    try {
      const session=await store.startSession(),hash=await store.storeContent('original');
      await store.snapshot(session.id,2,{'a.ts':hash},true);
      await store.append({schemaVersion:1,id:'event-4',workspaceId:'workspace',sessionId:session.id,
        sequence:4,timestamp:4,kind:'delete',path:'a.ts'},1000);
      const events=await store.events(session.id);
      const missing=/Incomplete event history|History before (?:retained events|sequence \d+)/;
      await assert.rejects(reconstructWorkspaceAt(store,session.id,3),missing);
      await assert.rejects(reconstructWorkspaceReferences(store,events,3),missing);
      await assert.rejects(reconstruct(store,events,3,'a.ts'),missing);
      await assert.rejects(reconstructWorkspaceReferences(store,[],3),/unavailable/);
    } finally {
      await store.releaseWriterLease();
      await fs.rm(root,{recursive:true,force:true});
    }
  });
});
