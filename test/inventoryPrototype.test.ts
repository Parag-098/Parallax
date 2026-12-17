import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { hashContent } from '../src/core/content';
import { inventoryWorkspace } from '../src/core/inventory';

describe('workspace inventory path keys',()=>{
 it('preserves prototype named files in the complete inventory',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-inventory-prototype-'));
  try{
   await fs.writeFile(path.join(root,'__proto__'),'prototype content');
   const inventory=await inventoryWorkspace(root,[]);
   assert.strictEqual(inventory.complete,true);assert.strictEqual(inventory.filesRead,1);
   assert.ok(Object.hasOwn(inventory.files,'__proto__'));assert.ok(Object.hasOwn(inventory.contents,'__proto__'));
   assert.strictEqual(inventory.files['__proto__'],hashContent('prototype content'));
   assert.strictEqual(inventory.contents['__proto__'],'prototype content');
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
});
