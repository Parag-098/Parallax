import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { hashContent } from '../src/core/content';
import { compareHistoricalSymbols } from '../src/core/historicalSymbolHistory';
import { HistoryStore } from '../src/core/store';
import { TemporalSymbolParser, TemporalSymbolSearchCancelledError } from '../src/core/temporalSymbolParser';

async function fixture(baseline:Record<string,string>={}){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-symbol-history-'));
  const workspaceId=hashContent('workspace'),store=new HistoryStore(root,workspaceId),session=await store.startSession();
  const common={schemaVersion:1 as const,workspaceId,sessionId:session.id,timestamp:1};
  const files:Record<string,string>={};
  for(const [name,body] of Object.entries(baseline))files[name]=await store.storeContent(body);
  await store.append({...common,id:'start',sequence:1,kind:'session-start'},1000);
  await store.append({...common,id:'baseline',sequence:2,kind:'workspace-baseline'},1000);
  await store.snapshot(session.id,2,files,true);
  const append=async(sequence:number,kind:'create'|'modify'|'save'|'delete'|'rename',name:string,body?:string,oldPath?:string)=>{
    const contentHash=body===undefined?undefined:await store.storeContent(body);
    await store.append({...common,id:'event-'+sequence,sequence,kind,path:name,oldPath,contentHash,timestamp:sequence},1000);
  };
  return {root,store,sessionId:session.id,append};
}

describe('structural historical symbol comparison',()=>{
  it('compares Python methods across recorded versions',async()=>{
    const f=await fixture({'src/box.py':'class Box:\n    def run(self):\n        return 1\n'});
    try{
      await f.append(3,'modify','src/box.py','class Box:\n    def run(self):\n        return 2\n');
      const result=await compareHistoricalSymbols(f.store,f.sessionId,'src/box.py');
      assert.equal(result.coverage,'complete');
      assert.ok(result.changes.some(c=>c.change==='modified'&&c.kind==='method'&&c.name==='run'&&c.container[0]==='Box'));
    }finally{await fs.rm(f.root,{recursive:true,force:true});}
  });
  it('fingerprints exact declaration text only when requested',async()=>{
    const parser=new TemporalSymbolParser();
    try{
      const source='export function alpha() { return 1; }\nexport function beta() {}';
      const ordinary=await parser.parse(source,'.ts',()=>false);
      const fingerprinted=await parser.parse(source,'.ts',()=>false,undefined,true);
      assert.equal(ordinary.status,'ok');assert.equal(fingerprinted.status,'ok');
      if(ordinary.status!=='ok'||fingerprinted.status!=='ok')return;
      assert.equal(ordinary.declarations[0]?.fingerprint,undefined);
      assert.equal(fingerprinted.declarations[0]?.fingerprint,hashContent('export function alpha() { return 1; }'));
      assert.equal(fingerprinted.declarations[1]?.fingerprint,hashContent('export function beta() {}'));
    }finally{await parser.dispose();}
  });

  it('compares declaration bodies, locations, additions and removals across a rename',async()=>{
    const f=await fixture({'old.ts':'export function alpha() { return 1; }\nexport type Gone = string;'});
    try{
      await f.append(3,'rename','new.ts',undefined,'old.ts');
      await f.append(4,'modify','new.ts','\nexport function alpha() { return 2; }\nexport type Added = number;');
      await f.append(5,'save','new.ts','\nexport function alpha() { return 2; }\nexport type Added = number;');
      await f.append(6,'delete','new.ts');
      const result=await compareHistoricalSymbols(f.store,f.sessionId,'new.ts');
      assert.equal(result.coverage,'complete');
      assert.deepEqual(result.changes.filter(c=>c.sequence===4).map(c=>[c.change,c.name]).sort(),
        [['added','Added'],['modified','alpha'],['removed','Gone']].sort());
      const alpha=result.changes.find(c=>c.change==='modified'&&c.name==='alpha')!;
      assert.equal(alpha.before?.path,'old.ts');assert.equal(alpha.after?.path,'new.ts');
      assert.equal(alpha.before?.sequence,2);assert.equal(alpha.after?.line,2);
      assert.equal(result.changes.filter(c=>c.sequence===6&&c.change==='removed').length,2);
      assert.equal(result.changes.filter(c=>c.sequence===5).length,0);
      const earlier=await compareHistoricalSymbols(f.store,f.sessionId,'new.ts',{throughSequence:4});
      assert.equal(earlier.changes.some(c=>c.sequence>4),false);
    }finally{await fs.rm(f.root,{recursive:true,force:true});}
  });

  it('checks excluded rename origins before opening any content',async()=>{
    const f=await fixture({'private/a.ts':'export function hidden() {}'});
    try{
      await f.append(3,'rename','public.ts',undefined,'private/a.ts');
      await f.append(4,'modify','public.ts','export function hidden() { return 1; }');
      let reads=0;
      const original=f.store.getContentBounded.bind(f.store);
      f.store.getContentBounded=async(...args:Parameters<typeof original>)=>{reads++;return original(...args);};
      const result=await compareHistoricalSymbols(f.store,f.sessionId,'public.ts',{excludePatterns:['private/**']});
      assert.equal(result.coverage,'partial');assert.ok(result.limits.includes('excluded-origin'));
      assert.deepEqual(result.changes,[]);assert.equal(reads,0);
      await assert.rejects(compareHistoricalSymbols(f.store,f.sessionId,'private/a.ts',{excludePatterns:['private/**']}),/excluded/);
      assert.equal(reads,0);
    }finally{await fs.rm(f.root,{recursive:true,force:true});}
  });

  it('reports bounded and invalid versions without inventing changes across gaps',async()=>{
    const f=await fixture();
    try{
      await f.append(3,'create','a.ts','export function f() { return 1; }');
      await f.append(4,'modify','a.ts','function {');
      await f.append(5,'modify','a.ts','export function f() { return 2; }');
      const result=await compareHistoricalSymbols(f.store,f.sessionId,'a.ts');
      assert.equal(result.coverage,'partial');assert.ok(result.limits.includes('syntax-diagnostics'));
      assert.deepEqual(result.changes.map(c=>[c.change,c.sequence]),[['added',3]]);
      const bounded=await compareHistoricalSymbols(f.store,f.sessionId,'a.ts',{maxVersions:1});
      assert.ok(bounded.limits.includes('versions'));assert.equal(bounded.changes.length,0);
      await assert.rejects(compareHistoricalSymbols(f.store,f.sessionId,'a.ts',{isCancelled:()=>true}),TemporalSymbolSearchCancelledError);
      await assert.rejects(compareHistoricalSymbols(f.store,f.sessionId,'a.ts',{maxEvents:0}),/limit/);
    }finally{await fs.rm(f.root,{recursive:true,force:true});}
  });

  it('withholds content when the bounded window cannot establish origin',async()=>{
    const f=await fixture({'a.ts':'export function f() {}'});
    try{
      await f.append(3,'modify','a.ts','export function f() { return 1; }');
      await f.append(4,'modify','a.ts','export function f() { return 2; }');
      const result=await compareHistoricalSymbols(f.store,f.sessionId,'a.ts',{maxEvents:1});
      assert.equal(result.coverage,'partial');assert.ok(result.limits.includes('origin-unavailable'));
      assert.equal(result.bytesRead,0);assert.deepEqual(result.changes,[]);
    }finally{await fs.rm(f.root,{recursive:true,force:true});}
  });
});
