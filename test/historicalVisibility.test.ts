import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { hashContent } from '../src/core/content';
import { visibleHistoricalEventIds } from '../src/core/historicalVisibility';
import { HistoryEvent } from '../src/core/model';
import { HistoryStore } from '../src/core/store';

describe('historical visibility provenance',()=>{
  it('ignores metadata content and proves new-file absence only from complete inventory or deletion',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-lineage-'));
    try{
      const workspaceId=hashContent('workspace'),store=new HistoryStore(root,workspaceId),session=await store.startSession();
      const a=await store.storeContent('a'),b=await store.storeContent('hidden'),c=await store.storeContent('c');
      const common={schemaVersion:1 as const,workspaceId,sessionId:session.id,timestamp:1};
      const events:HistoryEvent[]=[
        {...common,id:'start',sequence:1,kind:'session-start'},
        {...common,id:'baseline',sequence:2,kind:'workspace-baseline'},
        {...common,id:'metadata',sequence:3,kind:'checkpoint',path:'src/a.ts',contentHash:b},
        {...common,id:'edit',sequence:4,kind:'modify',path:'src/a.ts',contentHash:c,previousHash:b},
        {...common,id:'duplicate-create',sequence:5,kind:'create',path:'src/a.ts',contentHash:c},
        {...common,id:'new',sequence:6,kind:'create',path:'src/new.ts',contentHash:c},
        {...common,id:'delete',sequence:7,kind:'delete',path:'src/a.ts'},
        {...common,id:'recreate',sequence:8,kind:'create',path:'src/a.ts',contentHash:a},
      ];
      await store.snapshot(session.id,2,{'src/a.ts':a,'private/b.ts':b},true);
      const previous=new Map<string,string>(),creates=new Set<string>(),observed=new Set<string>();
      const visible=await visibleHistoricalEventIds(store,session.id,events.slice(2),['private/**'],[],()=>false,events,previous,creates,observed);
      assert.equal(previous.has('edit'),false);assert.equal(visible.has('metadata'),false);
      assert.deepStrictEqual([...creates],['recreate']);assert.deepStrictEqual([...observed],['new','recreate']);
      await store.snapshot(session.id,2,{'src/a.ts':a},false,['private/b.ts']);
      creates.clear();
      await visibleHistoricalEventIds(store,session.id,events.slice(2),['private/**'],[],()=>false,events,previous,creates);
      assert.deepStrictEqual([...creates],['recreate']);
      const missing:HistoryEvent[]=[events[0]!,events[1]!,
        {...common,id:'hashless',sequence:3,kind:'modify',path:'src/a.ts'},
        {...common,id:'stale',sequence:4,kind:'modify',path:'src/a.ts',contentHash:c,previousHash:a},
        {...common,id:'unknown',sequence:5,kind:'modify',path:'src/new.ts'},
        {...common,id:'not-new',sequence:6,kind:'create',path:'src/new.ts',contentHash:c}];
      previous.clear();creates.clear();
      await visibleHistoricalEventIds(store,session.id,missing.slice(2),[],[],()=>false,missing,previous,creates);
      assert.equal(previous.size,0);assert.equal(creates.size,0);
      const malformed=events.map(event=>event.id==='edit'?{...event,oldPath:'private/b.ts'}:event);
      await assert.rejects(visibleHistoricalEventIds(store,session.id,[malformed[3]!],['private/**'],[],()=>false,malformed),/Unexpected old path/);
    }finally{await fs.rm(root,{recursive:true,force:true});}
  });
  it('rejects duplicate history identities and substituted candidate content',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-identity-'));
    try{
      const workspaceId=hashContent('workspace'),store=new HistoryStore(root,workspaceId),session=await store.startSession();
      const hash=await store.storeContent('visible');
      const common={schemaVersion:1 as const,workspaceId,sessionId:session.id,timestamp:1};
      const events:HistoryEvent[]=[
        {...common,id:'start',sequence:1,kind:'session-start'},
        {...common,id:'baseline',sequence:2,kind:'workspace-baseline'},
        {...common,id:'first',sequence:3,kind:'modify',path:'a.ts',contentHash:hash},
        {...common,id:'second',sequence:4,kind:'modify',path:'a.ts',contentHash:hash},
      ];
      await store.snapshot(session.id,2,{'a.ts':hash},true);
      const duplicate=events.map(event=>event.id==='second'?{...event,id:'first'}:event);
      await assert.rejects(visibleHistoricalEventIds(store,session.id,[duplicate[3]!],[],[],()=>false,duplicate),/duplicate/);
      await assert.rejects(visibleHistoricalEventIds(store,session.id,[{...events[3]!,contentHash:'f'.repeat(64)}],[],[],()=>false,events),/does not match/);
      await assert.rejects(visibleHistoricalEventIds(store,session.id,[events[3]!,events[3]!],[],[],()=>false,events),/does not match/);
    }finally{await fs.rm(root,{recursive:true,force:true});}
  });
  it('binds previous hashes to the visible prior version',async()=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-previous-'));
    try{
      const workspaceId=hashContent('workspace'),store=new HistoryStore(root,workspaceId),session=await store.startSession();
      const prior=await store.storeContent('prior'),next=await store.storeContent('next'),hidden=await store.storeContent('hidden');
      const common={schemaVersion:1 as const,workspaceId,sessionId:session.id,timestamp:1};
      const events:HistoryEvent[]=[
       {...common,id:'start',sequence:1,kind:'session-start'},
       {...common,id:'baseline',sequence:2,kind:'workspace-baseline'},
       {...common,id:'forged',sequence:3,kind:'modify',path:'package.json',contentHash:next,previousHash:hidden},
       {...common,id:'valid',sequence:4,kind:'modify',path:'package.json',contentHash:prior,previousHash:next}
      ];
      for(const event of events)await store.append(event,1000);
      await store.snapshot(session.id,2,{'package.json':prior,'private/file':hidden},true);
      const previous=new Map<string,string>();
      await visibleHistoricalEventIds(store,session.id,events,['private/**'],[],()=>false,undefined,previous);
      assert.deepStrictEqual([...previous],[['valid',next]]);
    }finally{await fs.rm(root,{recursive:true,force:true});}
  });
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
