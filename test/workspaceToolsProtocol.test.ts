import * as assert from 'assert';
import { isWebviewMessage } from '../src/core/protocol';

describe('Workspace tools messages',()=>{
 it('requires a session, bounded request IDs and a catalog identifier for management',()=>{
  const id='12345678-1234-4123-8123-123456789abc';
  assert.strictEqual(isWebviewMessage({type:'load-workspace-tools',sessionId:'s1',requestId:1}),true);
  assert.strictEqual(isWebviewMessage({type:'load-workspace-tools',sessionId:'',requestId:1}),false);
  assert.strictEqual(isWebviewMessage({type:'load-workspace-tools',sessionId:'s1',requestId:-1}),false);
  for(const action of ['create-experiment','add-note','manage-notes','export-memory','prune-memory','semantic-history']){
   assert.strictEqual(isWebviewMessage({type:'workspace-tool-action',sessionId:'s1',action}),true);
   assert.strictEqual(isWebviewMessage({type:'workspace-tool-action',sessionId:'s1',action,id}),false);
  }
  assert.strictEqual(isWebviewMessage({type:'workspace-tool-action',sessionId:'s1',action:'manage-experiment',id}),true);
  assert.strictEqual(isWebviewMessage({type:'workspace-tool-action',sessionId:'s1',action:'manage-experiment',id:'../outside'}),false);
  assert.strictEqual(isWebviewMessage({type:'workspace-tool-action',sessionId:'s1',action:'delete-file',id}),false);
 });
});
