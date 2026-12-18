import * as assert from 'assert';
import { createHash } from 'crypto';
import { npmDeclarations, pythonRequirements, reviewProhibitedDependencies, validateProhibitedDependencies, validateProhibitedPythonDependencies } from '../src/core/dependencyRisk';
import { analyzeSessionRiskSignals, normalizeRiskAnalysisPolicy } from '../src/core/riskAnalysis';
import type { HistoryEvent } from '../src/core/model';

const workspaceId = 'a'.repeat(64), sessionId = 'session';
const digest = (text: string) => createHash('sha256').update(text).digest('hex');
function fixture() {
  const blobs = new Map<string, string>();
  const save = (value: unknown) => { const text = JSON.stringify(value), hash = digest(text); blobs.set(hash, text); return hash; };
  const event = (id: string, contentHash: string, previousHash?: string): HistoryEvent => ({
    schemaVersion: 1, id, workspaceId, sessionId, sequence: Number(id), timestamp: 1,
    kind: previousHash ? 'modify' : 'create', path: 'pkg/package.json', contentHash, previousHash,
  });
  const read = async (hash: string, maximum: number) => {
    const text = blobs.get(hash);
    if (text === undefined) throw new Error('Missing');
    const byteLength = Buffer.byteLength(text);
    return byteLength > maximum ? { tooLarge: true as const, byteLength } : { text, byteLength };
  };
  return { save, event, read, blobs };
}
describe('prohibited npm dependency review', () => {
  it('reviews normalized direct Python requirements and marks unsupported lines incomplete',async()=>{
    const {event,blobs,read}=fixture();
    const save=(text:string)=>{const hash=digest(text);blobs.set(hash,text);return hash;};
    const old=save('Safe_Pkg==1.0\nBlocked.Pkg>=1\n'),changed=save('safe-pkg==1.0\nblocked_pkg[extra]>=2,<3 # reviewed\n-r other.txt\n');
    const unchanged=save('safe-pkg==1.0\nblocked-pkg>=1\n');
    const events=[{...event('1',changed,old),path:'py/requirements-dev.txt'},{...event('2',unchanged,old),path:'requirements.txt'}];
    const result=await reviewProhibitedDependencies(events,{prohibited:[],prohibitedPython:['blocked-pkg'],visible:()=>true,read,
      verifiedPrevious:new Map([['1',old],['2',old]])});
    assert.deepEqual([...result.eventIds],['1']);assert.equal(result.incomplete,true);
    const signals=analyzeSessionRiskSignals(events,workspaceId,sessionId,normalizeRiskAnalysisPolicy({}),new Set(),()=>true,new Set(),result.eventIds);
    assert.ok(signals.some(signal=>signal.ruleId==='dependency-policy'));assert.ok(!JSON.stringify(signals).includes('blocked-pkg'));
    assert.equal(pythonRequirements('pkg @ https://example.invalid/pkg\n').complete,false);
    assert.equal(pythonRequirements('pkg==1\nPkg==2\n').complete,false);
    for(const value of ['blocked==garbage','blocked>=*','blocked[,,]','blocked~=1']){
      const parsed=pythonRequirements(value);assert.equal(parsed.complete,false);assert.equal(parsed.declarations.size,0);
    }
    assert.equal(pythonRequirements('valid[one,two]~=1.4\nother==2.*').complete,true);
    assert.throws(()=>validateProhibitedPythonDependencies(['Bad_Name']));
  });
  it('checks additions and changed direct declarations without reporting removals or unchanged values', async () => {
    const { save, event, read } = fixture();
    const old = save({ dependencies: { '@scope/pkg': '1', blocked: '1' } });
    const same = save({ dependencies: { '@scope/pkg': '1' } });
    const changed = save({ devDependencies: { '@scope/pkg': '2' } });
    const result = await reviewProhibitedDependencies([event('1', same, old), event('2', changed, old), event('3', old)], {
      prohibited: ['@scope/pkg', 'blocked'], visible: () => true, read, verifiedPrevious:new Map([['1',old],['2',old]]), verifiedCreates:new Set(['3']),
    });
    assert.deepStrictEqual([...result.eventIds], ['2', '3']);
    assert.strictEqual(result.incomplete, false);
    const signals = analyzeSessionRiskSignals([event('2', changed, old)], workspaceId, sessionId,
      normalizeRiskAnalysisPolicy({}), new Set(), () => true, new Set(), result.eventIds);
    assert.ok(signals.some(signal => signal.ruleId === 'dependency-policy'));
    assert.ok(!JSON.stringify(signals).includes('@scope/pkg'));
  });
  it('omits excluded paths and reports missing or corrupt content as incomplete', async () => {
    const { save, event, read, blobs } = fixture();
    const old = save({ dependencies: { blocked: '1' } });
    const current = save({ dependencies: { blocked: '2' } });
    blobs.set(old, '{"dependencies":{"blocked":"forged"}}');
    const result = await reviewProhibitedDependencies([event('1', current, old), { ...event('2', current), path: 'private/package.json' }], {
      prohibited: ['blocked'], visible: path => !path.startsWith('private/'), read, verifiedPrevious:new Map([['1',old]]),
    });
    assert.strictEqual(result.incomplete, true);
    assert.strictEqual(result.eventIds.size, 0);
  });
  it('never reads an unverified previous hash', async () => {
    const { save, event }=fixture();
    const old=save({dependencies:{blocked:'1'}}),current=save({dependencies:{blocked:'2'}});
    let reads=0;
    const result=await reviewProhibitedDependencies([event('1',current,old)],{
      prohibited:['blocked'],visible:()=>true,read:async()=>{reads++;throw new Error('Unexpected read');}
    });
    assert.equal(reads,0);assert.equal(result.incomplete,true);
  });
  it('rejects invalid policies and manifests and observes cancellation', async () => {
    assert.throws(() => validateProhibitedDependencies(['Bad Name']));
    assert.throws(() => validateProhibitedDependencies(['x', 'x']));
    assert.throws(() => npmDeclarations('{"dependencies":{"x":4}}'));
    const { save, event, read } = fixture();
    await assert.rejects(reviewProhibitedDependencies([event('1', save({}))], {
      prohibited: ['blocked'], visible: () => true, read, cancelled: () => true,
    }), /cancelled/);
  });
});
