import { strict as assert } from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { LAST_KNOWN_WORKING_STATE_PREVIEW_MARKER, LastKnownWorkingStatePreviewMarker,
 readLastKnownWorkingStatePreviewChildMarker } from '../src/core/lastKnownWorkingStatePreview';

describe('multi-root preview marker recognition',()=>{
 it('recognizes direct generated children even when the workspace file is removed',async()=>{
  const temporary=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-preview-marker-test-'));
  try{
   const parent=path.join(temporary,'parallax-causal-generated'),child=path.join(parent,'root-012345abcdef');
   const workspace=path.join(parent,'Parallax.code-workspace');
   const marker:LastKnownWorkingStatePreviewMarker={schemaVersion:1,kind:'last-known-working-state-preview',
    workspaceId:'a'.repeat(64),runId:randomUUID(),fingerprint:'b'.repeat(64),token:randomUUID()};
   await fs.mkdir(child,{recursive:true});
   await fs.writeFile(path.join(parent,LAST_KNOWN_WORKING_STATE_PREVIEW_MARKER),JSON.stringify(marker));
   assert.deepEqual(await readLastKnownWorkingStatePreviewChildMarker(child,temporary),marker);
   assert.equal(await readLastKnownWorkingStatePreviewChildMarker(child,temporary,workspace),undefined);
   await fs.writeFile(workspace,JSON.stringify({folders:[{path:path.basename(child)}]}));
   assert.deepEqual(await readLastKnownWorkingStatePreviewChildMarker(child,temporary),marker);
   assert.deepEqual(await readLastKnownWorkingStatePreviewChildMarker(child,temporary,workspace),marker);
   assert.equal(await readLastKnownWorkingStatePreviewChildMarker(child,temporary,path.join(parent,'other.code-workspace')),undefined);
   assert.equal(await readLastKnownWorkingStatePreviewChildMarker(path.join(child,'root-abcdef012345'),temporary),undefined);
   assert.equal(await readLastKnownWorkingStatePreviewChildMarker(path.join(parent,'ordinary'),temporary),undefined);
   assert.equal(await readLastKnownWorkingStatePreviewChildMarker(child,path.dirname(temporary)),undefined);
   await fs.writeFile(path.join(parent,LAST_KNOWN_WORKING_STATE_PREVIEW_MARKER),'{}');
   assert.equal(await readLastKnownWorkingStatePreviewChildMarker(child,temporary),undefined);
  }finally{await fs.rm(temporary,{recursive:true,force:true});}
 });

 it('rejects a linked child or workspace file',async()=>{
  const temporary=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-preview-marker-links-'));
  try{
   const parent=path.join(temporary,'parallax-causal-generated'),child=path.join(parent,'root-012345abcdef');
   const workspace=path.join(parent,'Parallax.code-workspace'),external=path.join(temporary,'external');
   const marker={schemaVersion:1,kind:'last-known-working-state-preview',workspaceId:'a'.repeat(64),
    runId:randomUUID(),fingerprint:'b'.repeat(64),token:randomUUID()};
   await fs.mkdir(parent);await fs.mkdir(external);
   await fs.writeFile(path.join(parent,LAST_KNOWN_WORKING_STATE_PREVIEW_MARKER),JSON.stringify(marker));
   await fs.writeFile(workspace,'{}');
   let linked=false;
   try{await fs.symlink(external,child,process.platform==='win32'?'junction':'dir');linked=true;}catch{/* Symlinks may be unavailable. */}
   if(linked){assert.equal(await readLastKnownWorkingStatePreviewChildMarker(child,temporary),undefined);await fs.unlink(child);}
   await fs.mkdir(child);await fs.unlink(workspace);
   const externalFile=path.join(temporary,'external.code-workspace');await fs.writeFile(externalFile,'{}');
   linked=false;try{await fs.symlink(externalFile,workspace,'file');linked=true;}catch{/* File symlinks may be unavailable. */}
  if(linked)assert.equal(await readLastKnownWorkingStatePreviewChildMarker(child,temporary,workspace),undefined);
  }finally{await fs.rm(temporary,{recursive:true,force:true});}
 });
});
