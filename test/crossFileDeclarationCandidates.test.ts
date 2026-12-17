import { strict as assert } from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { hashContent } from '../src/core/content';
import { findCrossFileDeclarationCandidates } from '../src/core/crossFileDeclarationCandidates';
import { HistoryStore } from '../src/core/store';
import { TemporalSymbolSearchCancelledError } from '../src/core/temporalSymbolParser';

async function fixture(baseline:Record<string,string>={}){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-cross-file-'));
  const workspaceId=hashContent('cross-file-workspace'),store=new HistoryStore(root,workspaceId),session=await store.startSession();
  const common={schemaVersion:1 as const,workspaceId,sessionId:session.id,timestamp:1};
  const files:Record<string,string>={};
  for(const [file,source] of Object.entries(baseline))files[file]=await store.storeContent(source);
  await store.append({...common,id:'start',sequence:1,kind:'session-start'},1000);
  await store.append({...common,id:'baseline',sequence:2,kind:'workspace-baseline'},1000);
  await store.snapshot(session.id,2,files,true);
  const append=async(sequence:number,kind:'create'|'modify'|'delete'|'rename',file:string,source?:string,oldPath?:string)=>{
    const contentHash=source===undefined?undefined:await store.storeContent(source);
    await store.append({...common,id:`event-${sequence}`,sequence,kind,path:file,oldPath,contentHash,timestamp:sequence},1000);
  };
  return {root,store,sessionId:session.id,append};
}

