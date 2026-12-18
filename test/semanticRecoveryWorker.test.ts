import { strict as assert } from 'assert';
import { analyzeHistoricalChangeImpact, semanticRecoverySources, runSemanticRecoveryWorker } from '../src/core/changeImpact';
import { hashContent } from '../src/core/content';
import { HistoryStore } from '../src/core/store';

describe('semantic recovery history and worker',()=>{
 it('never reads stale manifests or source after a hashless file observation',async()=>{
  const contents=['export const value=1;','{"workspaces":["packages/*"]}','other'];
  const hashes=contents.map(hashContent),workspaceId='workspace',sessionId='session';
  const events=[{sequence:1,kind:'session-start',workspaceId,sessionId},
   {sequence:2,kind:'workspace-baseline',workspaceId,sessionId},
   {sequence:3,kind:'modify',path:'package.json',workspaceId,sessionId},
   {sequence:4,kind:'save',path:'src/other.ts',workspaceId,sessionId}];
  const reads:string[]=[];
  const history={workspaceId,async eventsBetween(_id:string,_from:number,to:number){return events.slice(0,to);},
   async *snapshotCandidates(){yield {sequence:2,inventoryComplete:true,files:{
    'src/core.ts':hashes[0],'src/other.ts':hashContent('other'),'package.json':hashes[1]}};},
   async getContentBounded(hash:string){reads.push(hash);const text=contents[hashes.indexOf(hash)]!;
    return {text,byteLength:Buffer.byteLength(text)};}
  } as unknown as HistoryStore;
  await assert.rejects(semanticRecoverySources(history,sessionId,2,3,'src/core.ts',[],()=>false),/Complete visible history/);
  // The earlier endpoint may read the original manifest. The later one may not.
  assert.equal(reads.filter(hash=>hash===hashes[1]).length,1);
  reads.length=0;
  await assert.rejects(semanticRecoverySources(history,sessionId,3,4,'src/core.ts',[],()=>false),/Complete visible history/);
  assert.ok(!reads.includes(hashContent('other')));
  await assert.rejects(analyzeHistoricalChangeImpact(history,sessionId,2,4,'src/other.ts',[]),/target content is unavailable/);
 });
 it('collects package manifests atomically and never reads excluded manifests',async()=>{
  const contents=['export const value=1;','{"workspaces":["packages/*"]}','{"name":"hidden"}'];
  const hashes=contents.map(hashContent),workspaceId='workspace';
  const events=[{sequence:1,kind:'session-start',sessionId:'session',workspaceId},
   {sequence:2,kind:'workspace-baseline',sessionId:'session',workspaceId}];
  const reads:string[]=[];
  const history={workspaceId,async eventsBetween(){return events;},
   async *snapshotCandidates(){yield {sequence:2,inventoryComplete:true,files:{'src/core.ts':hashes[0],
    'package.json':hashes[1],'private/package.json':hashes[2]}};},
   async getContentBounded(hash:string){reads.push(hash);const text=contents[hashes.indexOf(hash)]!;
    return {text,byteLength:Buffer.byteLength(text)};}} as unknown as HistoryStore;
  const complete=await semanticRecoverySources(history,'session',2,2,'src/core.ts',[],()=>false);
  assert.equal(complete.current['package.json'],contents[1]);
  reads.length=0;
  await assert.rejects(semanticRecoverySources(history,'session',2,2,'src/core.ts',['private/**'],()=>false),/Complete visible history/);
  assert.ok(!reads.includes(hashes[2]!));
 });
 it('accepts a literal prefix-shaped directory only with trusted single-root context',async()=>{
  const name='@012345abcdef/core.ts',text='export const value = 1;',hash=hashContent(text),workspaceId='workspace';
  const events=[{sequence:1,kind:'session-start',sessionId:'session',workspaceId},
   {sequence:2,kind:'workspace-baseline',sessionId:'session',workspaceId}];
  const reads:string[]=[];
  const history={workspaceId,async eventsBetween(){return events;},
   async *snapshotCandidates(){yield {sequence:2,files:{[name]:hash},inventoryComplete:true};},
   async getContentBounded(value:string){reads.push(value);return {text,byteLength:Buffer.byteLength(text)};}
  } as unknown as HistoryStore;
  await assert.rejects(semanticRecoverySources(history,'session',2,2,name,[],()=>false),/Complete visible history/);
  assert.deepEqual(reads,[]);
  const result=await semanticRecoverySources(history,'session',2,2,name,[],()=>false,true);
  assert.equal(result.current[name],text);
 });
 it('loads visible verified endpoints and rechecks a selection in the worker',async()=>{
  const old={'src/core.ts':'export function older() { return 1; }\n',
   'src/use.ts':"import { older as run } from './core';\nrun();\n",
   'private/hidden.txt':'private notes'};
  const next={'src/core.ts':'export function newer() { return 1; }\n',
   'src/use.ts':"import { newer as run } from './core';\nrun();\n"};
  const contents=new Map([...Object.values(old),...Object.values(next)].map(text=>[hashContent(text),text]));
  const files=Object.fromEntries(Object.entries(old).map(([name,text])=>[name,hashContent(text)]));
  const events=[{sequence:1,kind:'session-start'},{sequence:2,kind:'workspace-baseline'},
   ...Object.entries(next).map(([path,text],i)=>({sequence:i+3,kind:'modify',path,contentHash:hashContent(text)}))];
  const reads:string[]=[];
  const history={async eventsBetween(_id:string,_from:number,to:number){return events.filter(e=>e.sequence<=to);},
   async *snapshotCandidates(){yield {sequence:2,files,inventoryComplete:true};},
   async getContentBounded(hash:string,max:number){reads.push(hash);const text=contents.get(hash)!;
    return Buffer.byteLength(text)>max?{tooLarge:true,byteLength:Buffer.byteLength(text)}:{text,byteLength:Buffer.byteLength(text)};}
  } as unknown as HistoryStore;
  // The fixture uses the same session/workspace identity checks as recorded events.
  Object.assign(history,{workspaceId:'workspace'});
  for(const event of events)Object.assign(event,{sessionId:'session',workspaceId:'workspace'});
  const sources=await semanticRecoverySources(history,'session',2,4,'src/core.ts',['private/**'],()=>false);
  assert.equal(sources.current['private/hidden.txt'],undefined);
  assert.ok(!reads.includes(hashContent(old['private/hidden.txt'])));
  const [choice]=await runSemanticRecoveryWorker({...sources,target:'src/core.ts'},()=>false);assert.ok(choice);
  const live=Object.fromEntries(choice.files.map(file=>[file.path,file.base]));
  const [refreshed]=await runSemanticRecoveryWorker({...sources,target:'src/core.ts',selectionId:choice.id,live},()=>false);
  assert.equal(refreshed?.files.length,2);
  await assert.rejects(runSemanticRecoveryWorker({...sources,target:'src/core.ts'},()=>true),/cancelled/);
  const snapshot=history.snapshotCandidates.bind(history);
  history.snapshotCandidates=async function* (...args:Parameters<HistoryStore['snapshotCandidates']>){
   for await(const item of snapshot(...args))yield {...item,files:{...item.files,'private/hidden.ts':hashContent('hidden source')}};
  };
  await assert.rejects(semanticRecoverySources(history,'session',2,4,'src/core.ts',['private/**'],()=>false),/Complete visible history/);
  assert.ok(!reads.includes(hashContent('hidden source')));
 });
});
