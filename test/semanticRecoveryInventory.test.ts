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
});