describe('cross-file declaration candidates',()=>{
  it('links exact moves and name-only renames to observed versions without claiming identity',async()=>{
    const f=await fixture({'a.ts':'export function oldName() { return 1; }\nexport class Box {}'});
    try{
      await f.append(3,'modify','a.ts','');
      await f.append(4,'create','b.ts','export function newName() { return 1; }\nexport class Box {}');
      const result=await findCrossFileDeclarationCandidates(f.store,f.sessionId,['a.ts','b.ts'],{fromSequence:3,throughSequence:4});
      assert.equal(result.coverage,'complete');
      assert.deepEqual(result.candidates.map(c=>[c.status,c.relationship]).sort(),[
        ['unique-within-scope','move'],['unique-within-scope','rename-and-move']]);
      const renamed=result.candidates.find(c=>c.relationship==='rename-and-move')!;
      assert.equal(renamed.removed[0]?.name,'oldName');assert.equal(renamed.added[0]?.name,'newName');
      assert.equal(renamed.removed[0]?.sequence,2);assert.equal(renamed.removed[0]?.eventId,'baseline');
      assert.equal(renamed.removed[0]?.changeSequence,3);assert.equal(renamed.added[0]?.changeSequence,4);
      assert.equal(renamed.removed[0]?.nameIndependentFingerprint,renamed.added[0]?.nameIndependentFingerprint);
      assert.notEqual(renamed.removed[0]?.declarationFingerprint,renamed.added[0]?.declarationFingerprint);
      assert.equal(renamed.added[0]?.contentHash,hashContent('export function newName() { return 1; }\nexport class Box {}'));
    }finally{await fs.rm(f.root,{recursive:true,force:true});}
  });

  it('preserves ambiguity for multiple matching destinations and downgrades incomplete evidence',async()=>{
    const source='export function f() { return 1; }';
    const f=await fixture({'a.ts':source,'broken.ts':'function {'});
    try{
      await f.append(3,'delete','a.ts');await f.append(4,'create','b.ts',source);await f.append(5,'create','c.ts',source);
      const ambiguous=await findCrossFileDeclarationCandidates(f.store,f.sessionId,['a.ts','b.ts','c.ts'],{fromSequence:3,throughSequence:5});
      assert.equal(ambiguous.candidates[0]?.status,'ambiguous');assert.equal(ambiguous.candidates[0]?.added.length,2);
      const partial=await findCrossFileDeclarationCandidates(f.store,f.sessionId,['a.ts','b.ts','broken.ts'],{fromSequence:3,throughSequence:5});
      assert.equal(partial.coverage,'partial');assert.ok(partial.limits.includes('syntax-diagnostics'));
      assert.equal(partial.candidates[0]?.status,'incomplete');
    }finally{await fs.rm(f.root,{recursive:true,force:true});}
  });

  it('does not treat a recorded file rename and a later copy as a declaration move',async()=>{
    const source='export function f() { return 1; }',f=await fixture({'a.ts':source});
    try{
      await f.append(3,'rename','b.ts',undefined,'a.ts');
      await f.append(4,'create','c.ts',source);
      const result=await findCrossFileDeclarationCandidates(f.store,f.sessionId,['a.ts','c.ts'],{fromSequence:3,throughSequence:4});
      assert.equal(result.coverage,'complete');assert.deepEqual(result.candidates,[]);
      const includingDestination=await findCrossFileDeclarationCandidates(f.store,f.sessionId,['a.ts','b.ts','c.ts'],{fromSequence:3,throughSequence:4});
      assert.deepEqual(includingDestination.candidates,[]);
    }finally{await fs.rm(f.root,{recursive:true,force:true});}
  });

  it('does not match changed bodies, nested declarations, or different extensions',async()=>{
    const f=await fixture({'a.ts':'export function f() { return 1; }\nexport class Box { run() {} }'});
    try{
      await f.append(3,'delete','a.ts');
      await f.append(4,'create','b.ts','export function f() { return 2; }\nexport class Other { run() { } }');
      await f.append(5,'create','c.js','export function f() { return 1; }');
      const result=await findCrossFileDeclarationCandidates(f.store,f.sessionId,['a.ts','b.ts','c.js'],{fromSequence:3,throughSequence:5});
      assert.deepEqual(result.candidates,[]);
    }finally{await fs.rm(f.root,{recursive:true,force:true});}
  });

  it('does not pair changes outside the bounded sequence distance',async()=>{
    const source='export function f() { return 1; }',f=await fixture({'a.ts':source});
    try{
      await f.append(3,'delete','a.ts');
      for(let sequence=4;sequence<105;sequence++)await f.store.append({schemaVersion:1,workspaceId:f.store.workspaceId,
        sessionId:f.sessionId,id:`noise-${sequence}`,sequence,timestamp:sequence,kind:'session-start'},1000);
      await f.append(105,'create','b.ts',source);
      const result=await findCrossFileDeclarationCandidates(f.store,f.sessionId,['a.ts','b.ts'],{fromSequence:3,throughSequence:105});
      assert.equal(result.coverage,'complete');assert.deepEqual(result.candidates,[]);
    }finally{await fs.rm(f.root,{recursive:true,force:true});}
  });

  it('rejects excluded or invalid scope before reading content and propagates cancellation',async()=>{
    const f=await fixture({'private/a.ts':'export class Secret {}','b.ts':'export class B {}'});
    try{
      let reads=0;const original=f.store.getContentBounded.bind(f.store);
      f.store.getContentBounded=async(...args:Parameters<typeof original>)=>{reads++;return original(...args);};
      await assert.rejects(findCrossFileDeclarationCandidates(f.store,f.sessionId,['private/a.ts','b.ts'],{fromSequence:1,throughSequence:2,excludePatterns:['private/**']}),/visible/);
      await assert.rejects(findCrossFileDeclarationCandidates(f.store,f.sessionId,['../a.ts','b.ts'],{fromSequence:1,throughSequence:2}),/visible/);
      await assert.rejects(findCrossFileDeclarationCandidates(f.store,f.sessionId,['b.ts','b.ts'],{fromSequence:1,throughSequence:2}),/scope/);
      await assert.rejects(findCrossFileDeclarationCandidates(f.store,f.sessionId,['b.ts','c.ts'],{fromSequence:1,throughSequence:2001}),/scope/);
      await assert.rejects(findCrossFileDeclarationCandidates(f.store,f.sessionId,['b.ts','c.ts'],{fromSequence:1,throughSequence:2,isCancelled:()=>true}),TemporalSymbolSearchCancelledError);
      assert.equal(reads,0);
    }finally{await fs.rm(f.root,{recursive:true,force:true});}
  });
});
