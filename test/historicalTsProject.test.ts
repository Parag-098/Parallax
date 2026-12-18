import { strict as assert } from 'assert';
import { historicalTsProject } from '../src/core/historicalTsProject';
import { historicalTsResolver } from '../src/core/historicalTsResolution';
import { historicalSemanticBindings, historicalSemanticLineages } from '../src/core/semanticBindingHistory';

const files={
 'src/core.ts':'export function value() { return 1; }',
 'src/use.ts':"import { value } from './core';",
 'src/ignored.ts':"import { value } from './core';",
 'test/other.ts':"import { value } from '../src/core';",
};

describe('historical TypeScript project membership',()=>{
 it('selects the nearest configured project and resolves its own aliases',()=>{
  const state={'tsconfig.json':'{"include":["root.ts"]}',
   'packages/a/tsconfig.json':'{"compilerOptions":{"baseUrl":".","paths":{"@core":["src/core"]}},"include":["src/**/*.ts"]}',
   'packages/b/tsconfig.json':'{"include":["src/**/*.ts"]}',
   'packages/a/src/core.ts':'export function value() { return 1; }',
   'packages/a/src/use.ts':"import { value } from '@core'; value();",
   'packages/b/src/use.ts':"import { value } from '../../a/src/core'; value();",
   'root.ts':"import { value } from './packages/a/src/core'; value();"};
  const project=historicalTsProject(state,'packages/a/src/core.ts');
  assert.deepEqual(project?.rootFiles.sort(),['packages/a/src/core.ts','packages/a/src/use.ts']);
  const result=historicalSemanticLineages([{sequence:1,target:'packages/a/src/core.ts',files:state},
   {sequence:2,target:'packages/a/src/core.ts',files:state}]);
  assert.equal(result.status,'bounded');
  assert.deepEqual(result.lineages[0]?.witnesses.map(w=>w.consumer),
   ['packages/a/src/use.ts','packages/b/src/use.ts','root.ts']);
  const root=historicalTsProject(state,'root.ts');
  assert.deepEqual(root?.rootFiles,['root.ts']);
 });
 it('withholds ambiguous cross-project imports and missing inherited configurations',()=>{
  const state={'tsconfig.json':'{}','pkg/tsconfig.json':'{}',
   'pkg/core.ts':'export const value=1;', 'outside.ts':"import { value } from './pkg/core';"};
  const result=historicalSemanticLineages([{sequence:1,target:'pkg/core.ts',files:state},
   {sequence:2,target:'pkg/core.ts',files:state}]);
  assert.deepEqual(result.lineages,[]);
  const inherited={...state,'pkg/tsconfig.json':'{"extends":"../missing/tsconfig.json"}'};
  assert.equal(historicalTsProject(inherited,'pkg/core.ts'),undefined);
 });
 it('ignores unrelated and parent configurations with no direct target consumer',()=>{
  const state={'tsconfig.json':'{}','pkg/tsconfig.json':'{"extends":"../tsconfig.json","include":["*.ts"]}',
   'bad/tsconfig.json':'{"references":[{"path":"../pkg"}]}',
   'pkg/core.ts':'export const value=1;','pkg/use.ts':"import { value } from './core';",
   'root.ts':'export const other=1;','bad/use.ts':"import { other } from '../root';"};
  const result=historicalSemanticLineages([{sequence:1,target:'pkg/core.ts',files:state},
   {sequence:2,target:'pkg/core.ts',files:state}]);
  assert.equal(result.status,'bounded');assert.deepEqual(result.lineages[0]?.witnesses.map(w=>w.consumer),['pkg/use.ts']);
 });
 it('uses recorded inherited selectors and rebases inherited path aliases',()=>{
  const state={'tsconfig.json':'{"compilerOptions":{"baseUrl":".","paths":{"@core":["pkg/src/core"]}},"include":["src/**/*.ts"]}',
   'pkg/tsconfig.json':'{"extends":"../tsconfig.json"}',
   'pkg/src/core.ts':'export const value=1;',
   'pkg/src/use.ts':"import { value } from '@core'; value();",
   'pkg/ignored.ts':"import { value } from '@core'; value();"};
  // An inherited include is relative to the parent configuration.
  assert.equal(historicalTsProject(state,'pkg/src/core.ts'),undefined);
  const selected={...state,'tsconfig.json':'{"compilerOptions":{"baseUrl":".","paths":{"@core":["pkg/src/core"]}},"include":["pkg/src/**/*.ts"]}'};
  assert.deepEqual(historicalTsProject(selected,'pkg/src/core.ts')?.rootFiles.sort(),['pkg/src/core.ts','pkg/src/use.ts']);
  const result=historicalSemanticLineages([{sequence:1,target:'pkg/src/core.ts',files:selected},
   {sequence:2,target:'pkg/src/core.ts',files:selected}]);
  assert.equal(result.status,'bounded');assert.deepEqual(result.lineages[0]?.witnesses.map(w=>w.consumer),['pkg/src/use.ts']);
 });
 it('rebases inherited paths without introducing a baseUrl',()=>{
  const state={'tsconfig.json':'{"compilerOptions":{"paths":{"@core":["./pkg/core"]}}}',
   'pkg/tsconfig.json':'{"extends":"../tsconfig.json","include":["*.ts"]}',
   'pkg/core.ts':'export const value=1;', 'pkg/use.ts':"import { value } from '@core'; value();"};
  const result=historicalSemanticLineages([{sequence:1,target:'pkg/core.ts',files:state},
   {sequence:2,target:'pkg/core.ts',files:state}]);
  assert.equal(result.status,'bounded');assert.deepEqual(result.lineages[0]?.witnesses.map(w=>w.consumer),['pkg/use.ts']);
 });
 it('loads named recorded base configurations without treating them as project roots',()=>{
  const state={'tsconfig.base.json':'{"compilerOptions":{"baseUrl":".","paths":{"@core":["pkg/core"]}}}',
   'pkg/tsconfig.json':'{"extends":"../tsconfig.base.json","include":["*.ts"]}',
   'pkg/core.ts':'export const value=1;', 'pkg/use.ts':"import { value } from '@core'; value();"};
  assert.deepEqual(historicalTsProject(state,'pkg/core.ts')?.rootFiles.sort(),['pkg/core.ts','pkg/use.ts']);
  const result=historicalSemanticLineages([{sequence:1,target:'pkg/core.ts',files:state},
   {sequence:2,target:'pkg/core.ts',files:state}]);
  assert.equal(result.status,'bounded');assert.deepEqual(result.lineages[0]?.witnesses.map(w=>w.consumer),['pkg/use.ts']);
  const missing={...state};delete (missing as Record<string,string>)['tsconfig.base.json'];
  assert.equal(historicalTsProject(missing,'pkg/core.ts'),undefined);
  const namedOnly={'tsconfig.app.json':'{"include":["core.ts"]}','core.ts':'export const value=1;',
   'use.ts':"import {value} from './core';"};
  assert.equal(historicalTsProject(namedOnly,'core.ts'),undefined);
 });
 it('rejects cyclic, external and unrecorded configuration inheritance',()=>{
  for(const parent of ['../missing/tsconfig.json','../../tsconfig.json','@company/config','./tsconfig.json']){
   assert.equal(historicalTsProject({...files,'pkg/tsconfig.json':JSON.stringify({extends:parent}),
    'pkg/core.ts':'export const value=1;'},'pkg/core.ts'),undefined,parent);
  }
  assert.equal(historicalTsProject({'tsconfig.json':'{"extends":"./pkg/tsconfig.json"}',
   'pkg/tsconfig.json':'{"extends":"../tsconfig.json"}','pkg/core.ts':'export const value=1;'},'pkg/core.ts'),undefined);
 });
 it('withholds inherited projects whose selected roots cross the project boundary',()=>{
  const state={'tsconfig.json':'{"include":["**/*.ts"]}',
   'pkg/tsconfig.json':'{"extends":"../tsconfig.json","compilerOptions":{"baseUrl":".","paths":{"@core":["core"]}}}',
   'ambient.d.ts':"declare module '@core' { export const value: number; }",
   'pkg/core.ts':'export const value=1;', 'pkg/use.ts':"import { value } from '@core'; value();"};
  assert.equal(historicalTsProject(state,'pkg/core.ts'),undefined);
  assert.deepEqual(historicalSemanticLineages([{sequence:1,target:'pkg/core.ts',files:state},
   {sequence:2,target:'pkg/core.ts',files:state}]).lineages,[]);
 });
 it('withholds triple-slash references that can introduce external ambient declarations',()=>{
  for(const directive of ['/// <reference path="../ambient.d.ts" />','/// <reference types="node" />',
   '/// <reference lib="es2022" />','/// <reference no-default-lib="true" />']){
   const state={'pkg/tsconfig.json':'{"compilerOptions":{"baseUrl":".","paths":{"@core":["core"]}},"include":["*.ts"]}',
    'ambient.d.ts':"declare module '@core' { export const value: number; }",
    'pkg/core.ts':'export const value=1;', 'pkg/use.ts':directive+"\nimport { value } from '@core'; value();"};
   assert.equal(historicalTsProject(state,'pkg/core.ts'),undefined,directive);
  }
 });
 it('rejects non-relative path targets without a baseUrl',()=>{
  const state={'tsconfig.json':'{"compilerOptions":{"paths":{"@core":["src/core"]}}}',
   'src/core.ts':'export const value=1;', 'src/use.ts':"import { value } from '@core';"};
  assert.equal(historicalTsProject(state,'src/core.ts'),undefined);
  assert.equal(historicalTsResolver(state).incomplete,true);
 });
 it('withholds wildcard aliases with a subsequent parent segment before normalization',()=>{
  const state={'tsconfig.json':'{"compilerOptions":{"baseUrl":".","paths":{"@/*":["src/*/../core"]}},"include":["src/**/*.ts"]}',
   'src/core.ts':'export const value=1;','src/nested/core.ts':'export const value=2;',
   'src/use.ts':"import { value } from '@/nested/name'; value();"};
  assert.equal(historicalTsProject(state,'src/core.ts'),undefined);
  assert.equal(historicalTsResolver(state).incomplete,true);
  assert.deepEqual(historicalSemanticLineages([{sequence:1,target:'src/core.ts',files:state},
   {sequence:2,target:'src/core.ts',files:state}]).lineages,[]);
  const inherited={...state,'pkg/tsconfig.json':'{"extends":"../tsconfig.json","include":["*.ts"]}',
   'pkg/core.ts':'export const value=1;'};
  assert.equal(historicalTsProject(inherited,'pkg/core.ts'),undefined);
 });
 it('does not resolve a later alias fallback when an earlier candidate is in another project',()=>{
  const state={'a/tsconfig.json':'{"compilerOptions":{"baseUrl":".","paths":{"@core":["../b/core","src/core"]}},"include":["src/**/*.ts"]}',
   'b/tsconfig.json':'{}','a/src/core.ts':'export const value=1;',
   'b/core.ts':'export const value=2;','a/src/use.ts':"import { value } from '@core'; value();"};
  const result=historicalSemanticLineages([{sequence:1,target:'a/src/core.ts',files:state},
   {sequence:2,target:'a/src/core.ts',files:state}]);
  assert.deepEqual(result.lineages,[]);assert.equal(result.status,'incomplete');
 });
 it('uses TypeScript glob rules over recorded paths and excludes unselected consumers',()=>{
  const config='{ // recorded configuration\n "include": ["src/**/*.ts"], "exclude": ["src/ignored.ts"] }';
  const project=historicalTsProject({...files,'tsconfig.json':config});
  assert.deepEqual(project?.rootFiles.sort(),['src/core.ts','src/use.ts']);
  const state={...files,'tsconfig.json':config};
  const result=historicalSemanticLineages([{sequence:1,target:'src/core.ts',files:state},
   {sequence:2,target:'src/core.ts',files:state}]);
  assert.equal(result.status,'bounded');
  assert.deepEqual(result.lineages[0]?.witnesses.map(w=>w.consumer),['src/use.ts']);
 });
 it('includes imported dependencies of explicit root files even when excluded from discovery',()=>{
  const state={...files,'tsconfig.json':'{"files":["src/use.ts"],"exclude":["src/core.ts"]}'};
  assert.deepEqual(historicalTsProject(state)?.rootFiles,['src/use.ts']);
  const result=historicalSemanticLineages([{sequence:1,target:'src/core.ts',files:state},
   {sequence:2,target:'src/core.ts',files:state}]);
  assert.deepEqual(result.lineages[0]?.witnesses.map(w=>w.consumer),['src/use.ts']);
 });
 it('withholds evidence for differently cased configuration names',()=>{
  const state={...files,'TSCONFIG.JSON':'{"exclude":["src/use.ts"]}'};
  assert.equal(historicalSemanticLineages([{sequence:1,target:'src/core.ts',files:state},
   {sequence:2,target:'src/core.ts',files:state}]).status,'unavailable');
 });
 it('rejects selectors and configurations that could escape the recorded project',()=>{
  for(const config of ['{"include":["../outside/**/*"]}','{"files":["/outside.ts"]}',
   '{"include":["C:/outside/**"]}','{"files":["src/*.ts"]}','{"extends":"./base.json"}',
   '{"references":[{"path":"../other"}]}','{"include":[42]}'])
   assert.equal(historicalTsProject({...files,'tsconfig.json':config}),undefined,config);
 });
});

