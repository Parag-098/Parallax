import { strict as assert } from 'assert';
import { refreshSemanticRenameSelection, semanticRenameRecoverySelections } from '../src/core/semanticRenameRecovery';
import { createWorkspaceSelectiveRecoveryPlan } from '../src/core/workspaceSelectiveRecovery';

describe('semantic rename recovery selections',()=>{
 const current={'src/core.ts':'export function newer() { return 1; }\n',
  'src/use.ts':"import { newer as run } from './core';\n\n// context\n\nrun();\n",
  'src/other.ts':"import { newer as execute } from './core';\nexecute();\n"};
 const historical={'src/core.ts':'export function older() { return 1; }\n',
  'src/use.ts':"import { older as run } from './core';\n\n// context\n\nrun();\n",
  'src/other.ts':"import { older as execute } from './core';\nexecute();\n"};
 it('groups exact exported-name and explicit alias changes and preserves unrelated live edits',async()=>{
  const [selection]=semanticRenameRecoverySelections(current,historical,'src/core.ts');
  assert.ok(selection);assert.equal(selection.files.length,3);
  const plan=await createWorkspaceSelectiveRecoveryPlan(selection.files.map(f=>({...f,
   current:f.path==='src/use.ts'?f.base.replace('run();','run(42);'):f.base})));
  assert.ok(plan.files.every(f=>f.status==='ready'));
  assert.equal(plan.files.find(f=>f.path==='src/use.ts')?.after,"import { older as run } from './core';\n\n// context\n\nrun(42);\n");
 });
 it('uses the same flattened inherited configuration for recovery',()=>{
  const config={'tsconfig.json':'{"extends":"./tsconfig.base.json","include":["src/**/*.ts"]}',
   'tsconfig.base.json':'{"compilerOptions":{"baseUrl":".","paths":{"@core":["src/core"]}}}'};
  const a={...current,...config,'src/use.ts':current['src/use.ts'].replace("'./core'","'@core'")};
  const b={...historical,...config,'src/use.ts':historical['src/use.ts'].replace("'./core'","'@core'")};
  const choices=semanticRenameRecoverySelections(a,b,'src/core.ts');
  assert.equal(choices.length,1);assert.equal(choices[0]?.files.length,3);
  assert.ok(choices[0]?.files.find(file=>file.path==='src/use.ts')?.desired.includes('older as run'));
 });
 it('refuses unaliased, namespace, re-export, dynamic and conflicting uses',()=>{
  for(const extra of ["import { newer } from './core'; newer();","import * as core from './core';",
   "export * from './core';","const core=require('./core');","const newer=2;"]){
   const a={...current,'src/extra.ts':extra},b={...historical,'src/extra.ts':extra.replace(/newer/g,'older')};
   if(extra.startsWith('const newer')){
    assert.deepEqual(semanticRenameRecoverySelections({...current,'src/core.ts':current['src/core.ts']+'\nconst newer=2;'},historical,'src/core.ts'),[]);
   }else assert.deepEqual(semanticRenameRecoverySelections(a,b,'src/core.ts'),[],extra);
  }
 });
 it('renames a named default declaration without changing verified default consumers',()=>{
  const a={'core.ts':'export default function newer() { return 1; }','use.ts':"import run from './core'; run();"};
  const h={'core.ts':'export default function older() { return 1; }','use.ts':a['use.ts']};
  const choices=semanticRenameRecoverySelections(a,h,'core.ts');assert.equal(choices.length,1);
  assert.deepEqual(choices[0]?.files,[{path:'core.ts',base:a['core.ts'],desired:h['core.ts']}]);
  assert.deepEqual(semanticRenameRecoverySelections({...a,'use.ts':"import run from './core'; const run=1;"},h,'core.ts'),[]);
 });
 it('does not offer changed bodies or incomplete binding evidence',()=>{
  assert.deepEqual(semanticRenameRecoverySelections({...current,'src/consumer.mts':"import { newer } from './core.js';"},historical,'src/core.ts'),[]);
  assert.deepEqual(semanticRenameRecoverySelections(current,{...historical,'src/core.ts':'export function older() { return 2; }'},'src/core.ts'),[]);
  assert.deepEqual(semanticRenameRecoverySelections({...current,'tsconfig.json':'{"extends":"./other"}'},historical,'src/core.ts'),[]);
 });
 it('rechecks all affected live files and refuses newly conflicting bindings',()=>{
  const [selection]=semanticRenameRecoverySelections(current,historical,'src/core.ts');assert.ok(selection);
  const live={...current,'src/use.ts':current['src/use.ts'].replace('run();','run(42);')};
  const refreshed=refreshSemanticRenameSelection(current,historical,'src/core.ts',selection.id,live);
  assert.match(refreshed.files.find(f=>f.path==='src/use.ts')!.desired,/run\(42\)/);
  assert.throws(()=>refreshSemanticRenameSelection(current,historical,'src/core.ts',selection.id,
   {...live,'src/use.ts':live['src/use.ts']+'\nconst run=3;'}),/ambiguous/);
  assert.throws(()=>refreshSemanticRenameSelection(current,historical,'src/core.ts',selection.id,{}),/changed/);
 });
});
