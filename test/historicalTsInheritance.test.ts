import { strict as assert } from 'assert';
import * as ts from 'typescript';
import { historicalTsResolver } from '../src/core/historicalTsResolution';
import { historicalProjectTsResolver, historicalTsProject } from '../src/core/historicalTsProject';
import { historicalSemanticBindings } from '../src/core/semanticBindingHistory';
import { semanticRenameRecoverySelections } from '../src/core/semanticRenameRecovery';
import { resolveHistoricalTsExtends } from '../src/core/historicalTsInheritance';

describe('recorded workspace TypeScript inheritance',()=>{
 const files:Record<string,string>={
  'package.json':'{"workspaces":["packages/*"]}',
  'packages/config/package.json':'{"name":"@example/config","tsconfig":"./configs/tsconfig.base.json"}',
  'packages/config/configs/tsconfig.base.json':'{"extends":"./tsconfig.shared.json","compilerOptions":{"baseUrl":"../../.."}}',
  'packages/config/configs/tsconfig.shared.json':'{"compilerOptions":{"paths":{"@app/*":["src/*"]}}}',
  'tsconfig.json':'{"extends":"@example/config","files":["src/core.ts","src/use.ts"]}',
  'src/core.ts':'export function oldName() { return 1; }',
  'src/use.ts':"import { oldName as run } from '@app/core'; run();"
 };

 it('matches TypeScript’s workspace symlink config resolution and traces bindings',()=>{
  // Model a workspace symlink in this test only. Production never probes node_modules.
  const root='/w',physical=Object.fromEntries(Object.entries(files).map(([name,text])=>[root+'/'+name,text]));
  const map=(name:string)=>name.replace('/w/node_modules/@example/config','/w/packages/config');
  const host:ts.ParseConfigHost={useCaseSensitiveFileNames:true,fileExists:name=>Object.hasOwn(physical,map(name)),
   readFile:name=>physical[map(name)],directoryExists:name=>name.includes('node_modules')||Object.keys(physical).some(file=>file.startsWith(map(name)+'/')),
   readDirectory:()=>[],realpath:map};
  const reference=ts.parseJsonConfigFileContent(JSON.parse(files['tsconfig.json']!),host,root,undefined,root+'/tsconfig.json');
  assert.deepEqual(reference.errors,[]);assert.equal(reference.options.baseUrl,root);
  assert.deepEqual(reference.options.paths,{'@app/*':['src/*']});
  const project=historicalTsProject(files,'src/core.ts');
  assert.ok(project);assert.deepEqual(project.rootFiles.sort(),['src/core.ts','src/use.ts']);
  const resolver=historicalProjectTsResolver(files);assert.equal(resolver.incomplete,false);
  assert.equal(historicalTsResolver({...files,'tsconfig.json':'{"extends":"@example/config"}'}).incomplete,false);
  assert.deepEqual(resolver.resolve('src/use.ts','@app/core'),{path:'src/core.ts',incomplete:false});
  const after={...files,'src/core.ts':'export function newName() { return 1; }',
   'src/use.ts':"import { newName as run } from '@app/core'; run();"};
  const result=historicalSemanticBindings(files,after,'src/core.ts');
  assert.equal(result.status,'bounded');assert.equal(result.entries[0]?.relation,'rename-candidate');
 });

 it('supports explicit config subpaths and the default package entry',()=>{
  const defaultEntry={...files,'packages/config/package.json':'{"name":"@example/config"}',
   'packages/config/tsconfig.json':'{"compilerOptions":{"baseUrl":"../..","paths":{"@app/*":["src/*"]}}}'};
  assert.equal(resolveHistoricalTsExtends(defaultEntry,'tsconfig.json','@example/config'),'packages/config/tsconfig.json');
  assert.equal(resolveHistoricalTsExtends(files,'tsconfig.json','@example/config/configs/tsconfig.shared.json'),
   'packages/config/configs/tsconfig.shared.json');
  assert.equal(resolveHistoricalTsExtends(files,'tsconfig.json','@example/config/'),undefined);
 });

 it('rejects ambiguous, missing, escaping, cyclic and unsupported package metadata',()=>{
  const variants:Record<string,string>[]=[
   {'package.json':'{}'},
   {'package.json':'{"workspaces":["packages/**"]}'},
   {'packages/config/package.json':'{"name":"@example/config","exports":"./configs/tsconfig.base.json"}'},
   {'packages/config/package.json':'{"name":"@example/config","tsconfig":"../../tsconfig.json"}'},
   {'packages/config/package.json':'{"name":"@example/config","typesVersions":{}}'},
   {'packages/duplicate/package.json':'{"name":"@example/config"}','packages/duplicate/file.ts':'export {};'},
   {'packages/missing/file.ts':'export {};'},
   {'packages/config/configs/tsconfig.shared.json':'{"extends":"@example/config"}'},
   {'packages/config/package.json':' '.repeat(128*1024)+'{}'}
  ];
  for(const change of variants){
   const changed={...files,...change};
   assert.equal(historicalTsResolver(changed).incomplete,true,JSON.stringify(Object.keys(change)));
   assert.equal(historicalTsProject(changed,'src/core.ts'),undefined,JSON.stringify(Object.keys(change)));
  }
  const missing={...files};delete missing['packages/config/package.json'];
  assert.equal(historicalTsResolver(missing).incomplete,true);
  assert.equal(resolveHistoricalTsExtends(files,'tsconfig.json','external-package'),undefined);
  assert.equal(resolveHistoricalTsExtends(files,'tsconfig.json','./node_modules/config/tsconfig.json'),undefined);
 });

 it('withholds rename recovery when a workspace package consumer uses an unmodeled entry point',()=>{
  const before={'package.json':'{"workspaces":["packages/*"]}',
   'packages/lib/package.json':'{"name":"@example/lib","types":"./src/index.ts"}',
   'tsconfig.json':'{"compilerOptions":{"moduleResolution":"node"}}',
   'packages/lib/src/index.ts':'export function oldName() { return 1; }',
   'src/direct.ts':"import { oldName as run } from '../packages/lib/src/index'; run();",
   'src/consumer.ts':"import { oldName } from '@example/lib'; oldName();"};
  const after={...before,'packages/lib/src/index.ts':'export function newName() { return 1; }',
   'src/direct.ts':"import { newName as run } from '../packages/lib/src/index'; run();"};
  const resolver=historicalTsResolver(before);
  assert.deepEqual(resolver.resolve('src/consumer.ts','@example/lib'),{incomplete:true});
  assert.deepEqual(resolver.resolve('src/consumer.ts','@example/lib/subpath'),{incomplete:true});
  assert.equal(historicalSemanticBindings(before,after,'packages/lib/src/index.ts').status,'incomplete');
  assert.deepEqual(semanticRenameRecoverySelections(after,before,'packages/lib/src/index.ts'),[]);
 });

 it('fails closed on malformed workspace inventory and preserves explicit paths precedence',()=>{
  const base={'package.json':'{"workspaces":["packages/*"]}',
   'packages/lib/package.json':'{"name":"@example/lib"}',
   'packages/lib/src/core.ts':'export const value=1;','src/use.ts':"import { value } from '@example/lib';",
   'tsconfig.json':'{"compilerOptions":{"paths":{"@example/lib":["./packages/lib/src/core"]}}}'};
  assert.deepEqual(historicalTsResolver(base).resolve('src/use.ts','@example/lib'),{path:'packages/lib/src/core.ts',incomplete:false});
  const fallback={...base,'tsconfig.json':'{"compilerOptions":{"baseUrl":".","paths":{"@example/lib":["missing"]}}}',
   '@example/lib.ts':'export const value=2;'};
  assert.deepEqual(historicalTsResolver(fallback).resolve('src/use.ts','@example/lib'),{incomplete:true});
  const changes:Record<string,string>[]=[
   {'package.json':'{invalid'},
   {'package.json':'{"workspaces":["packages/**"]}'},
   {'packages/duplicate/package.json':'{"name":"@example/lib"}'},
   {'packages/missing/src.ts':'export {};'}];
  for(const change of changes){
   const resolver=historicalTsResolver({...base,...change,'tsconfig.json':'{}'});
   assert.deepEqual(resolver.resolve('src/use.ts','@example/lib'),{incomplete:true});
   assert.deepEqual(resolver.resolve('src/use.ts','other-package'),{incomplete:true});
  }
 });
});