describe('named default export lineage',()=>{
 it('traces a default function through a move and rename',()=>{
  const a={sequence:1,target:'src/old.ts',files:{'src/old.ts':'export default function before() { return 1; }',
   'src/use.ts':"import run from './old'; run();"}};
  const b={sequence:2,target:'src/new.ts',files:{'src/new.ts':'export default function after() { return 1; }',
   'src/use.ts':"import run from './new'; run();"}};
  const result=historicalSemanticLineages([a,b]);
  assert.equal(result.status,'bounded');
  assert.deepEqual(result.lineages[0]?.versions.map(v=>v.name),['before','after']);
  assert.deepEqual(result.lineages[0]?.basis,['same-declaration']);
  assert.equal(result.lineages[0]?.witnesses[0]?.localName,'run');
  const pair=historicalSemanticBindings({'src/old.ts':a.files['src/old.ts']!,'src/use.ts':a.files['src/use.ts']!},
   {'src/old.ts':b.files['src/new.ts']!,'src/use.ts':a.files['src/use.ts']!},'src/old.ts');
  assert.equal(pair.entries[0]?.relation,'rename-candidate');
 });
 it('supports named default classes and type-only imports',()=>{
  const files={'model.ts':'export default class Model {}','use.ts':"import type ModelType from './model'; let value: ModelType;"};
  const result=historicalSemanticLineages([{sequence:1,target:'model.ts',files},{sequence:2,target:'model.ts',files}]);
  assert.equal(result.lineages[0]?.kind,'class');assert.equal(result.lineages[0]?.witnesses[0]?.typeOnly,true);
 });
 it('withholds anonymous defaults and conflicting import names',()=>{
  const anonymous={'model.ts':'export default function () { return 1; }','use.ts':"import run from './model';"};
  assert.deepEqual(historicalSemanticLineages([{sequence:1,target:'model.ts',files:anonymous},
   {sequence:2,target:'model.ts',files:anonymous}]).lineages,[]);
  const conflict={'model.ts':'export default function model() {}','use.ts':"import run from './model'; const run=1;"};
  const result=historicalSemanticLineages([{sequence:1,target:'model.ts',files:conflict},{sequence:2,target:'model.ts',files:conflict}]);
  assert.equal(result.status,'incomplete');assert.deepEqual(result.lineages,[]);
 });
});

