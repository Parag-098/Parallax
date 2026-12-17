import * as assert from 'assert';
import { CheckpointActivityTracker, checkpointTriggerEnabled, CheckpointSuggestionClaims, verifiedCheckpointSuggestion } from '../src/core/checkpointSuggestions';

describe('verified checkpoint suggestions',()=>{
  it('requires valid explicit triggers and coalesces interval activity',()=>{
    assert.equal(checkpointTriggerEnabled([], 'interval'),false);
    assert.equal(checkpointTriggerEnabled(['interval','unknown'],'interval'),false);
    assert.equal(checkpointTriggerEnabled(['interval'],'interval'),true);
    const tracker=new CheckpointActivityTracker();
    tracker.observe('snapshot');assert.equal(tracker.hasChanges(),false);
    tracker.observe('modify');assert.equal(tracker.hasChanges(),true);
    tracker.checkpoint();assert.equal(tracker.hasChanges(),false);
  });
  it('requires opt in, a passing exact result and a linked history point',()=>{
    const input={enabled:true,result:'passed',relation:'exact',linked:true,profileId:'unit-tests'};
    assert.equal(verifiedCheckpointSuggestion(input),'Verified: unit-tests');
    for(const change of [{enabled:false},{result:'failed'},{relation:'spanned'},{relation:'incomplete'},
      {linked:false},{profileId:'../invalid'}])
      assert.equal(verifiedCheckpointSuggestion({...input,...change}),undefined);
  });
  it('coalesces repeated endpoints while bounding transient claims',()=>{
    const claims=new CheckpointSuggestionClaims();
    assert.equal(claims.claim('s',2,'a'),true);
    assert.equal(claims.claim('s',2,'a'),false);
    assert.equal(claims.claim('s',3,'a'),true);
    for(let i=0;i<256;i++)claims.claim('other',i,'b');
    assert.equal(claims.claim('s',2,'a'),true);
  });
});
