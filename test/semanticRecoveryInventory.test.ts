import { strict as assert } from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { verifySemanticRecoveryInventory } from '../src/core/semanticRecoveryInventory';

describe('semantic recovery source inventory',()=>{
 let root:string;
 const recorded={'core.ts':'export const value = 1;','use.ts':"import { value } from './core';"};
 beforeEach(async()=>{
  root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-semantic-'));
  for(const [name,text] of Object.entries(recorded))await fs.writeFile(path.join(root,name),text);
 });
 afterEach(async()=>{await fs.rm(root,{recursive:true,force:true});});
 it('permits selected edits while requiring every other source to match',async()=>{
  await fs.writeFile(path.join(root,'core.ts'),'export const value = 2;');
  const live=await verifySemanticRecoveryInventory(root,recorded,[],new Set(['core.ts']));
  assert.equal(live['core.ts'],'export const value = 2;');
  await assert.rejects(verifySemanticRecoveryInventory(root,recorded,[],new Set()));
  await verifySemanticRecoveryInventory(root,live,[],new Set());
  await fs.writeFile(path.join(root,'use.ts'),'// changed');
  await assert.rejects(verifySemanticRecoveryInventory(root,live,[],new Set()));
 });
 it('rejects added, removed, excluded and cancelled inventory',async()=>{
  await fs.writeFile(path.join(root,'new.ts'),"import { value } from './core';");
  await assert.rejects(verifySemanticRecoveryInventory(root,recorded,[],new Set()));
  await verifySemanticRecoveryInventory(root,recorded,['new.ts'],new Set());
  await fs.unlink(path.join(root,'new.ts'));await fs.unlink(path.join(root,'use.ts'));
  await assert.rejects(verifySemanticRecoveryInventory(root,recorded,[],new Set()));
  await assert.rejects(verifySemanticRecoveryInventory(root,recorded,[],new Set(),()=>true));
 });
 it('rejects unmodeled module-format consumers',async()=>{
  await fs.writeFile(path.join(root,'consumer.mts'),"import { value } from './core.js';");
  await assert.rejects(verifySemanticRecoveryInventory(root,recorded,[],new Set()));
 });
 it('rejects newly introduced package metadata even when none was recorded',async()=>{
  await fs.writeFile(path.join(root,'package.json'),'{"workspaces":["packages/*"]}');
  await assert.rejects(verifySemanticRecoveryInventory(root,recorded,[],new Set()));
  await verifySemanticRecoveryInventory(root,recorded,['package.json'],new Set());
 });
 it('rechecks recorded package manifests and ignores installed packages',async()=>{
  const packages={...recorded,'package.json':'{"workspaces":["packages/*"]}',
   'packages/config/package.json':'{"name":"@example/config"}'};
  await fs.mkdir(path.join(root,'packages/config'),{recursive:true});
  await fs.writeFile(path.join(root,'package.json'),packages['package.json']);
  await fs.writeFile(path.join(root,'packages/config/package.json'),packages['packages/config/package.json']);
  await fs.mkdir(path.join(root,'node_modules','other'),{recursive:true});
  await fs.writeFile(path.join(root,'node_modules','other','package.json'),'{"name":"other"}');
  await verifySemanticRecoveryInventory(root,packages,[],new Set());
  await fs.writeFile(path.join(root,'packages/config/package.json'),'{"name":"changed"}');
  await assert.rejects(verifySemanticRecoveryInventory(root,packages,[],new Set()));
  await fs.writeFile(path.join(root,'packages/config/package.json'),packages['packages/config/package.json']);
  await fs.mkdir(path.join(root,'packages','duplicate'),{recursive:true});
  await fs.writeFile(path.join(root,'packages','duplicate','package.json'),'{"name":"@example/config"}');
  await assert.rejects(verifySemanticRecoveryInventory(root,packages,[],new Set()));
 });
});
