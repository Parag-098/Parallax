import { strict as assert } from 'assert';
import { compareExperimentPerformance, parseExperimentPerformanceProfiles } from '../src/core/experimentPerformance';
import { parseExperimentWorkspaceBudget } from '../src/core/experimentWorkspaces';
import { VerificationRunSummary } from '../src/core/verification';

describe('experiment budgets and performance evidence',()=>{
 const run=(durationMs:number,extra:Partial<VerificationRunSummary>={}):VerificationRunSummary=>({
  runId:'run',workspaceId:'a'.repeat(64),profileId:'bench',profileFingerprint:'b'.repeat(64),startedAt:1,
  durationMs,result:'passed',status:'passed-same-endpoints',stateRelation:'exact',
  before:{fingerprint:'c'.repeat(64),complete:true,files:1,omitted:0},...extra,
 });
 it('bounds configured resources and rejects invalid profile lists',()=>{
  assert.deepEqual(parseExperimentWorkspaceBudget({maxCopies:2,maxFiles:10,maxBytes:100}),{maxCopies:2,maxFiles:10,maxBytes:100});
  assert.throws(()=>parseExperimentWorkspaceBudget({maxBytes:1000000000}),/budget/);
  assert.throws(()=>parseExperimentWorkspaceBudget({maxCopies:0}),/budget/);
  assert.throws(()=>parseExperimentPerformanceProfiles(['bench','bench']),/profiles/);
  assert.throws(()=>parseExperimentPerformanceProfiles(['../bench']),/profiles/);
 });
 it('compares matching complete profiles and reports missing or inconclusive evidence',()=>{
  assert.deepEqual(compareExperimentPerformance(['bench'],[run(100)],[run(120)]),[
   {profileId:'bench',status:'comparable',beforeMs:100,afterMs:120,deltaPercent:20},
  ]);
  assert.equal(compareExperimentPerformance(['bench'],[run(100)],[])[0]?.status,'missing');
  assert.equal(compareExperimentPerformance(['bench'],[run(100)],[run(120,{profileFingerprint:'different'})])[0]?.status,'different-profile');
  assert.equal(compareExperimentPerformance(['bench'],[run(100)],[run(120),run(130,{startedAt:2,status:'failed'})])[0]?.status,'inconclusive');
 });
});
