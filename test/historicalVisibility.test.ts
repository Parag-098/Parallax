import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { hashContent } from '../src/core/content';
import { visibleHistoricalEventIds } from '../src/core/historicalVisibility';
import { HistoryEvent } from '../src/core/model';
import { HistoryStore } from '../src/core/store';

describe('historical visibility provenance',()=>{
  it('keeps renamed excluded content hidden until a new creation follows deletion',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-visibility-'));
    try{
      const workspaceId=hashContent('workspace'),store=new HistoryStore(root,workspaceId),session=await store.startSession();
      const contentHash=await store.storeContent('fixture');
      const common={schemaVersion:1 as const,workspaceId,sessionId:session.id,timestamp:1};
      const events:HistoryEvent[]=[
        {...common,id:'start',sequence:1,kind:'session-start'},
        {...common,id:'baseline',sequence:2,kind:'workspace-baseline'},
        {...common,id:'rename',sequence:3,kind:'rename',oldPath:'private/a.ts',path:'src/a.ts'},
        {...common,id:'edit',sequence:4,kind:'modify',path:'src/a.ts',contentHash},
        {...common,id:'duplicate',sequence:5,kind:'create',path:'src/a.ts',contentHash},
        {...common,id:'delete',sequence:6,kind:'delete',path:'src/a.ts'},
        {...common,id:'new',sequence:7,kind:'create',path:'src/a.ts',contentHash},
      ];
      for(const event of events)await store.append(event,1000);
      await store.snapshot(session.id,2,{'private/a.ts':contentHash},true);
      const visible=await visibleHistoricalEventIds(store,session.id,events,['private/**'],[]);
      assert.deepStrictEqual([...visible],['new']);
      await assert.rejects(visibleHistoricalEventIds(store,session.id,events,[],[],()=>true),/cancelled/);
    }finally{await fs.rm(root,{recursive:true,force:true});}
  });
});
