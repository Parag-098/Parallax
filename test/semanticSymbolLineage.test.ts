import { strict as assert } from 'assert';
import { hashContent } from '../src/core/content';
import { historicalSemanticLineages, SemanticHistoryEndpoint } from '../src/core/semanticBindingHistory';
import { analyzeHistoricalSemanticLineages } from '../src/core/changeImpact';
import { HistoryStore } from '../src/core/store';
import { HistoryEvent } from '../src/core/model';
import { semanticRenameRecoverySelections } from '../src/core/semanticRenameRecovery';

const endpoint=(sequence:number,target:string,source:string,name:string):SemanticHistoryEndpoint=>({
 sequence,target,files:{[target]:source,'src/use.ts':`import { ${name} as run } from './${target.slice(4,-3)}';\nrun();`}
});

describe('recorded semantic lineage service',()=>{
 it('loads verified visible endpoints and follows an observed file move in the worker',async()=>{
  const workspaceId='a'.repeat(64),sessionId='semantic-session';
  const source='export function value() { return 1; }',oldUse="import { value as run } from './old';",
   newUse="import { value as run } from './new';",hidden='export const privateValue = 42;';
  const contents=new Map([source,oldUse,newUse,hidden].map(text=>[hashContent(text),text]));
  const baseline={'src/old.ts':hashContent(source),'src/use.ts':hashContent(oldUse),'private/secret.txt':hashContent(hidden)};
  const event=(sequence:number,kind:HistoryEvent['kind'],extra:Partial<HistoryEvent>={}):HistoryEvent=>({
   schemaVersion:1,id:`event-${sequence}`,workspaceId,sessionId,sequence,timestamp:sequence,kind,...extra});
  const events=[event(1,'session-start'),event(2,'workspace-baseline'),
   event(3,'rename',{oldPath:'src/old.ts',path:'src/new.ts'}),event(4,'modify',{path:'src/use.ts',contentHash:hashContent(newUse)})];
  const reads:string[]=[];
  const store={workspaceId,async eventsBetween(_id:string,_after:number,through:number){return events.filter(e=>e.sequence<=through);},
   async *snapshotCandidates(){yield {sequence:2,files:baseline,inventoryComplete:true};},
   async getContentBounded(hash:string,max:number){reads.push(hash);const text=contents.get(hash);if(text===undefined)throw new Error('Missing');
    const byteLength=Buffer.byteLength(text);return byteLength>max?{tooLarge:true,byteLength}:{text,byteLength};}
  } as unknown as HistoryStore;
  const result=await analyzeHistoricalSemanticLineages(store,sessionId,[{sequence:2,target:'src/old.ts'},
   {sequence:4,target:'src/new.ts'}],['private/**']);
  assert.equal(result.status,'bounded');assert.equal(result.lineages[0]?.versions[1]?.path,'src/new.ts');
  assert.ok(!reads.includes(hashContent(hidden)));
  assert.equal((await analyzeHistoricalSemanticLineages(store,sessionId,[{sequence:2,target:'private/secret.txt'},
   {sequence:4,target:'src/new.ts'}],['private/**'])).status,'unavailable');
 });
 it('withholds semantic evidence when a hidden source could shadow a visible module',async()=>{
  const workspaceId='a'.repeat(64),sessionId='shadow-session',hidden='export const value = 1;';
  const visible='export const value = 2;',consumer="import { value } from './foo';";
  const contents=new Map([hidden,visible,consumer].map(text=>[hashContent(text),text]));
  const reads:string[]=[];
  const events=[{sequence:1,kind:'session-start',sessionId,workspaceId},
   {sequence:2,kind:'workspace-baseline',sessionId,workspaceId},
   {sequence:3,kind:'modify',sessionId,workspaceId,path:'src/foo.tsx',contentHash:hashContent(visible)}];
  const store={workspaceId,async eventsBetween(_id:string,_after:number,through:number){return events.filter(e=>e.sequence<=through);},
   async *snapshotCandidates(){yield {sequence:2,inventoryComplete:true,files:{'src/foo.ts':hashContent(hidden),
    'src/foo.tsx':hashContent(visible),'src/use.ts':hashContent(consumer)}};},
   async getContentBounded(hash:string){reads.push(hash);const text=contents.get(hash)!;return{text,byteLength:Buffer.byteLength(text)};}
  } as unknown as HistoryStore;
  const result=await analyzeHistoricalSemanticLineages(store,sessionId,[{sequence:2,target:'src/foo.tsx'},
   {sequence:3,target:'src/foo.tsx'}],['src/foo.ts']);
  assert.equal(result.status,'unavailable');assert.deepEqual(result.lineages,[]);assert.ok(!reads.includes(hashContent(hidden)));
 });
});

