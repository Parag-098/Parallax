import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { applyWorkspaceSelectiveRecovery, createWorkspaceSelectiveRecoveryPlan } from '../src/core/workspaceSelectiveRecovery';

describe('workspace selective recovery',()=>{
 const base='one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\n';
 const desired=base.replace('two\n','repaired\n');
 const current=base.replace('eight\n','later improvement\n');
 it('merges disjoint edits across files and previews the exact result',async()=>{
  const plan=await createWorkspaceSelectiveRecoveryPlan([
   {path:'src/a.ts',base,desired,current},
   {path:'src/b.ts',base:'bad\n',desired:'good\n',current:'bad\n'},
   {path:'src/c.ts',base:'same',desired:'same',current:'local'}
  ]);
  assert.deepStrictEqual(plan.files.map(f=>f.status),['ready','ready','unchanged']);
  assert.strictEqual(plan.files[0]!.after,desired.replace('eight\n','later improvement\n'));
  assert.match(plan.files[0]!.preview!,/repaired/);
  assert.doesNotMatch(plan.files[0]!.preview!,/later improvement/);
 });
 it('blocks overlapping and ambiguous changes, including insertions at changed boundaries',async()=>{
  const overlap=await createWorkspaceSelectiveRecoveryPlan([{path:'a',base,desired,current:base.replace('two\n','other\n')}]);
  assert.strictEqual(overlap.files[0]!.status,'conflict');
  const insertion=await createWorkspaceSelectiveRecoveryPlan([{path:'a',base,desired:base.replace('two\n','new\ntwo\n'),current:base.replace('two\n','other\n')}]);
  assert.strictEqual(insertion.files[0]!.status,'conflict');
  const repeated=await createWorkspaceSelectiveRecoveryPlan([{path:'a',base:'x\nx\nx\nx\nx\nx\nend\n',desired:'x\nx\ny\nx\nx\nx\nend\n',current:'x\nx\nx\nx\nx\nx\nchanged\n'}]);
  assert.strictEqual(repeated.files[0]!.status,'conflict');
 });
 it('handles creation and deletion only when the live endpoint permits it',async()=>{
  const plan=await createWorkspaceSelectiveRecoveryPlan([
   {path:'new',base:undefined,desired:'new',current:undefined},
   {path:'removed',base:'bad',desired:undefined,current:'bad'},
   {path:'changed',base:'bad',desired:undefined,current:'local'},
   {path:'already',base:undefined,desired:'new',current:'new'}
  ]);
  assert.deepStrictEqual(plan.files.map(f=>f.status),['ready','ready','conflict','unchanged']);
 });
 it('rejects unsafe paths, duplicate aliases, secrets and oversized inputs',async()=>{
  await assert.rejects(createWorkspaceSelectiveRecoveryPlan([{path:'../outside',base,desired,current}]));
  await assert.rejects(createWorkspaceSelectiveRecoveryPlan([{path:'a',base,desired,current},{path:'a',base,desired,current}]),/Duplicate/);
  await assert.rejects(createWorkspaceSelectiveRecoveryPlan([{path:'a',base:'x'.repeat(2*1024*1024+1),desired,current}]));
  await assert.rejects(createWorkspaceSelectiveRecoveryPlan([{path:'a',base:'-----BEGIN PRIVATE KEY-----\n',desired,current}]));
 });
 it('requires the preview fingerprint and rechecks every live file before any write',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-selective-'));
  try{
   await fs.writeFile(path.join(root,'a'),current);await fs.writeFile(path.join(root,'b'),'bad\n');
   const plan=await createWorkspaceSelectiveRecoveryPlan([{path:'a',base,desired,current},{path:'b',base:'bad\n',desired:'good\n',current:'bad\n'}]);
   await assert.rejects(applyWorkspaceSelectiveRecovery(root,plan,'0'.repeat(64)),/preview/);
   await fs.writeFile(path.join(root,'b'),'concurrent\n');
   await assert.rejects(applyWorkspaceSelectiveRecovery(root,plan,plan.fingerprint),/conflict/);
   assert.strictEqual(await fs.readFile(path.join(root,'a'),'utf8'),current);
   await fs.writeFile(path.join(root,'b'),'bad\n');
   await applyWorkspaceSelectiveRecovery(root,plan,plan.fingerprint);
   assert.strictEqual(await fs.readFile(path.join(root,'a'),'utf8'),desired.replace('eight\n','later improvement\n'));
   assert.strictEqual(await fs.readFile(path.join(root,'b'),'utf8'),'good\n');
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
 it('rejects changed previews and cancellation without writing',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-selective-cancel-'));
  try{
   await fs.writeFile(path.join(root,'a'),'bad');
   const plan=await createWorkspaceSelectiveRecoveryPlan([{path:'a',base:'bad',desired:'good',current:'bad'}]);
   await assert.rejects(applyWorkspaceSelectiveRecovery(root,plan,plan.fingerprint,{isCancelled:()=>true}),/cancelled/);
   plan.files[0]!.after='tampered';
   await assert.rejects(applyWorkspaceSelectiveRecovery(root,plan,plan.fingerprint),/preview/);
   assert.strictEqual(await fs.readFile(path.join(root,'a'),'utf8'),'bad');
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
});
