import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { hashContent } from '../src/core/content';
import { createVerificationState } from '../src/core/verification';
import { manageExperimentArchive } from '../src/core/managedExperimentArchive';

const exec=promisify(execFile);
describe('experiment catalog management',()=>{
 it('previews and confirms metadata-only archive and restore with stale and foreign state refusal',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-experiment-manage-'));
  try{
   const workspaceId=hashContent('workspace'),directory=path.join(root,'history'),policy=path.join(root,'policy.json');
   await fs.mkdir(directory);await fs.writeFile(policy,JSON.stringify({excludePatterns:[],rootPrefixes:[]}));
   const id=randomUUID(),token=randomUUID(),container=path.join(directory,'experiment-workspaces-v1',id),copy=path.join(container,'workspace');
   await fs.mkdir(copy,{recursive:true});
   const marker={schemaVersion:1,kind:'experiment-workspace',id,token};
   const record={...marker,workspaceId,runId:randomUUID(),phase:'after',fingerprint:createVerificationState({},true,0).fingerprint,
    createdAt:100,status:'ready',files:{},name:'Example'};
   const recordPath=path.join(container,'record.json'),source=path.join(copy,'source.ts');
   await fs.writeFile(path.join(copy,'.parallax-experiment-workspace.json'),JSON.stringify(marker));
   await fs.writeFile(recordPath,JSON.stringify(record));await fs.writeFile(source,'unchanged source');
   const config={directory,workspaceId,patterns:[],rootPrefixes:[]};
   const preview=await manageExperimentArchive(config,id,true);
   assert.ok('confirmation' in preview);
   assert.equal(preview.status,'ready');assert.equal(preview.targetStatus,'archived');
   assert.ok(!JSON.stringify(preview).includes(root));
   await assert.rejects(manageExperimentArchive(config,id,true,'0'.repeat(64)),/changed/);
   await assert.rejects(manageExperimentArchive({...config,workspaceId:hashContent('foreign')},id,true),/unavailable/);
   await fs.writeFile(recordPath,JSON.stringify({...record,name:'Changed'}));
   await assert.rejects(manageExperimentArchive(config,id,true,preview.confirmation),/changed/);
   const replacement={...marker,token:randomUUID()};
   await fs.writeFile(recordPath,JSON.stringify({...record,token:replacement.token}));
   await fs.writeFile(path.join(copy,'.parallax-experiment-workspace.json'),JSON.stringify(replacement));
   await assert.rejects(manageExperimentArchive(config,id,true,preview.confirmation),/changed/,'replacement ownership invalidates preview');
   await fs.writeFile(path.join(copy,'.parallax-experiment-workspace.json'),JSON.stringify(marker));
   await fs.writeFile(recordPath,JSON.stringify(record));
   const abandoned=path.join(container,'record.next');await fs.writeFile(abandoned,'unrelated staging file');
   const flags=['--store',directory,'--workspace',workspaceId,'--policy',policy,'--experiment',id];
   const cli=path.join(__dirname,'../src/manage.js');
   const cliPreview=JSON.parse((await exec(process.execPath,[cli,'experiment-archive-preview',...flags])).stdout) as {confirmation:string};
   assert.equal(cliPreview.confirmation,preview.confirmation);
   await assert.rejects(exec(process.execPath,[cli,'experiment-archive',...flags]));
   const archived=JSON.parse((await exec(process.execPath,[cli,'experiment-archive',...flags,'--confirm',preview.confirmation])).stdout) as {status:string};
   assert.equal(archived.status,'archived');
   await assert.rejects(manageExperimentArchive(config,id,true),/already/);
   const restore=JSON.parse((await exec(process.execPath,[cli,'experiment-restore-preview',...flags])).stdout) as {confirmation:string};
   const restored=JSON.parse((await exec(process.execPath,[cli,'experiment-restore',...flags,'--confirm',restore.confirmation])).stdout) as {status:string};
   assert.equal(restored.status,'ready');assert.equal(await fs.readFile(source,'utf8'),'unchanged source');
   assert.equal(await fs.readFile(abandoned,'utf8'),'unrelated staging file');
   assert.deepEqual(JSON.parse(await fs.readFile(path.join(copy,'.parallax-experiment-workspace.json'),'utf8')),marker);
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
});
