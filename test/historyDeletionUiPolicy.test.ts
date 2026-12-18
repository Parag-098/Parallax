import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { isHistoryDeletionBackupLocation, validHistoryDeletionBackupName, verifyHistoryDeletionLocations } from '../src/core/historyDeletionUiPolicy';

describe('closed-history maintenance UI policy',()=>{
 it('requires a canonical local backup separate from all protected roots',()=>{
  const roots=['/work/project','/storage/history'];
  for(const candidate of ['/work/project','/work/project/backup','/work','/storage/history/backup','/storage','/elsewhere/../backup','relative'])
   assert.equal(isHistoryDeletionBackupLocation(candidate,roots,'linux'),false,candidate);
  assert.equal(isHistoryDeletionBackupLocation('/backups/new',roots,'linux'),true);
 });
 it('rejects Windows network paths, traversal and protected paths case-insensitively',()=>{
  const p=path.win32,roots=[p.join('C:\\','Work','Project'),p.join('D:\\','Storage')];
  const network=String.fromCharCode(92).repeat(2)+'server'+p.sep+'share'+p.sep+'backup';
  for(const candidate of [network,'C:relative',p.join('c:\\','work','project','backup'),p.join('D:\\','Storage'),p.join('C:\\','Work')])
   assert.equal(isHistoryDeletionBackupLocation(candidate,roots,'win32'),false,candidate);
  assert.equal(isHistoryDeletionBackupLocation(p.join('C:\\','Backups','new'),roots,'win32'),true);
 });
 it('rejects unsafe backup directory names and Windows devices',()=>{
  for(const name of ['','../backup','a/b','a\\b','a.','CON','aux.json','LPT1','name:stream','a'.repeat(101)])
   assert.equal(validHistoryDeletionBackupName(name),false,name);
  for(const name of ['backup','parallax-history-2026.12_18'])assert.equal(validHistoryDeletionBackupName(name),true);
 });
 it('rejects retargeted workspace roots and backup parents on recheck',async()=>{
  const root=path.resolve('fixture-workspace'),store=path.resolve('fixture-store'),
   parent=path.resolve('fixture-backups'),backup=path.join(parent,'new');
  const roots=[root,store];
  await verifyHistoryDeletionLocations(roots,roots,backup,false,async location=>location);
  await assert.rejects(verifyHistoryDeletionLocations(roots,roots,backup,false,async location=>location===root?parent:location),/location changed/);
  await assert.rejects(verifyHistoryDeletionLocations(roots,roots,backup,false,async location=>location===parent?root:location),/location changed/);
  await assert.rejects(verifyHistoryDeletionLocations(roots,roots,backup,true,async location=>location===backup?root:location),/location changed/);
 });
 it('contributes both command-palette entries',()=>{
  const manifest=JSON.parse(fs.readFileSync(path.join(process.cwd(),'package.json'),'utf8')) as {
   contributes:{commands:{command:string;title:string}[]};activationEvents:string[];
  };
  for(const command of ['parallax.deleteClosedHistorySessions','parallax.restoreDeletedHistory']){
   const contribution=manifest.contributes.commands.find(item=>item.command===command);
   assert.ok(contribution?.title.startsWith('Parallax: '),command);
  }
  assert.ok(manifest.activationEvents.includes('onStartupFinished'));
 });
});
