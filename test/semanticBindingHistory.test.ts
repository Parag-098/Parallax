import { strict as assert } from 'assert';
import { analyzeImpactSources } from '../src/core/changeImpact';
import { historicalSemanticBindings } from '../src/core/semanticBindingHistory';
import { hashContent } from '../src/core/content';

describe('historical semantic binding evidence',()=>{
 it('withholds evidence when project membership is ambiguous',()=>{
  const before={'core.ts':'export function oldName() { return 1; }','use.ts':"import { oldName as run } from './core';"};
  const after={'core.ts':'export function newName() { return 1; }','use.ts':"import { newName as run } from './core';"};
  const cases:Record<string,string>[]=[
   {'tsconfig.json':'{}','probe.js':"import { oldName } from './core';"},
   {'nested/tsconfig.json':'{}'},
   {'tsconfig.json':'{"compilerOptions":{"outDir":"./dist"}}'},
   {'.hidden/probe.ts':"import { oldName } from '../core';"},
  ];
  for(const extra of cases)assert.equal(historicalSemanticBindings({...before,...extra},{...after,...extra},'core.ts').status,'unavailable');
 });
 it('withholds consumers excluded by project selectors',()=>{
  const before={'tsconfig.json':'{"exclude":["use.ts"]}','core.ts':'export function oldName() { return 1; }',
   'use.ts':"import { oldName as run } from './core';"};
  const after={...before,'core.ts':'export function newName() { return 1; }','use.ts':"import { newName as run } from './core';"};
  const result=historicalSemanticBindings(before,after,'core.ts');
  assert.equal(result.status,'bounded');assert.deepEqual(result.entries,[]);
 });
 it('checks direct source imports in independently configured projects',()=>{
  const before={'lib/tsconfig.json':'{"include":["src/**/*.ts"]}',
   'app/tsconfig.json':'{"compilerOptions":{"moduleResolution":"node"},"include":["src/**/*.ts"]}',
   'lib/src/core.ts':'export function oldName() { return 1; }',
   'app/src/use.ts':"import { oldName as run } from '../../lib/src/core'; run();"};
  const after={...before,'lib/src/core.ts':'export function newName() { return 1; }',
   'app/src/use.ts':"import { newName as run } from '../../lib/src/core'; run();"};
  const result=historicalSemanticBindings(before,after,'lib/src/core.ts');
  assert.equal(result.status,'bounded');assert.equal(result.entries[0]?.consumer,'app/src/use.ts');
  assert.equal(result.entries[0]?.relation,'rename-candidate');
  const rootBefore={'tsconfig.json':'{"references":[{"path":"lib"}],"include":["app/src/**/*.ts"]}',
   'lib/tsconfig.json':'{"compilerOptions":{"composite":true},"include":["src/**/*.ts"]}','lib/src/core.ts':before['lib/src/core.ts'],
   'app/src/use.ts':before['app/src/use.ts']};
  const rootAfter={...rootBefore,'lib/src/core.ts':after['lib/src/core.ts'],'app/src/use.ts':after['app/src/use.ts']};
  assert.equal(historicalSemanticBindings(rootBefore,rootAfter,'lib/src/core.ts').entries[0]?.relation,'rename-candidate');
  const excluded={'app/tsconfig.json':'{"files":["src/other.ts"]}','app/src/other.ts':''};
  const excludedResult=historicalSemanticBindings({...before,...excluded},{...after,...excluded},'lib/src/core.ts');
  assert.equal(excludedResult.status,'bounded');assert.deepEqual(excludedResult.entries,[]);
 });
 it('withholds cross-project evidence for unsupported references and dependent targets',()=>{
  const files={'lib/tsconfig.json':'{}','app/tsconfig.json':'{}',
   'lib/core.ts':'export function value() { return 1; }',
   'lib/dependency.ts':'export const n = 1;',
   'app/use.ts':"import { value } from '../lib/core';"};
  const cases:Record<string,string>[]=[
   {'app/tsconfig.json':'{"references":[{"path":"../lib"}]}'},
   {'app/tsconfig.json':'{"compilerOptions":{"rootDir":"."}}'},
   {'lib/core.ts':"import { n } from './dependency'; export function value() { return n; }"},
   {'lib/core.ts':"export type Value = import('./dependency').N; export function value() { return 1; }"}
  ];
  for(const extra of cases){
   const input={...files,...extra};
   assert.deepEqual(historicalSemanticBindings(input,input,'lib/core.ts').entries,[]);
  }
 });
 it('checks direct recorded composite project references without reading build outputs',()=>{
  const before={'lib/tsconfig.json':'{"compilerOptions":{"composite":true},"include":["src/**/*.ts"]}',
   'app/tsconfig.json':'{"references":[{"path":"../lib"}],"include":["src/**/*.ts"]}',
   'lib/src/core.ts':'export function oldName() { return 1; }',
   'app/src/use.ts':"import { oldName as run } from '../../lib/src/core'; run();"};
  const after={...before,'lib/src/core.ts':'export function newName() { return 1; }',
   'app/src/use.ts':"import { newName as run } from '../../lib/src/core'; run();"};
  const result=historicalSemanticBindings(before,after,'lib/src/core.ts');
  assert.equal(result.status,'bounded');assert.equal(result.entries[0]?.consumer,'app/src/use.ts');
  assert.equal(result.entries[0]?.relation,'rename-candidate');
  for(const config of ['{"references":[{"path":"../../outside"}]}',
   '{"references":[{"path":"../missing"}]}','{"references":[{"path":"../lib"},{"path":"../lib"}]}']){
   const invalid={...before,'app/tsconfig.json':config};
   assert.deepEqual(historicalSemanticBindings(invalid,invalid,'lib/src/core.ts').entries,[]);
  }
  const cyclic={...before,'lib/tsconfig.json':'{"compilerOptions":{"composite":true},"references":[{"path":"../app"}]}',
   'app/tsconfig.json':'{"compilerOptions":{"composite":true},"references":[{"path":"../lib"}]}'};
  assert.deepEqual(historicalSemanticBindings(cyclic,cyclic,'lib/src/core.ts').entries,[]);
  const excluded={...before,'lib/tsconfig.json':'{"compilerOptions":{"composite":true},"files":["src/other.ts"]}',
   'lib/src/other.ts':'export const other=1;'};
  assert.deepEqual(historicalSemanticBindings(excluded,excluded,'lib/src/core.ts').entries,[]);
  for(const options of ['{"composite":true,"declaration":false}','{"composite":true,"noEmit":true}',
   '{"composite":true,"rootDir":"./src"}','{"composite":true,"outDir":"./dist"}']){
   const invalid={...before,'lib/tsconfig.json':'{"compilerOptions":'+options+'}'};
   assert.deepEqual(historicalSemanticBindings(invalid,invalid,'lib/src/core.ts').entries,[]);
  }
 });
 it('follows explicit re-exports inside an independently configured consumer project',()=>{
  const before={'lib/tsconfig.json':'{}','app/tsconfig.json':
   '{"compilerOptions":{"baseUrl":".","paths":{"@lib":["../lib/core"]}}}',
   'lib/core.ts':'export interface Old { value: number }',
   'app/inner.ts':"export type { Old as Inner } from '@lib';",
   'app/barrel.ts':"export type { Inner as Public } from './inner';",
   'app/use.ts':"import type { Public as Local } from './barrel';"};
  const after={...before,'lib/core.ts':'export interface New { value: number }',
   'app/inner.ts':"export type { New as Inner } from '@lib';"};
  const result=historicalSemanticBindings(before,after,'lib/core.ts');
  assert.equal(result.status,'bounded');assert.equal(result.entries[0]?.consumer,'app/use.ts');
  assert.equal(result.entries[0]?.relation,'rename-candidate');
  const badImport={...before,'app/use.ts':"import { Public as Local } from './barrel';"};
  const invalid=historicalSemanticBindings(badImport,{...after,'app/use.ts':badImport['app/use.ts']},'lib/core.ts');
  assert.equal(invalid.status,'incomplete');assert.deepEqual(invalid.entries,[]);
  for(const barrel of ["export * from './inner';","export { Public } from './barrel';",
   "export type { Inner as Public } from './inner'; export type { Inner as Public } from './inner';"]){
   const unsupported=historicalSemanticBindings({...before,'app/barrel.ts':barrel},{...after,'app/barrel.ts':barrel},'lib/core.ts');
   assert.deepEqual(unsupported.entries,[]);
  }
 });
 it('follows unique wildcard exports across a project boundary and preserves type-only edges',()=>{
  const before={'lib/tsconfig.json':'{}','app/tsconfig.json':'{}',
   'lib/core.ts':'export class Old { value = 1; }',
   'app/inner.ts':"export * from '../lib/core';",
   'app/barrel.ts':"export type * from './inner';",
   'app/use.ts':"import type { Old as Local } from './barrel';"};
  const after={...before,'lib/core.ts':'export class New { value = 1; }',
   'app/use.ts':"import type { New as Local } from './barrel';"};
  const result=historicalSemanticBindings(before,after,'lib/core.ts');
  assert.equal(result.status,'bounded');assert.equal(result.entries[0]?.consumer,'app/use.ts');
  assert.equal(result.entries[0]?.relation,'rename-candidate');
  const invalid=historicalSemanticBindings({...before,'app/use.ts':"import { Old as Local } from './barrel'; new Local();"},
   {...after,'app/use.ts':"import { New as Local } from './barrel'; new Local();"},'lib/core.ts');
  assert.equal(invalid.status,'incomplete');assert.deepEqual(invalid.entries,[]);
 });
 it('withholds wildcard conflicts, unresolved sources, cycles and overlong chains',()=>{
  const before={'core.ts':'export function oldName() { return 1; }',
   'other.ts':'export function oldName() { return 2; }',
   'a.ts':"export * from './core';",'b.ts':"export * from './a';",
   'use.ts':"import { oldName as run } from './b';"};
  const after={...before,'core.ts':'export function newName() { return 1; }',
   'other.ts':'export function newName() { return 2; }','use.ts':"import { newName as run } from './b';"};
  assert.equal(historicalSemanticBindings(before,after,'core.ts').entries[0]?.relation,'rename-candidate');
  const bad:Record<string,string>[]=[
   {'b.ts':"export * from './a'; export * from './other';"},
   {'b.ts':"export * from './a'; export const oldName = 3; export const newName = 4;"},
   {'b.ts':"export * from './a'; export * from './missing';"},
   {'a.ts':"export * from './b';",'b.ts':"export * from './a';"},
   {'b.ts':"export * as namespace from './a';"}
  ];
  for(const changes of bad){
   const result=historicalSemanticBindings({...before,...changes},{...after,...changes},'core.ts');
   assert.deepEqual(result.entries,[],JSON.stringify(changes));
  }
  const long={'c.ts':"export * from './b';",'d.ts':"export * from './c';",'e.ts':"export * from './d';",
   'use.ts':"import { oldName as run } from './e';"};
  const longAfter={...long,'use.ts':"import { newName as run } from './e';"};
  assert.deepEqual(historicalSemanticBindings({...before,...long},{...after,...longAfter},'core.ts').entries,[]);
 });
 it('marks conflicting cross-project barrel declarations incomplete',()=>{
  const before={'lib/tsconfig.json':'{}','app/tsconfig.json':'{}',
   'lib/core.ts':'export function foo() { return 1; }',
   'app/barrel.ts':"export { foo as publicName } from '../lib/core'; export const publicName = 2;",
   'app/use.ts':"import { publicName } from './barrel'; publicName();"};
  const after={...before,'lib/core.ts':'export function bar() { return 1; }',
   'app/barrel.ts':"export { bar as publicName } from '../lib/core'; export const publicName = 2;"};
  const result=historicalSemanticBindings(before,after,'lib/core.ts');
  assert.equal(result.status,'incomplete');assert.deepEqual(result.entries,[]);
 });
 it('marks implicit cross-project directory index resolution incomplete',()=>{
  const before={'lib/tsconfig.json':'{}','app/tsconfig.json':'{}',
   'lib/index.ts':'export function foo() { return 1; }',
   'app/barrel.ts':"export { foo as publicName } from '../lib';",
   'app/use.ts':"import { publicName } from './barrel'; publicName();"};
  const after={...before,'lib/index.ts':'export function bar() { return 1; }',
   'app/barrel.ts':"export { bar as publicName } from '../lib';"};
  const result=historicalSemanticBindings(before,after,'lib/index.ts');
  assert.equal(result.status,'incomplete');assert.deepEqual(result.entries,[]);
  const explicit=historicalSemanticBindings({...before,'app/barrel.ts':before['app/barrel.ts'].replace("'../lib'","'../lib/index'")},
   {...after,'app/barrel.ts':after['app/barrel.ts'].replace("'../lib'","'../lib/index'")},'lib/index.ts');
  assert.equal(explicit.status,'bounded');assert.equal(explicit.entries[0]?.relation,'rename-candidate');
  const mixed=historicalSemanticBindings({...before,'app/direct.ts':"import { foo as run } from '../lib/index';"},
   {...after,'app/direct.ts':"import { bar as run } from '../lib/index';"},'lib/index.ts');
  assert.equal(mixed.status,'incomplete');assert.equal(mixed.entries[0]?.consumer,'app/direct.ts');
 });
 it('checks cross-project explicit path aliases and inherited wildcard mappings',()=>{
  const before={'lib/tsconfig.json':'{}','app/tsconfig.json':'{"extends":"../tsconfig.base.json"}',
   'tsconfig.base.json':'{"compilerOptions":{"baseUrl":".","paths":{"@lib/*":["lib/*"]}}}',
   'lib/core.ts':'export function oldName() { return 1; }',
   'app/use.ts':"import { oldName as run } from '@lib/core'; run();"};
  const after={...before,'lib/core.ts':'export function newName() { return 1; }',
   'app/use.ts':"import { newName as run } from '@lib/core'; run();"};
  const result=historicalSemanticBindings(before,after,'lib/core.ts');
  assert.equal(result.status,'bounded');assert.equal(result.entries[0]?.consumer,'app/use.ts');
  assert.equal(result.entries[0]?.relation,'rename-candidate');
 });
 it('withholds cross-project evidence for inherited output layouts on either project',()=>{
  const before={'lib/tsconfig.json':'{}','app/tsconfig.json':'{"compilerOptions":{"baseUrl":".","paths":{"@lib":["../lib/core"]}}}',
   'lib/core.ts':'export function oldName() { return 1; }','app/use.ts':"import { oldName as run } from '@lib'; run();"};
  const after={...before,'lib/core.ts':'export function newName() { return 1; }',
   'app/use.ts':"import { newName as run } from '@lib'; run();"};
  for(const owner of ['lib','app'])for(const option of ['rootDir','outDir']){
   const config={ 'tsconfig.base.json':JSON.stringify({compilerOptions:{[option]:'.'}}),
    [`${owner}/tsconfig.json`]:JSON.stringify({extends:'../tsconfig.base.json',
     ...(owner==='app'?{compilerOptions:{baseUrl:'.',paths:{'@lib':['../lib/core']}}}:{})})};
   const result=historicalSemanticBindings({...before,...config},{...after,...config},'lib/core.ts');
   assert.deepStrictEqual(result.entries,[],`${owner} inherited ${option}`);
   assert.notEqual(result.status,'bounded',`${owner} inherited ${option}`);
  }
 });
 it('treats an unknown inherited config as relevant even when it declares local aliases',()=>{
  const before={'lib/tsconfig.json':'{}','app/tsconfig.json':'{"compilerOptions":{"baseUrl":".","paths":{"@lib":["../lib/core"]}}}',
   'lib/core.ts':'export function oldName() { return 1; }','app/use.ts':"import { oldName as run } from '@lib'; run();",
   'bad/tsconfig.json':'{"extends":"../tsconfig.missing.json","compilerOptions":{"paths":{"@other":["./other"]}}}',
   'bad/use.ts':"import { oldName } from '@unknown';"};
  const after={...before,'lib/core.ts':'export function newName() { return 1; }',
   'app/use.ts':"import { newName as run } from '@lib'; run();"};
  const result=historicalSemanticBindings(before,after,'lib/core.ts');
  assert.equal(result.status,'incomplete');assert.equal(result.entries[0]?.consumer,'app/use.ts');
 });
 it('honors alias fallback order and ignores invalid unrelated projects',()=>{
  const files={'lib/tsconfig.json':'{}','app/tsconfig.json':
   '{"compilerOptions":{"baseUrl":".","paths":{"@lib":["../other/core","../lib/core"]}}}',
   'bad/tsconfig.json':'{"references":[{"path":"../lib"}],"compilerOptions":{"paths":{"@lib":["../elsewhere"]}}}',
   'lib/core.ts':'export const value=1;','other/core.ts':'export const value=2;',
   'app/use.ts':"import { value } from '@lib';",'bad/use.ts':"import { value } from '@lib';"};
  const result=historicalSemanticBindings(files,files,'lib/core.ts');
  assert.equal(result.status,'bounded');assert.deepEqual(result.entries,[]);
  const selected={...files,'app/tsconfig.json':
   '{"compilerOptions":{"baseUrl":".","paths":{"@lib":["../lib/core","../other/core"]}}}'};
  const linked=historicalSemanticBindings(selected,selected,'lib/core.ts');
  assert.equal(linked.status,'bounded');assert.deepEqual(linked.entries.map(entry=>entry.consumer),['app/use.ts']);
 });
 it('marks an invalid target-directed alias project incomplete despite a valid rename witness',()=>{
  const before={'lib/tsconfig.json':'{}','app/tsconfig.json':
   '{"compilerOptions":{"baseUrl":".","paths":{"@lib":["../lib/core"]}}}',
   'bad/tsconfig.json':'{"references":[{"path":"../lib"}],"compilerOptions":{"baseUrl":".","paths":{"@lib":["../lib/core"]}}}',
   'lib/core.ts':'export function oldName() { return 1; }',
   'app/use.ts':"import { oldName as run } from '@lib';",
   'bad/use.ts':"import { oldName as other } from '@lib';"};
  const after={...before,'lib/core.ts':'export function newName() { return 1; }',
   'app/use.ts':"import { newName as run } from '@lib';",
   'bad/use.ts':"import { newName as other } from '@lib';"};
  const result=historicalSemanticBindings(before,after,'lib/core.ts');
  assert.equal(result.status,'incomplete');assert.equal(result.entries[0]?.consumer,'app/use.ts');
 });
 it('marks unknown inherited or malformed alias configurations incomplete for bare imports',()=>{
  const before={'lib/tsconfig.json':'{}','app/tsconfig.json':
   '{"compilerOptions":{"baseUrl":".","paths":{"@lib":["../lib/core"]}}}',
   'lib/core.ts':'export function oldName() { return 1; }',
   'app/use.ts':"import { oldName as run } from '@lib';",
   'bad/use.ts':"import { oldName as other } from '@unknown';"};
  const after={...before,'lib/core.ts':'export function newName() { return 1; }',
   'app/use.ts':"import { newName as run } from '@lib';"};
  for(const config of ['{"extends":"@missing/config"}','{"extends":"../missing/tsconfig.json"}',
   '{"compilerOptions":{"paths":null}}','{ invalid json',' '.repeat(128*1024+1)+'{}']){
   const result=historicalSemanticBindings({...before,'bad/tsconfig.json':config},
    {...after,'bad/tsconfig.json':config},'lib/core.ts');
   assert.equal(result.status,'incomplete',config.slice(0,80));
   assert.equal(result.entries[0]?.consumer,'app/use.ts');
  }
  const unrelated={'bad/tsconfig.json':'{"extends":"@missing/config"}','bad/use.ts':"import { other } from './other';"};
  assert.equal(historicalSemanticBindings({...before,...unrelated},{...after,...unrelated},'lib/core.ts').status,'bounded');
 });
 it('resolves direct cross-project declaration files using the checker',()=>{
  const before={'lib/tsconfig.json':'{}','app/tsconfig.json':'{}',
   'lib/core.d.ts':'export interface Old { value: number }',
   'app/use.ts':"import type { Old as Local } from '../lib/core';"};
  const after={...before,'lib/core.d.ts':'export interface New { value: number }',
   'app/use.ts':"import type { New as Local } from '../lib/core';"};
  const result=historicalSemanticBindings(before,after,'lib/core.d.ts');
  assert.equal(result.status,'bounded');assert.equal(result.entries[0]?.relation,'rename-candidate');
 });
 it('links a rename only through a resolved stable consumer binding and exact declaration text',async()=>{
  const beforeFiles={'src/core.ts':'export function oldName() { return 1; }',
   'src/use.ts':"import { oldName as run } from './core';\nrun();",
   'src/other.ts':"export function oldName() { return 1; }"};
  const files={'src/core.ts':'export function newName() { return 1; }',
   'src/use.ts':"import { newName as run } from './core';\nrun();",'src/other.ts':beforeFiles['src/other.ts']};
  const result=await analyzeImpactSources({target:'src/core.ts',before:beforeFiles['src/core.ts'],beforeFiles,files});
  assert.equal(result.semanticBindings?.status,'bounded');
  assert.deepEqual(result.semanticBindings?.entries,[{before:{name:'oldName',line:1,column:17,contentHash:hashContent(beforeFiles['src/core.ts'])},
   after:{name:'newName',line:1,column:17,contentHash:hashContent(files['src/core.ts'])},consumer:'src/use.ts',localName:'run',
   beforeImportLine:1,afterImportLine:1,beforeConsumerHash:hashContent(beforeFiles['src/use.ts']),afterConsumerHash:hashContent(files['src/use.ts']),relation:'rename-candidate'}]);
 });
 it('does not infer a rename across changed bodies, unrelated imports, or changed local bindings',()=>{
  const before={'core.ts':'export function oldName() { return 1; }','use.ts':"import { oldName as run } from './core';"};
  const after={'core.ts':'export function newName() { return 2; }','use.ts':"import { newName as run } from './core';"};
  const result=historicalSemanticBindings(before,after,'core.ts');assert.equal(result.status,'incomplete');assert.deepEqual(result.entries,[]);
  const moved=historicalSemanticBindings(before,{...after,'use.ts':"import { newName as other } from './core';"},'core.ts');
  assert.deepEqual(moved.entries,[]);
 });
 it('reports same-name bindings for modified declarations and rejects incomplete projects',()=>{
  const before={'core.ts':'export const value = 1;','use.ts':"import { value } from './core';"};
  const result=historicalSemanticBindings(before,{...before,'core.ts':'export const value = 2;'},'core.ts');
  assert.equal(result.entries[0]?.relation,'same-export-name');
  assert.equal(historicalSemanticBindings({...before,'tsconfig.json':'{"extends":"./other"}'},before,'core.ts').status,'unavailable');
  assert.equal(historicalSemanticBindings({...before,...Object.fromEntries(Array.from({length:75},(_,i)=>[`x${i}.ts`,'']))},before,'core.ts').status,'unavailable');
 });
 it('withholds ambiguous local names and resolves an explicit re-export',()=>{
  const core='export function value() {}';
  const files={'core.ts':core,'other.ts':'export function value() {}','barrel.ts':"export { value } from './core';",
   'use.ts':"import { value as local } from './core'; import { value as local } from './other';",
   'indirect.ts':"import { value } from './barrel';"};
  const result=historicalSemanticBindings(files,{...files,'core.ts':'export function value() { return 1; }'},'core.ts');
  assert.equal(result.status,'incomplete');assert.deepEqual(result.entries.map(entry=>entry.consumer),['indirect.ts']);
 });
 it('withholds imports that conflict with a local declaration at either endpoint',()=>{
  const before={'core.ts':'export function oldName() { return 1; }',
   'use.ts':"import { oldName as run } from './core'; const run=3;"};
  const after={'core.ts':'export function newName() { return 1; }',
   'use.ts':"import { newName as run } from './core'; const run=3;"};
  const result=historicalSemanticBindings(before,after,'core.ts');
  assert.equal(result.status,'incomplete');assert.deepEqual(result.entries,[]);
  const oneConflict=historicalSemanticBindings({...before,'use.ts':"import { oldName as run } from './core';"},after,'core.ts');
  assert.deepEqual(oneConflict.entries,[]);
 });
 it('follows explicit named re-exports across aliases and respects type-only edges',()=>{
  const before={'core.ts':'export interface Old { value: number }',
   'inner.ts':"export type { Old as Inner } from './core';",
   'outer.ts':"export { Inner as Public } from './inner';",
   'use.ts':"import type { Public as Local } from './outer';"};
  const after={...before,'core.ts':'export interface New { value: number }',
   'inner.ts':"export type { New as Inner } from './core';"};
  const result=historicalSemanticBindings(before,after,'core.ts');
  assert.equal(result.entries[0]?.relation,'rename-candidate');
  assert.equal(result.entries[0]?.consumer,'use.ts');
  const valueImport={"use.ts":"import { Public as Local } from './outer';"};
  const invalid=historicalSemanticBindings({...before,...valueImport},{...after,...valueImport},'core.ts');
  assert.equal(invalid.status,'incomplete');assert.deepEqual(invalid.entries,[]);
 });
 it('preserves target-level type-only exports through direct and indirect imports',()=>{
  for(const declaration of ['export type { Thing };','export { type Thing };']){
   const files={'core.ts':'class Thing {} '+declaration,
    'barrel.ts':"export { Thing as Public } from './core';"};
   for(const [moduleName,name] of [['./core','Thing'],['./barrel','Public']]){
    const valueImport={...files,'use.ts':"import { "+name+" as Run } from '"+moduleName+"'; new Run();"};
    const invalid=historicalSemanticBindings(valueImport,valueImport,'core.ts');
    assert.equal(invalid.status,'incomplete');assert.deepEqual(invalid.entries,[]);
    for(const prefix of ['import type { ','import { type ']){
     const typeImport={...files,'use.ts':prefix+name+" as Run } from '"+moduleName+"';"};
     const valid=historicalSemanticBindings(typeImport,typeImport,'core.ts');
     assert.equal(valid.entries[0]?.consumer,'use.ts');
    }
   }
  }
 });
 it('bounds re-export chains and withholds cycles and conflicting exports',()=>{
  const chain=(name:string):Record<string,string>=>({
   'core.ts':'export function '+name+'() { return 1; }',
   'a.ts':"export { "+name+" as a } from './core';",
   'b.ts':"export { a as b } from './a';",
   'c.ts':"export { b as c } from './b';",
   'd.ts':"export { c as d } from './c';",
   'e.ts':"export { d as e } from './d';",
   'use.ts':"import { d as run } from './d';"
  });
  const before=chain('oldName'),after=chain('newName');
  assert.equal(historicalSemanticBindings(before,after,'core.ts').entries[0]?.relation,'rename-candidate');
  const unsupported:Record<string,string>[]=[
   {'use.ts':"import { e as run } from './e';"},
   {'b.ts':"export * from './a'; export * from './a';"},
   {'b.ts':"export { c as b } from './c';"},
   {'b.ts':"export { a as b } from './a'; export { a as b } from './a';"}
  ];
  for(const extra of unsupported){
   const result=historicalSemanticBindings({...before,...extra},{...after,...extra},'core.ts');
   assert.deepEqual(result.entries,[]);
  }
 });
 it('does not treat directory index fallback as a resolved historical binding',()=>{
  const before={'pkg/index.ts':'export function oldName() { return 1; }',
   'use.ts':"import { oldName as run } from './pkg';"};
  const after={'pkg/index.ts':'export function newName() { return 1; }',
   'use.ts':"import { newName as run } from './pkg';"};
  const result=historicalSemanticBindings(before,after,'pkg/index.ts');
  assert.equal(result.status,'incomplete');assert.deepEqual(result.entries,[]);
  const explicit=historicalSemanticBindings({...before,'use.ts':"import { oldName as run } from './pkg/index';"},
   {...after,'use.ts':"import { newName as run } from './pkg/index';"},'pkg/index.ts');
  assert.equal(explicit.entries[0]?.relation,'rename-candidate');
 });
 it('withholds all evidence when either target endpoint has syntax errors',()=>{
  const before={'core.ts':'export function oldName() { return 1; }','use.ts':"import { oldName as run } from './core';"};
  const after={'core.ts':'export function newName() { return 1; }\nconst = ;','use.ts':"import { newName as run } from './core';"};
  const result=historicalSemanticBindings(before,after,'core.ts');
  assert.equal(result.status,'unavailable');assert.deepEqual(result.entries,[]);
 });
});
