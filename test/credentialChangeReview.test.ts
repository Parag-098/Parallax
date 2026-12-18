import * as assert from 'assert';
import { hashContent } from '../src/core/content';
import { credentialFingerprints } from '../src/core/secretDetection';
import { reviewIntroducedCredentials } from '../src/core/credentialChangeReview';
import type { HistoryEvent } from '../src/core/model';

describe('credential version review',()=>{
 const token='gh'+'p_'+'A'.repeat(36),other='gh'+'p_'+'B'.repeat(36);
 const key=(body:string)=>'-----BEGIN '+'PRIVATE KEY-----\n'+body+'\n-----END '+'PRIVATE KEY-----';
 it('compares recognized values without returning credentials and detects changed key material',()=>{
  const first=credentialFingerprints(token+'\n'+key('one'))!;
  const second=credentialFingerprints(token+'\n'+key('two'))!;
  assert.equal(first.size,2);assert.equal(second.size,2);
  assert.equal([...first.keys()].filter(id=>second.has(id)).length,1);
  assert.ok(!JSON.stringify([...first]).includes(token));
  assert.equal(credentialFingerprints('-----BEGIN '+'PRIVATE KEY-----'),undefined);
  assert.deepEqual(credentialFingerprints('const foo = "'+token+'"'),credentialFingerprints('const token = "'+token+'"'));
 });
 it('bounds malformed private-key scanning and rejects nested key headers',function(){
  this.timeout(2000);
  const header='-----BEGIN '+'PRIVATE KEY-----\n';
  assert.equal(credentialFingerprints(header.repeat(30_000)),undefined);
  assert.equal(credentialFingerprints(header+key('nested')),undefined);
  assert.equal(credentialFingerprints(key('one')+'\n'+key('two'))?.size,2);
 });
 it('reports introduced values, preserves uncertain predecessor coverage, and respects visibility',async()=>{
  const texts=[token,token+'\nordinary change',other, key('one'),key('two')];
  const blobs=new Map(texts.map(text=>[hashContent(text),text]));
  const event=(id:string,after:number,before?:number):HistoryEvent=>({
   schemaVersion:1,id,workspaceId:hashContent('workspace'),sessionId:'session',sequence:3,timestamp:1,
   kind:'modify',path:id+'.txt',contentHash:hashContent(texts[after]!),
   ...(before===undefined?{}:{previousHash:hashContent(texts[before]!)}),
  });
  const events=[event('unchanged',1,0),event('new',2,0),event('key',4,3),event('unknown',2),event('hidden',2,0)];
  const result=await reviewIntroducedCredentials(events,{
   visible:name=>name!=='hidden.txt',
   verifiedPrevious:new Map(events.filter(e=>e.previousHash).map(e=>[e.id,e.previousHash!])),
   verifiedCreates:new Set(),
   read:async hash=>{const text=blobs.get(hash)!;return{text,byteLength:Buffer.byteLength(text)};},
  });
  assert.deepEqual([...result.eventIds],['new','key','unknown']);assert.equal(result.incomplete,true);
 });
 it('fails closed for corrupt content and supports cancellation',async()=>{
  const event:HistoryEvent={schemaVersion:1,id:'event',workspaceId:hashContent('workspace'),sessionId:'session',
   sequence:3,timestamp:1,kind:'create',path:'file',contentHash:hashContent(token)};
  const options={visible:()=>true,verifiedPrevious:new Map<string,string>(),verifiedCreates:new Set(['event']),
   read:async()=>({text:'corrupt',byteLength:7})};
  assert.equal((await reviewIntroducedCredentials([event],options)).incomplete,true);
  await assert.rejects(()=>reviewIntroducedCredentials([event],{...options,cancelled:()=>true}),/cancelled/);
 });
});