describe('explicit historical re-exports',()=>{
 it('resolves a named barrel alias to its declaration across a rename',()=>{
  const a={'core.ts':'export function before() { return 1; }','barrel.ts':"export { before as api } from './core';",
   'use.ts':"import { api as run } from './barrel';"};
  const b={...a,'core.ts':'export function after() { return 1; }','barrel.ts':"export { after as api } from './core';"};
  const result=historicalSemanticBindings(a,b,'core.ts');
  assert.equal(result.status,'bounded');assert.equal(result.entries[0]?.relation,'rename-candidate');
  assert.equal(result.entries[0]?.consumer,'use.ts');
 });
 it('requires type-only imports for type-only re-exports',()=>{
  const files={'core.ts':'export class Model {}','barrel.ts':"export type { Model } from './core';",
   'use.ts':"import type { Model } from './barrel';"};
  assert.equal(historicalSemanticBindings(files,files,'core.ts').entries.length,1);
  const value={...files,'use.ts':"import { Model } from './barrel';"};
  assert.deepEqual(historicalSemanticBindings(value,value,'core.ts').entries,[]);
 });
 it('resolves explicit multi-hop barrel exports',()=>{
  const files={'core.ts':'export const value=1;','middle.ts':"export { value } from './core';",
   'barrel.ts':"export { value } from './middle';",'use.ts':"import { value } from './barrel';"};
  assert.equal(historicalSemanticBindings(files,files,'core.ts').entries[0]?.consumer,'use.ts');
 });
 it('resolves a unique wildcard and withholds conflicting barrel exports',()=>{
  const unique={'core.ts':'export const value=1;','barrel.ts':"export * from './core';",
   'use.ts':"import { value } from './barrel';"};
  assert.equal(historicalSemanticBindings(unique,unique,'core.ts').entries[0]?.consumer,'use.ts');
  for(const barrel of ["export * from './core'; export * from './other';",
   "export { value } from './core'; export { value } from './other';"]){
   const files={'core.ts':'export const value=1;','other.ts':'export const value=2;',
    'middle.ts':"export { value } from './core';",'barrel.ts':barrel,'use.ts':"import { value } from './barrel';"};
   assert.deepEqual(historicalSemanticBindings(files,files,'core.ts').entries,[],barrel);
  }
 });
});
