import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { inventoryWorkspace, InventoryCancelledError } from '../src/core/inventory';

describe('bounded workspace inventory cancellation',()=>{
 it('stops enumeration and returns no partial inventory on cancellation',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-inventory-cancel-'));
  try{
   for(let i=0;i<20;i++)await fs.writeFile(path.join(root,'file-'+i+'.ts'),'export const x = 1;');
   let checks=0;
   await assert.rejects(inventoryWorkspace(root,[],{isCancelled:()=>++checks>5}),InventoryCancelledError);
   const full=await inventoryWorkspace(root,[],{includeContents:false});
   assert.equal(full.filesRead,20);assert.equal(full.complete,true);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
 it('observes cancellation before reading file contents',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-inventory-cancel-read-'));
  try{
   await fs.writeFile(path.join(root,'a.ts'),'x');
   await assert.rejects(inventoryWorkspace(root,[],{isCancelled:()=>true}),InventoryCancelledError);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
});
