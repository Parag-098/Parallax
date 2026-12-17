import { strict as assert } from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { collectVerificationManifest, verificationInventoryOmissions, VerificationManifestRoot } from '../src/core/verificationManifest';
import { inventoryWorkspace } from '../src/core/inventory';

describe('bounded verification manifests',()=>{
 let base:string,roots:VerificationManifestRoot[];
 beforeEach(async()=>{
  base=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-manifests-'));
  roots=[];
  for(const name of ['a','b']){
   const dir=path.join(base,name);await fs.mkdir(dir);await fs.writeFile(path.join(dir,'one.ts'),'abc');
   await fs.writeFile(path.join(dir,'two.ts'),'def');
   roots.push({uri:`file:///${name}`,path:dir,patterns:[],secretDetectionEnabled:true});
  }
 });
 afterEach(async()=>{await fs.rm(base,{recursive:true,force:true});});
 it('shares file and byte budgets across roots',async()=>{
  const files=await collectVerificationManifest(roots,{roots:2,files:3,bytes:100});
  assert.equal(Object.keys(files.files).length,3);assert.equal(files.complete,false);
  const bytes=await collectVerificationManifest(roots,{roots:2,files:10,bytes:7});
  assert.equal(Object.keys(bytes.files).length,2);assert.equal(bytes.complete,false);
  const limited=await collectVerificationManifest(roots,{roots:1,files:10,bytes:100});
  assert.equal(Object.keys(limited.files).length,2);assert.equal(limited.complete,false);assert.ok(limited.omitted>0);
 });
 it('rejects namespace collisions before reading roots',async()=>{
  await assert.rejects(collectVerificationManifest(roots,undefined,()=> 'aaaaaaaaaaaa'),/namespace collision/);
 });
 it('excludes known binary files from the text manifest',async()=>{
  await fs.writeFile(path.join(roots[0]!.path!,'binary.bin'),Buffer.from([0,1,2]));
  const inventory=await inventoryWorkspace(roots[0]!.path!,[]);
  assert.equal(verificationInventoryOmissions(inventory),0);
  assert.equal(verificationInventoryOmissions({...inventory,omittedPaths:['binary.bin','unknown'],omissionsTruncated:true}),2);
  const result=await collectVerificationManifest([roots[0]!]);
  assert.equal(result.complete,true);assert.equal(result.omitted,0);
  assert.equal(result.files['binary.bin'],undefined);
 });
 it('marks uninspectable roots incomplete',async()=>{
  const result=await collectVerificationManifest([{...roots[0]!,path:path.join(base,'missing')}]);
  assert.equal(result.complete,false);assert.ok(result.omitted>0);
 });
 it('marks symbolic links incomplete when the platform permits creating them',async()=>{
  const link=path.join(roots[0]!.path!,'link.ts');
  try{await fs.symlink(path.join(roots[1]!.path!,'one.ts'),link,'file');}
  catch(error){if(['EPERM','EACCES','ENOTSUP'].includes((error as NodeJS.ErrnoException).code??''))return;throw error;}
  const result=await collectVerificationManifest([roots[0]!]);
  assert.equal(result.complete,false);assert.ok(result.omitted>0);assert.equal(result.files['link.ts'],undefined);
 });
});
