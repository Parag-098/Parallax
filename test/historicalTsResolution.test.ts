import { strict as assert } from 'assert';
import { historicalTsResolver } from '../src/core/historicalTsResolution';
import { analyzeImpactSources } from '../src/core/changeImpact';
import { historicalProjectTsResolver } from '../src/core/historicalTsProject';

describe('historical TypeScript project aliases', () => {
 it('resolves JSONC paths and baseUrl inside the nearest recorded project', () => {
  const resolver=historicalTsResolver({
   'tsconfig.json':'{ // recorded config\n "compilerOptions":{"baseUrl":".","paths":{"@app/*":["src/*"]}} }',
   'src/core.ts':'export const run=1;',
   'src/use.ts':"import {run} from '@app/core';",
   'packages/other/tsconfig.json':'{"compilerOptions":{"paths":{"@app/*":["./lib/*"]}}}',
   'packages/other/lib/core.ts':'export const run=2;',
   'packages/other/use.js':"import {run} from '@app/core';",
  });
  assert.deepEqual(resolver.resolve('src/use.ts','@app/core'),{path:'src/core.ts',incomplete:false});
  assert.deepEqual(resolver.resolve('src/use.ts','src/core'),{path:'src/core.ts',incomplete:false});
  assert.deepEqual(resolver.resolve('packages/other/use.js','@app/core'),{path:'packages/other/lib/core.ts',incomplete:false});
  assert.deepEqual(resolver.resolve('src/use.ts','@app/missing'),{incomplete:true});
  assert.deepEqual(resolver.resolve('src/use.ts','external-package'),{incomplete:false});
 });

 it('fails closed on inherited, escaping, unsupported or malformed configurations', () => {
  for(const config of [
   '{"extends":"../base.json","compilerOptions":{"paths":{"@x":["src/x"]}}}',
   '{"compilerOptions":{"baseUrl":"../../outside"}}',
   '{"compilerOptions":{"paths":{"@x":["../../outside"]}}}',
   '{"compilerOptions":{"moduleResolution":"nodenext"}}',
   '{"compilerOptions":{"rootDirs":["src","generated"]}}',
   '{"include":["src/**"]}',
   '{"exclude":["src/use.ts"]}',
   '{"files":["src/x.ts"]}',
   '{broken',
  ]){
   const resolver=historicalTsResolver({'tsconfig.json':config,'src/x.ts':'export const x=1;','src/use.ts':''});
   assert.equal(resolver.incomplete,true,config);
   assert.deepEqual(resolver.resolve('src/use.ts','@x'),{incomplete:true});
   assert.deepEqual(resolver.resolve('src/use.ts','./x'),{incomplete:true});
  }
 });

 it('withholds resolution when only named project configurations are recorded',()=>{
  const resolver=historicalTsResolver({'tsconfig.app.json':'{"include":["src/core.ts"]}',
   'src/core.ts':'export const value=1;','src/use.ts':"import {value} from './core';"});
  assert.equal(resolver.incomplete,true);assert.deepEqual(resolver.resolve('src/use.ts','./core'),{incomplete:true});
 });

 it('resolves bounded relative inheritance with declaration-relative baseUrl and paths',()=>{
  const files={
   'tsconfig.json':'{"extends":"./configs/tsconfig.app.json"}',
   'configs/tsconfig.app.json':'{"extends":"./tsconfig.base.json"}',
   'configs/tsconfig.base.json':'{"compilerOptions":{"baseUrl":"../src","paths":{"@app/*":["*"]}}}',
   'src/core.ts':'export const value=1;','src/use.ts':"import {value} from '@app/core';",
   'configs/lib/core.ts':'export const other=1;'};
  const resolver=historicalTsResolver(files);
  assert.equal(resolver.incomplete,false);
  assert.deepEqual(resolver.resolve('src/use.ts','@app/core'),{path:'src/core.ts',incomplete:false});
  const changed=historicalTsResolver({...files,'configs/tsconfig.base.json':'{"compilerOptions":{"paths":{"@app/*":["./lib/*"]}}}'});
  assert.deepEqual(changed.resolve('src/use.ts','@app/core'),{path:'configs/lib/core.ts',incomplete:false});
  const overridden=historicalTsResolver({...files,'tsconfig.json':'{"extends":"./configs/tsconfig.app.json","compilerOptions":{"baseUrl":"./src"}}'});
  assert.deepEqual(overridden.resolve('src/use.ts','@app/core'),{path:'src/core.ts',incomplete:false});
 });

 it('fails closed for missing, cyclic, external, oversized and unsupported inherited configurations',()=>{
  const base={'src/core.ts':'export const value=1;','src/use.ts':"import './core';"};
  const cases:Record<string,string>[]=[
   {'tsconfig.json':'{"extends":"./tsconfig.missing.json"}'},
   {'tsconfig.json':'{"extends":"./tsconfig.base.json"}','tsconfig.base.json':'{"extends":"./tsconfig.json"}'},
   {'tsconfig.json':'{"extends":"@company/tsconfig"}'},
   {'tsconfig.json':'{"extends":"../tsconfig.base.json"}'},
   {'tsconfig.json':'{"extends":["./tsconfig.base.json"]}','tsconfig.base.json':'{}'},
   {'tsconfig.json':'{"extends":"./tsconfig.base.json"}','tsconfig.base.json':' '.repeat(128*1024)+'{}'},
   {'tsconfig.json':'{"extends":"./tsconfig.base.json"}','tsconfig.base.json':'{"include":["src/**"]}'},
   {'tsconfig.json':'{"extends":"./tsconfig.base.json"}','tsconfig.base.json':'{"compilerOptions":{"rootDirs":["src"]}}'},
   {'tsconfig.json':'{"extends":"./tsconfig.base.json"}','tsconfig.base.json':'{"compilerOptions":{"outDir":"dist"}}'},
  ];
  const deep:Record<string,string>={'tsconfig.json':'{"extends":"./tsconfig.1.json"}'};
  for(let i=1;i<=8;i++)deep[`tsconfig.${i}.json`]=i===8?'{}':JSON.stringify({extends:`./tsconfig.${i+1}.json`});
  cases.push(deep);
  const many:Record<string,string>={'tsconfig.json':'{"extends":"./tsconfig.0.json"}'};
  for(let i=0;i<65;i++)many[`tsconfig.${i}.json`]='{}';
  cases.push(many);
  for(const configs of cases){
   const resolver=historicalTsResolver({...base,...configs});
   assert.equal(resolver.incomplete,true,JSON.stringify(Object.keys(configs)));
   assert.deepEqual(resolver.resolve('src/use.ts','./core'),{incomplete:true});
  }
 });

 it('links changed exports and transitive dependents through recorded aliases', async () => {
  const result=await analyzeImpactSources({target:'src/core.ts',before:'export function run(){return 1;}',files:{
   'tsconfig.json':'{"compilerOptions":{"baseUrl":".","paths":{"@app/*":["src/*"]}}}',
   'src/core.ts':'export function run(){return 2;}',
   'src/use.ts':"import {run as execute} from '@app/core';\nexecute();",
   'src/other.ts':"import './use';",
  }});
  assert.deepEqual(result.dependents.map(d=>d.path),['src/use.ts','src/other.ts']);
  assert.deepEqual(result.references?.entries,[{symbol:'run',path:'src/use.ts',line:2,column:1}]);
  assert.equal(result.incomplete,false);
 });

 it('resolves inherited aliases for graph edges and impact references in one complete project',async()=>{
  const result=await analyzeImpactSources({target:'src/core.ts',before:'export function run(){return 1;}',files:{
   'tsconfig.json':'{"extends":"./tsconfig.base.json","include":["src/**/*.ts"]}',
   'tsconfig.base.json':'{"compilerOptions":{"baseUrl":".","paths":{"@app/*":["src/*"]}}}',
   'src/core.ts':'export function run(){return 2;}',
   'src/use.ts':"import {run} from '@app/core';\nrun();",'src/other.ts':"import './use';",
  }});
  assert.deepEqual(result.dependents.map(item=>item.path),['src/use.ts','src/other.ts']);
  assert.deepEqual(result.references?.entries,[{symbol:'run',path:'src/use.ts',line:2,column:1}]);
  assert.equal(result.incomplete,false);
 });

 it('does not flatten a project whose explicit roots include JSON instead of a source',()=>{
  const files={'tsconfig.json':'{"extends":"./tsconfig.base.json","files":["src/core.ts","tsconfig.base.json"]}',
   'tsconfig.base.json':'{"compilerOptions":{"baseUrl":".","paths":{"@app/*":["src/*"]}}}',
   'src/core.ts':'export const run=1;','src/excluded.ts':"import {run} from '@app/core';"};
  const resolver=historicalProjectTsResolver(files);
  assert.equal(resolver.incomplete,true);assert.deepEqual(resolver.resolve('src/excluded.ts','@app/core'),{incomplete:true});
 });

 it('marks unresolved explicit aliases incomplete', async () => {
  const result=await analyzeImpactSources({target:'src/core.ts',files:{
   'tsconfig.json':'{"compilerOptions":{"paths":{"@app/*":["./src/*"]}}}',
   'src/core.ts':'export const run=1;',
   'src/use.ts':"import '@app/missing';",
  }});
  assert.equal(result.incomplete,true);
  assert.equal(result.unresolvedImports,1);
 });
});
