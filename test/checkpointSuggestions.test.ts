import * as assert from 'assert';
import { isWebviewMessage } from '../src/core/protocol';
import { CheckpointActivityTracker, checkpointTransitions, checkpointTriggerEnabled, CheckpointSuggestionClaims, CheckpointTransitionClaims, verifiedCheckpointSuggestion } from '../src/core/checkpointSuggestions';

describe('verified checkpoint suggestions',()=>{
  it('validates bounded historical bookmark requests',()=>{
    const request={type:'bookmark-event',sessionId:'session',eventId:'event',sequence:3};
    assert.equal(isWebviewMessage(request),true);
    for(const invalid of [{sequence:2},{sequence:5001},{eventId:'../event'},{sessionId:''}])
      assert.equal(isWebviewMessage({...request,...invalid}),false);
  });
  it('requires valid explicit triggers and coalesces interval activity',()=>{
    assert.equal(checkpointTriggerEnabled([], 'interval'),false);
    assert.equal(checkpointTriggerEnabled(['interval','unknown'],'interval'),false);
    assert.equal(checkpointTriggerEnabled(['interval'],'interval'),true);
    const tracker=new CheckpointActivityTracker();
    tracker.observe('snapshot');assert.equal(tracker.hasChanges(),false);
    tracker.observe('modify');assert.equal(tracker.hasChanges(),true);
    tracker.checkpoint();assert.equal(tracker.hasChanges(),false);
    tracker.observe('modify',10);tracker.checkpoint(10);assert.equal(tracker.hasChanges(),false);
    tracker.observe('modify',12);tracker.checkpoint(10);assert.equal(tracker.hasChanges(),true);
    tracker.checkpoint(12);assert.equal(tracker.hasChanges(),false);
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
  it('classifies observed configuration changes and coalesces each kind per session',()=>{
    assert.deepEqual(checkpointTransitions({kind:'modify',path:'package-lock.json'}),['after-dependency-change']);
    assert.deepEqual(checkpointTransitions({kind:'save',path:'.vscode/settings.json'}),['after-configuration-change']);
    assert.deepEqual(checkpointTransitions({kind:'rename',path:'src/new.ts',oldPath:'db/migrations/001.sql'}),['after-migration-change']);
    const renamed=checkpointTransitions({kind:'rename',path:'tsconfig.json',oldPath:'package.json'});
    assert.deepEqual(renamed,['after-dependency-change','after-configuration-change']);
    assert.equal(renamed.find(trigger=>checkpointTriggerEnabled(['after-configuration-change'],trigger)),'after-configuration-change');
    assert.deepEqual(checkpointTransitions({kind:'checkpoint',path:'package.json'}),[]);
    assert.deepEqual(checkpointTransitions({kind:'modify',path:'src/app.ts'}),[]);
    assert.equal(checkpointTriggerEnabled(['after-dependency-change'],'after-dependency-change'),true);
    const claims=new CheckpointTransitionClaims();
    assert.equal(claims.claim('s','after-dependency-change',1000),true);
    assert.equal(claims.claim('s','after-dependency-change',60999),false);
    assert.equal(claims.claim('s','after-dependency-change',61000),true);
    assert.equal(claims.claim('s','after-migration-change',61000),true);
    assert.equal(claims.claim('other','after-dependency-change',61000),true);
    claims.release('other','after-dependency-change');
    assert.equal(claims.claim('other','after-dependency-change',61001),true);
  });
});
