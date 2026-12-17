import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { hashContent } from '../src/core/content';
import { DiagnosticActivityStore, DiagnosticObservation, DiagnosticUriCandidateWindow, diagnosticActivityForSession, MAX_DIAGNOSTIC_TIMELINE_OBSERVATIONS, MAX_DIAGNOSTIC_URI_CANDIDATES_INSPECTED, validateDiagnosticObservation } from '../src/core/diagnosticActivity';

function observation(workspaceId:string,sessionId=randomUUID(),observedAt=100):DiagnosticObservation{return{schemaVersion:1,kind:'observation',observationId:randomUUID(),workspaceId,sessionId,observedAt,sampledUris:2,diagnostics:{error:2,warning:1,information:0,hint:0},truncated:false};}

describe('Parallax diagnostic activity sidecar',()=>{
 it('bounds synchronous candidate URI inspection even when every URI is excluded',()=>{
  const window=new DiagnosticUriCandidateWindow<string>(),first=Array.from({length:120},(_,index)=>`private/first-${index}.ts`),second=Array.from({length:120},(_,index)=>`private/second-${index}.ts`);let inspected=0;
  window.consider([],value=>value,()=>{inspected++;return false;});window.consider(first,value=>value,()=>{inspected++;return false;});window.consider(second,value=>value,()=>{inspected++;return false;});
  const excludedOnly=window.take();assert.strictEqual(inspected,MAX_DIAGNOSTIC_URI_CANDIDATES_INSPECTED,'excluded-only batches share one inspection budget');assert.deepStrictEqual(excludedOnly.uris,[]);assert.strictEqual(excludedOnly.truncated,true,'later candidate input is explicitly truncated even when no URI was eligible');
  const anotherWindow=window.take();assert.strictEqual(anotherWindow.truncated,false,'taking an empty batch resets the window budget');window.consider(['included.ts'],value=>value,()=>true);assert.deepStrictEqual(window.take(),{uris:['included.ts'],truncated:false},'the next coalescing window starts with a fresh budget');
  const partial=new DiagnosticUriCandidateWindow<string>();partial.consider(Array.from({length:MAX_DIAGNOSTIC_URI_CANDIDATES_INSPECTED-1},(_,index)=>`private/${index}.ts`),value=>value,()=>false);partial.consider(['included.ts'],value=>value,()=>true);let skippedPredicateCalls=0;partial.consider(['not-inspected.ts'],value=>value,()=>{skippedPredicateCalls++;return true;});const partialSample=partial.take();assert.deepStrictEqual(partialSample.uris,['included.ts']);assert.strictEqual(partialSample.truncated,true);assert.strictEqual(skippedPredicateCalls,0,'the candidate beyond the remaining window budget is never inspected');
 });

 it('validates a pathless, bounded severity-count schema and rejects message or URI fields',()=>{
  const workspaceId=hashContent('diagnostic-workspace'),valid=observation(workspaceId);validateDiagnosticObservation(valid);
  assert.throws(()=>validateDiagnosticObservation({...valid,message:'private source marker'}),/Invalid diagnostic activity identity or bounds/);
  assert.throws(()=>validateDiagnosticObservation({...valid,uri:'file:///private/source.ts'}),/Invalid diagnostic activity identity or bounds/);
  assert.throws(()=>validateDiagnosticObservation({...valid,diagnostics:{...valid.diagnostics,error:5001}}),/Invalid diagnostic severity count/);
  assert.throws(()=>validateDiagnosticObservation({...valid,sampledUris:1,diagnostics:{...valid.diagnostics,error:201}}),/Diagnostic observation exceeds its count bound/);
  assert.throws(()=>validateDiagnosticObservation({...valid,diagnostics:{...valid.diagnostics,extra:1}}),/Invalid diagnostic severity counts/);
  assert.throws(()=>validateDiagnosticObservation({...valid,observedAt:8_640_000_000_000_001}),/Invalid diagnostic activity identity or bounds/);
 });

 it('filters exact sessions, sorts deterministically, and bounds timeline summaries',()=>{
  const workspaceId=hashContent('diagnostic-workspace'),sessionId=randomUUID(),rows=Array.from({length:MAX_DIAGNOSTIC_TIMELINE_OBSERVATIONS+4},(_,index)=>observation(workspaceId,index===0?randomUUID():sessionId,index)),page=diagnosticActivityForSession(rows,sessionId);
  assert.strictEqual(page.observations.length,MAX_DIAGNOSTIC_TIMELINE_OBSERVATIONS);assert.strictEqual(page.truncated,true);assert.ok(page.observations.every(item=>item.sessionId===sessionId));assert.strictEqual(page.observations[0]!.observedAt,MAX_DIAGNOSTIC_TIMELINE_OBSERVATIONS+3);
  assert.deepStrictEqual(diagnosticActivityForSession(rows,randomUUID()),{observations:[],truncated:false});
 });

 it('persists bounded summaries and reopens them in a fresh store without source data',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-diagnostic-activity-')),workspaceId=hashContent('diagnostic-workspace'),sessionId=randomUUID();
  try{
   const store=new DiagnosticActivityStore(root,workspaceId),record=observation(workspaceId,sessionId);await store.append(record);
   const raw=await fs.readFile(path.join(root,'diagnostic-observations-v1.jsonl'),'utf8');assert.strictEqual(raw.endsWith('\n'),true);assert.deepStrictEqual(Object.keys(JSON.parse(raw.trim())).sort(),['diagnostics','kind','observationId','observedAt','sampledUris','schemaVersion','sessionId','truncated','workspaceId'].sort());
   assert.deepStrictEqual(await new DiagnosticActivityStore(root,workspaceId).observations(),[record]);
   await assert.rejects(()=>store.append({...record,workspaceId:hashContent('other')}),/another workspace/);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('serializes concurrent appends from separate window stores and retains newest observations',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-diagnostic-lock-')),workspaceId=hashContent('diagnostic-workspace');
  try{
   const stores=[new DiagnosticActivityStore(root,workspaceId),new DiagnosticActivityStore(root,workspaceId)];
   await Promise.all(Array.from({length:8},async(_unused,index)=>stores[index%2]!.append(observation(workspaceId,randomUUID(),100+index))));
   const rows=await stores[0]!.observations();assert.strictEqual(rows.length,8);assert.strictEqual(rows[0]!.observedAt,100);assert.strictEqual(rows.at(-1)!.observedAt,107);
   const limitedRoot=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-diagnostic-retention-')),limited=new DiagnosticActivityStore(limitedRoot,workspaceId,{maxEntries:2,maxBytes:4096});
   for(let index=0;index<3;index++)await limited.append(observation(workspaceId,randomUUID(),200+index));
   const retained=await limited.observations();assert.strictEqual(retained.length,2);assert.deepStrictEqual(retained.map(item=>item.observedAt),[201,202]);
   await fs.rm(limitedRoot,{recursive:true,force:true});
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });

 it('fails closed for corrupt JSONL and reclaims an abandoned local writer lock',async()=>{
  const corruptRoot=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-diagnostic-corrupt-')),workspaceId=hashContent('diagnostic-workspace');
  try{const store=new DiagnosticActivityStore(corruptRoot,workspaceId);await fs.writeFile(path.join(corruptRoot,'diagnostic-observations-v1.jsonl'),'not-json\n');await assert.rejects(()=>store.observations(),SyntaxError);}finally{await fs.rm(corruptRoot,{recursive:true,force:true});}
  const lockRoot=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-diagnostic-stale-lock-')),lock=path.join(lockRoot,'diagnostic-observations-v1.jsonl.lock');
  try{await fs.writeFile(lock,JSON.stringify({token:'stale',pid:2147483647,host:os.hostname()}));const stale=new Date(Date.now()-60000);await fs.utimes(lock,stale,stale);const store=new DiagnosticActivityStore(lockRoot,workspaceId),record=observation(workspaceId);await store.append(record);assert.deepStrictEqual(await store.observations(),[record]);assert.strictEqual((await fs.readdir(lockRoot)).includes('diagnostic-observations-v1.jsonl.lock'),false);}finally{await fs.rm(lockRoot,{recursive:true,force:true});}
 });
});
