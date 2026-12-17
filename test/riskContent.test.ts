import * as assert from 'assert';
import { HistoryEvent } from '../src/core/model';
import { scanRiskEventContentForSecrets } from '../src/core/riskContent';

const workspaceId = 'a'.repeat(64);
const sessionId = 'risk-content-session';
function event(sequence: number, kind: HistoryEvent['kind'], path: string, contentHash?: string): HistoryEvent {
 return { schemaVersion: 1, id: `risk-content-${sequence}`, workspaceId, sessionId, sequence, timestamp: sequence, kind, path, ...(contentHash ? { contentHash } : {}) };
}

describe('bounded session risk content scan',()=>{
 it('deduplicates verified content references and returns only event IDs for a match',async()=>{
  const hash='b'.repeat(64),value=`export const apiKey = "ghp_${'c'.repeat(40)}";`,calls:string[]=[];
  const result=await scanRiskEventContentForSecrets([event(1,'create','src/one.ts',hash),event(2,'modify','src/two.ts',hash)],{
   isPathExcluded:()=>false,
   readBlob:async(contentHash,maxBytes)=>{calls.push(`${contentHash}:${maxBytes}`);return{text:value,byteLength:Buffer.byteLength(value,'utf8')};},
  });
  assert.deepStrictEqual([...result.matchingEventIds],['risk-content-1','risk-content-2']);assert.strictEqual(result.blobsRead,1);assert.strictEqual(result.bytesRead,Buffer.byteLength(value,'utf8'));assert.strictEqual(result.incomplete,false);assert.strictEqual(calls.length,1);assert.ok(!JSON.stringify(result).includes(value));
 });

 it('does not read currently excluded paths or non-file events',async()=>{
  const calls:string[]=[];
  const result=await scanRiskEventContentForSecrets([event(1,'create','private/credentials.ts','b'.repeat(64)),event(2,'session-start','src/session.ts','c'.repeat(64))],{
   isPathExcluded:path=>path.startsWith('private/'),readBlob:async hash=>{calls.push(hash);return{text:'safe text',byteLength:9};},
  });
  assert.deepStrictEqual(calls,[]);assert.deepStrictEqual([...result.matchingEventIds],[]);assert.strictEqual(result.incomplete,false);
 });

 it('marks the scan incomplete when the unique-blob cap omits further references',async()=>{
  let reads=0;
  const result=await scanRiskEventContentForSecrets([event(1,'modify','src/a.ts','b'.repeat(64)),event(2,'modify','src/b.ts','c'.repeat(64))],{
   isPathExcluded:()=>false,limits:{maxBlobs:1},readBlob:async(_hash,_maxBytes)=>{reads++;return{text:'safe',byteLength:4};},
  });
  assert.strictEqual(reads,1);assert.strictEqual(result.blobsRead,1);assert.strictEqual(result.incomplete,true);
 });

 it('bounds each read by the remaining aggregate byte allowance',async()=>{
  const limits:number[]=[];
  const result=await scanRiskEventContentForSecrets([event(1,'modify','src/a.ts','b'.repeat(64)),event(2,'modify','src/b.ts','c'.repeat(64))],{
   isPathExcluded:()=>false,limits:{maxBytesPerBlob:8,maxTotalBytes:5},readBlob:async(hash,maxBytes)=>{limits.push(maxBytes);const text=hash==='b'.repeat(64)?'abc':'def';return Buffer.byteLength(text,'utf8')>maxBytes?{tooLarge:true,byteLength:Buffer.byteLength(text,'utf8')}:{text,byteLength:Buffer.byteLength(text,'utf8')};},
  });
  assert.deepStrictEqual(limits,[5,2]);assert.strictEqual(result.bytesRead,3);assert.strictEqual(result.incomplete,true);
 });

 it('fails closed when a referenced blob cannot be read or verified',async()=>{
  await assert.rejects(scanRiskEventContentForSecrets([event(1,'modify','src/a.ts','b'.repeat(64))],{
   isPathExcluded:()=>false,readBlob:async()=>{throw new Error('content integrity failure');},
  }),/content integrity failure/);
 });

 it('cancels before reading the next blob when the review context changes',async()=>{
  let checks=0,reads=0;
  await assert.rejects(scanRiskEventContentForSecrets([event(1,'modify','src/a.ts','b'.repeat(64))],{
   isPathExcluded:()=>false,isCancelled:()=>++checks>1,readBlob:async()=>{reads++;return{text:'safe',byteLength:4};},
  }),/Risk content scan cancelled/);
  assert.strictEqual(reads,0);
 });

 it('rejects malformed event paths and content references before reading',async()=>{
  let reads=0;
  await assert.rejects(scanRiskEventContentForSecrets([event(1,'modify','../outside.ts','b'.repeat(64))],{
   isPathExcluded:()=>false,readBlob:async()=>{reads++;return{text:'safe',byteLength:4};},
  }),/invalid path or content reference/);
  await assert.rejects(scanRiskEventContentForSecrets([event(1,'modify','src/a.ts','not-a-hash')],{
   isPathExcluded:()=>false,readBlob:async()=>{reads++;return{text:'safe',byteLength:4};},
  }),/invalid path or content reference/);
  assert.strictEqual(reads,0);
 });
});