describe('bounded semantic symbol lineage',()=>{
 it('reports a changed-body rename candidate only with independent stable consumer anchors',()=>{
  const a={sequence:1,target:'core.ts',files:{'core.ts':'export function oldName(x:number){return x+1;}',
   'first.ts':"import { oldName as run } from './core'; run(1);",
   'second.ts':"import { oldName as check } from './core'; check(2);"}};
  const b={sequence:2,target:'core.ts',files:{'core.ts':'export function newName(x:number){return x*2;}',
   'first.ts':"import { newName as run } from './core'; run(1);",
   'second.ts':"import { newName as check } from './core'; check(2);"}};
  const c={...b,sequence:3,files:{...b.files,'core.ts':'export function newName(x:number){return x*3;}'}};
  const result=historicalSemanticLineages([a,b,c]);
  assert.equal(result.status,'bounded');
  assert.deepEqual(result.lineages[0]?.basis,['same-consumers','same-binding']);
  assert.equal(result.lineages[0]?.witnesses.length,2);
  assert.deepEqual(semanticRenameRecoverySelections(b.files,a.files,'core.ts'),[]);
  const single=(files:Record<string,string>)=>Object.fromEntries(Object.entries(files).filter(([name])=>name!=='second.ts'));
  assert.deepEqual(historicalSemanticLineages([{...a,files:single(a.files)},{...b,files:single(b.files)}]).lineages,[]);
 });
 it('withholds changed-body candidates for copied consumers, retained exports and competing mappings',()=>{
  const oldUse="import { oldName as run } from './core'; run();";
  const newUse="import { newName as run } from './core'; run();";
  const a={sequence:1,target:'core.ts',files:{'core.ts':'export function oldName(){return 1;}',
   'a.ts':oldUse,'b.ts':oldUse}};
  const b={sequence:2,target:'core.ts',files:{'core.ts':'export function newName(){return 2;}',
   'a.ts':newUse,'b.ts':newUse}};
  assert.deepEqual(historicalSemanticLineages([a,b]).lineages,[]);
  const distinctA={...a,files:{...a.files,'b.ts':oldUse.replace('run','check').replace('run()','check()'),
   'c.ts':oldUse.replace('run','third').replace('run()','third()')}};
  const distinctB={...b,files:{...b.files,'b.ts':newUse.replace('run','check').replace('run()','check()'),
   'c.ts':"import { other as third } from './core'; third();",
   'core.ts':'export function newName(){return 2;} export function other(){return 3;}'}};
  const competing=historicalSemanticLineages([distinctA,distinctB]);
  assert.equal(competing.status,'incomplete');assert.deepEqual(competing.lineages,[]);
  const retained={...distinctB,files:{...distinctB.files,'c.ts':distinctB.files['a.ts']!,
   'core.ts':distinctB.files['core.ts']+' export function oldName(){return 4;}'}};
  assert.deepEqual(historicalSemanticLineages([distinctA,retained]).lineages,[]);
  const defaults=(sequence:number,name:string,value:number):SemanticHistoryEndpoint=>({sequence,target:'core.ts',
   files:{'core.ts':`export default function ${name}(){return ${value};}`,
    'a.ts':"import run from './core'; run();",'b.ts':"import check from './core'; check();"}});
  assert.deepEqual(historicalSemanticLineages([defaults(1,'oldName',1),defaults(2,'newName',2)]).lineages,[]);
 });
 it('traces a checker-resolved binding across a move and rename',()=>{
  const a=endpoint(2,'src/old.ts','export function value() { return 1; }','value');
  const b=endpoint(5,'src/new.ts','export function value() { return 1; }','value');
  const c=endpoint(9,'src/new.ts','export function result() { return 1; }','result');
  const result=historicalSemanticLineages([a,b,c]);
  assert.equal(result.status,'bounded');assert.equal(result.lineages.length,1);
  const lineage=result.lineages[0]!;
  assert.deepEqual(lineage.versions.map(v=>[v.sequence,v.path,v.name]),
   [[2,'src/old.ts','value'],[5,'src/new.ts','value'],[9,'src/new.ts','result']]);
  assert.deepEqual(lineage.witnesses[0]?.contentHashes,[a,b,c].map(e=>hashContent(e.files['src/use.ts']!)));
 });
 it('reports a weaker body witness for a renamed function with an evolved signature',()=>{
  const a=endpoint(1,'src/a.ts','export function value(x: number) { return 42; }','value');
  const b=endpoint(2,'src/b.ts','export function result(x: number, y?: string) { return 42; }','result');
  const c=endpoint(3,'src/b.ts','export function result(x: number, y?: string) { return 43; }','result');
  const result=historicalSemanticLineages([a,b,c]);
  assert.equal(result.status,'bounded');
  assert.deepEqual(result.lineages[0]?.basis,['same-body','same-binding']);
  assert.deepEqual(result.lineages[0]?.versions.map(v=>v.name),['value','result','result']);
 });
 it('withholds body evidence when exported functions share that body',()=>{
  const a=endpoint(1,'src/a.ts','export function value(x: number) { return 42; }','value');
  const b=endpoint(2,'src/b.ts','export function result(x: string) { return 42; } export function other() { return 42; }','result');
  const result=historicalSemanticLineages([a,b]);
  assert.equal(result.status,'incomplete');
  assert.deepEqual(result.lineages,[]);
 });
 it('follows a unique changed local alias across endpoints',()=>{
  const a=endpoint(1,'src/a.ts','export const value = 1;','value');
  const b=endpoint(2,'src/a.ts','export const value = 2;','value');
  const c={...b,sequence:3,files:{...b.files,'src/use.ts':"import { value as different } from './a';"}};
  assert.equal(historicalSemanticLineages([a,b]).lineages.length,1);
  const result=historicalSemanticLineages([a,b,c]);
  assert.deepEqual(result.lineages[0]?.witnesses[0]?.localNames,['run','run','different']);
 });
 it('follows an identical unique moved consumer and withholds copied consumers',()=>{
  const source='export function value() { return 1; }',consumer="import { value as run } from '../core';\nrun();";
  const a={sequence:1,target:'src/core.ts',files:{'src/core.ts':source,'src/a/use.ts':consumer}};
  const b={sequence:2,target:'src/core.ts',files:{'src/core.ts':source,'src/b/use.ts':consumer}};
  const result=historicalSemanticLineages([a,b]);
  assert.equal(result.status,'bounded');
  assert.deepEqual(result.lineages[0]?.witnesses[0]?.consumerPaths,['src/a/use.ts','src/b/use.ts']);
  const copied={...b,files:{...b.files,'src/c/use.ts':consumer}};
  assert.deepEqual(historicalSemanticLineages([a,copied]).lineages,[]);
 });
 it('reports a moved edited consumer only with a unique declaration outline',()=>{
  const source='export function value() { return 1; }';
  const old="import { value as run } from '../core'; export function first(){return run();} export function second(){return 2;}";
  const edited="import { value as run } from '../core'; export function first(){return run()+1;} export function second(){return 3;}";
  const a={sequence:1,target:'src/core.ts',files:{'src/core.ts':source,'src/a/use.ts':old}};
  const b={sequence:2,target:'src/core.ts',files:{'src/core.ts':source,'src/b/use.ts':edited}};
  const result=historicalSemanticLineages([a,b]);
  assert.deepEqual(result.lineages[0]?.witnesses[0]?.consumerBasis,['same-declarations']);
  const copied={...b,files:{...b.files,'src/c/use.ts':edited}};
  assert.deepEqual(historicalSemanticLineages([a,copied]).lineages,[]);
  const changedOutline={...b,files:{...b.files,'src/b/use.ts':edited.replace('second','different')}};
  assert.deepEqual(historicalSemanticLineages([a,changedOutline]).lineages,[]);
 });
 it('withholds stable anchors when a moved consumer competes with a reused path',()=>{
  const consumer="import { foo as run } from './core'; run();";
  const a={sequence:1,target:'core.ts',files:{'core.ts':'export function foo(){return 1;}','use.ts':consumer}};
  const b={sequence:2,target:'core.ts',files:{'core.ts':'export function foo(){return 1;} export function bar(){return 1;}',
   'use.ts':"import { bar as run } from './core'; run();",'other.ts':consumer}};
  const result=historicalSemanticLineages([a,b]);
  assert.equal(result.status,'incomplete');assert.deepEqual(result.lineages,[]);
 });
 it('withholds ambiguous changed aliases in the same consumer',()=>{
  const source='export function value() { return 1; }';
  const a={sequence:1,target:'core.ts',files:{'core.ts':source,'use.ts':"import { value as a, value as b } from './core';"}};
  const b={sequence:2,target:'core.ts',files:{'core.ts':source,'use.ts':"import { value as c, value as d } from './core';"}};
  const result=historicalSemanticLineages([a,b]);assert.equal(result.status,'incomplete');assert.deepEqual(result.lineages,[]);
 });
 it('withholds stable aliases when other aliases imply conflicting declarations',()=>{
  const a={sequence:1,target:'core.ts',files:{'core.ts':'export function foo(){return 1}',
   'use.ts':"import { foo as a, foo as b, foo as d } from './core';"}};
  const b={sequence:2,target:'core.ts',files:{'core.ts':'export function bar(){return 1} export function baz(){return 1}',
   'use.ts':"import { bar as a, baz as c } from './core';"}};
  const result=historicalSemanticLineages([a,b]);assert.equal(result.status,'incomplete');assert.deepEqual(result.lineages,[]);
 });
 it('withholds moves or renames with changed declaration bodies',()=>{
  const a=endpoint(1,'src/a.ts','export const value = 1;','value');
  const b=endpoint(2,'src/b.ts','export const value = 2;','value');
  const c=endpoint(2,'src/a.ts','export const other = 2;','other');
  assert.deepEqual(historicalSemanticLineages([a,b]).lineages,[]);
  assert.equal(historicalSemanticLineages([a,c]).status,'incomplete');
  assert.deepEqual(historicalSemanticLineages([a,c]).lineages,[]);
 });
 it('rejects one-to-many and many-to-one mappings',()=>{
  const a={sequence:1,target:'core.ts',files:{'core.ts':'export function foo() { return 1; }',
   'use.ts':"import { foo as a, foo as b } from './core';"}};
  const b={sequence:2,target:'core.ts',files:{'core.ts':'export function bar() { return 1; } export function baz() { return 1; }',
   'use.ts':"import { bar as a, baz as b } from './core';"}};
  for(const pair of [[a,b],[{...b,sequence:1},{...a,sequence:2}]] as const){
   const result=historicalSemanticLineages(pair);assert.equal(result.status,'incomplete');assert.deepEqual(result.lineages,[]);
  }
 });
 it('fails closed for invalid ordering, cancellation and unsupported project membership',()=>{
  const a=endpoint(1,'src/a.ts','export const value = 1;','value'),b={...a,sequence:2};
  assert.equal(historicalSemanticLineages([b,a]).status,'unavailable');
  assert.equal(historicalSemanticLineages([a,b],()=>true).status,'unavailable');
  assert.deepEqual(historicalSemanticLineages([a,{...b,files:{...b.files,'tsconfig.json':'{"exclude":["src/use.ts"]}'}}]).lineages,[]);
 });
});
