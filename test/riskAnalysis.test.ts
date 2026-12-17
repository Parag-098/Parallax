import * as assert from 'assert';
import { HistoryEvent } from '../src/core/model';
import { analyzeSessionRiskSignals, DEFAULT_RISK_ANALYSIS_POLICY, MAX_RISK_ANALYSIS_EVENTS, normalizeRiskAnalysisPolicy, readRecentRiskEvents } from '../src/core/riskAnalysis';

const workspaceId = 'a'.repeat(64);
const sessionId = 'risk-session';
function event(sequence: number, kind: HistoryEvent['kind'], value?: { path?: string; oldPath?: string }): HistoryEvent {
 return { schemaVersion: 1, id: `event-${sequence}`, workspaceId, sessionId, sequence, timestamp: sequence, kind, ...value };
}
function policy(overrides: Parameters<typeof normalizeRiskAnalysisPolicy>[0]): ReturnType<typeof normalizeRiskAnalysisPolicy> {
 const value = normalizeRiskAnalysisPolicy(overrides);
 return { ...value, severities: { ...DEFAULT_RISK_ANALYSIS_POLICY.severities, ...value.severities } };
}

describe('deterministic session risk signals',()=>{
 it('accepts legacy sequence zero and stops paging at the history floor',async()=>{
  const events=Array.from({length:1000},(_,i)=>event(i,'delete',{path:`tests/${i}.ts`}));
  let requests=0;
  const page=await readRecentRiskEvents(async(before,limit)=>{requests++;return events.filter(item=>item.sequence<before).slice(-limit);});
  assert.strictEqual(requests,1);assert.strictEqual(page.truncated,false);assert.strictEqual(page.events[0]!.sequence,0);
  assert.ok(analyzeSessionRiskSignals(page.events,workspaceId,sessionId).some(signal=>signal.ruleId==='test-removal'));
 });
 it('omits excluded paths and both endpoints of renames from counts and evidence',()=>{
  const events=[event(1,'delete',{path:'private/tests/a.test.ts'}),event(2,'rename',{oldPath:'private/b.ts',path:'tests/b.ts'}),event(3,'delete',{path:'tests/c.ts'})];
  const signals=analyzeSessionRiskSignals(events,workspaceId,sessionId,undefined,new Set(),path=>!path.startsWith('private/'));
  const tests=signals.find(signal=>signal.ruleId==='test-removal');
  assert.ok(tests);assert.strictEqual(tests.evidenceCount,1);assert.deepStrictEqual(tests.evidence.map(item=>item.sequence),[3]);
 });
 it('detects mass deletions at the configured distinct-path threshold',()=>{
  const events=[event(1,'delete',{path:'src/a.ts'}),event(2,'delete',{path:'src/b.ts'}),event(3,'delete',{path:'src/a.ts'}),event(4,'modify',{path:'src/c.ts'})];
  const signals=analyzeSessionRiskSignals(events,workspaceId,sessionId,policy({massDeletionThreshold:2}));
  const signal=signals.find(item=>item.ruleId==='mass-deletion');assert.ok(signal);assert.strictEqual(signal.evidenceCount,3);assert.ok(signal.summary.includes('2 distinct file paths'));assert.deepStrictEqual(signal.evidence.map(item=>item.sequence),[1,2,3]);
 });

 it('counts distinct changed paths and returns deterministic severity ordering',()=>{
  const events=[event(5,'modify',{path:'src/a.ts'}),event(2,'create',{path:'src/b.ts'}),event(4,'rename',{oldPath:'src/c.ts',path:'src/d.ts'}),event(3,'modify',{path:'src/a.ts'}),...Array.from({length:6},(_,index)=>event(index+6,'create',{path:`src/${index}.ts`}))];
  const result=analyzeSessionRiskSignals(events,workspaceId,sessionId,policy({largeChangeThreshold:10,severities:{'dependency-manifest-change':'high','large-change-set':'info'}}));
  assert.deepStrictEqual(result.map(item=>item.ruleId),['large-change-set']);assert.ok(result[0]!.summary.includes('10 distinct file paths'));assert.deepStrictEqual(result[0]!.evidence.map(item=>item.sequence),[2,3,4,5,6,7,8,9,10,11]);
 });

 it('detects test deletions and renames out of test-like paths only',()=>{
  const events=[event(1,'delete',{path:'tests/unit/helper.py'}),event(2,'rename',{oldPath:'src/__tests__/math.test.ts',path:'src/math.ts'}),event(3,'rename',{oldPath:'tests/kept.spec.ts',path:'spec/kept.spec.ts'}),event(4,'modify',{path:'src/test_helper.py'})];
  const signal=analyzeSessionRiskSignals(events,workspaceId,sessionId).find(item=>item.ruleId==='test-removal');
  assert.ok(signal);assert.strictEqual(signal.evidenceCount,2);assert.deepStrictEqual(signal.evidence.map(item=>item.sequence),[1,2]);assert.strictEqual(signal.evidence[1]!.oldPath,'src/__tests__/math.test.ts');
 });

 it('detects dependency manifests by filename and security-sensitive paths by documented patterns',()=>{
  const events=[event(1,'modify',{path:'apps/site/package-lock.json'}),event(2,'rename',{oldPath:'pnpm-lock.yaml',path:'pnpm-lock.old'}),event(3,'modify',{path:'.github/workflows/release.yml'}),event(4,'delete',{path:'src/authorization/policy.ts'}),event(5,'modify',{path:'docs/overview.md'})];
  const signals=analyzeSessionRiskSignals(events,workspaceId,sessionId);
  assert.deepStrictEqual(signals.map(item=>item.ruleId),['security-sensitive-path-change','dependency-manifest-change']);
  assert.deepStrictEqual(signals.find(item=>item.ruleId==='dependency-manifest-change')!.evidence.map(item=>item.sequence),[1,2]);
  assert.deepStrictEqual(signals.find(item=>item.ruleId==='security-sensitive-path-change')!.evidence.map(item=>item.sequence),[3,4]);
 });

 it('detects migration-like paths with case-insensitive directory conventions and does not inspect contents',()=>{
  const events=[
   {...event(1,'modify',{path:'db/migrate/20261215_add_accounts.sql'}),contentHash:'c'.repeat(64),metadata:{source:'MIGRATION_CONTENT_SENTINEL'}},
   event(2,'rename',{oldPath:'app/prisma/migrations/20261214_add_users/migration.sql',path:'src/db/migrations/renamed.sql'}),
   event(3,'create',{path:'service/Alembic/Versions/0003_add_index.py'}),
   event(4,'modify',{path:'db/changelog/changes/001-add-column.xml'}),
   event(5,'modify',{path:'src/review.migration.ts'}),
   event(6,'modify',{path:'scripts/add_migration.sql'}),
   event(7,'modify',{path:'scripts/add-migration.sql'}),
   event(8,'modify',{path:'src/migration-helper.ts'}),
   event(9,'modify',{path:'docs/migrations-guide.md'}),
   event(10,'modify',{path:'db/schema.sql'}),
  ];
  const signal=analyzeSessionRiskSignals(events,workspaceId,sessionId).find(item=>item.ruleId==='migration-path-change');
  assert.ok(signal);assert.strictEqual(signal.severity,'warning');assert.strictEqual(signal.evidenceCount,7);assert.deepStrictEqual(signal.evidence.map(item=>item.sequence),[1,2,3,4,5,6,7]);
  assert.strictEqual(signal.evidence[1]!.oldPath,'app/prisma/migrations/20261214_add_users/migration.sql');assert.strictEqual(signal.evidence[1]!.path,'src/db/migrations/renamed.sql');
  assert.ok(signal.summary.includes('does not inspect contents'));assert.ok(signal.summary.includes('determine whether a change is destructive'));assert.ok(signal.recommendation.includes('deployment compatibility'));
  assert.ok(!JSON.stringify(signal).includes('MIGRATION_CONTENT_SENTINEL'));assert.ok(!JSON.stringify(signal).includes('contentHash'));
 });

 it('reports secret-scan event references without retaining matched text',()=>{
  const events=[{...event(1,'modify',{path:'src/config.ts'}),contentHash:'b'.repeat(64)},{...event(2,'delete',{path:'src/old-config.ts'})}];
  const policy=normalizeRiskAnalysisPolicy({severities:{'secret-exposure':'high'}});
  const signal=analyzeSessionRiskSignals(events,workspaceId,sessionId,policy,new Set(['event-1','event-2'])).find(item=>item.ruleId==='secret-exposure');
  assert.ok(signal);assert.strictEqual(signal.severity,'high');assert.strictEqual(signal.evidenceCount,1);assert.deepStrictEqual(signal.evidence.map(item=>item.eventId),['event-1']);assert.ok(signal.summary.includes('Matched values are omitted'));assert.ok(!JSON.stringify(signal).includes('b'.repeat(64)));
  const disabled=normalizeRiskAnalysisPolicy({severities:{'secret-exposure':'off'}});assert.deepStrictEqual(analyzeSessionRiskSignals(events,workspaceId,sessionId,disabled,new Set(['event-1'])),[]);
 });

 it('supports per-rule off and severity settings and bounds invalid configuration',()=>{
  const configured=normalizeRiskAnalysisPolicy({massDeletionThreshold:1,largeChangeThreshold:5000,severities:{'mass-deletion':'off','large-change-set':'high','test-removal':'urgent'}});
  assert.strictEqual(configured.massDeletionThreshold,DEFAULT_RISK_ANALYSIS_POLICY.massDeletionThreshold);
  assert.strictEqual(configured.largeChangeThreshold,DEFAULT_RISK_ANALYSIS_POLICY.largeChangeThreshold);
  assert.strictEqual(configured.severities['mass-deletion'],'off');assert.strictEqual(configured.severities['large-change-set'],'high');assert.strictEqual(configured.severities['test-removal'],'warning');
  const events=[event(1,'delete',{path:'src/a.ts'}),event(2,'delete',{path:'src/b.ts'})];
  assert.deepStrictEqual(analyzeSessionRiskSignals(events,workspaceId,sessionId,{...configured,massDeletionThreshold:2}).map(item=>item.ruleId),[]);
  const high=analyzeSessionRiskSignals([event(1,'modify',{path:'src/a.ts'}),event(2,'modify',{path:'src/b.ts'})],workspaceId,sessionId,{...configured,largeChangeThreshold:2});assert.strictEqual(high[0]!.severity,'high');
  const migrationPolicy=normalizeRiskAnalysisPolicy({severities:{'migration-path-change':'off'}});assert.strictEqual(migrationPolicy.severities['migration-path-change'],'off');
  assert.deepStrictEqual(analyzeSessionRiskSignals([event(1,'modify',{path:'db/migrations/001.sql'})],workspaceId,sessionId,migrationPolicy),[]);
  const invalidMigration=normalizeRiskAnalysisPolicy({severities:{'migration-path-change':'urgent'}});assert.strictEqual(invalidMigration.severities['migration-path-change'],'warning');
 });

 it('caps evidence while retaining total counts and omits event content and metadata',()=>{
  const events=Array.from({length:27},(_,index)=>({...event(index+1,'delete',{path:`src/file-${index}.ts`}),contentHash:'b'.repeat(64),metadata:{prompt:'RISK_SECRET_SENTINEL'}}));
  const signal=analyzeSessionRiskSignals(events,workspaceId,sessionId,policy({massDeletionThreshold:2})).find(item=>item.ruleId==='mass-deletion');
  assert.ok(signal);assert.strictEqual(signal.evidenceCount,27);assert.strictEqual(signal.evidence.length,20);assert.strictEqual(signal.evidenceTruncated,true);assert.ok(!JSON.stringify(signal).includes('RISK_SECRET_SENTINEL'));assert.ok(!JSON.stringify(signal).includes('contentHash'));
 });

 it('rejects events from a different workspace or session',()=>{
  assert.throws(()=>analyzeSessionRiskSignals([event(1,'delete',{path:'src/a.ts'})],'c'.repeat(64),sessionId),/does not belong/);
  assert.throws(()=>analyzeSessionRiskSignals([{...event(1,'delete',{path:'src/a.ts'}),sessionId:'another-session'}],workspaceId,sessionId),/does not belong/);
 });

 it('treats case-distinct paths as distinct on case-sensitive workspaces',()=>{
  const signals=analyzeSessionRiskSignals([event(1,'delete',{path:'src/A.ts'}),event(2,'delete',{path:'src/a.ts'})],workspaceId,sessionId,policy({massDeletionThreshold:2}));
  assert.strictEqual(signals.find(item=>item.ruleId==='mass-deletion')?.summary.includes('2 distinct file paths'),true);
 });

 it('reads no more than 2,000 events in two bounded pages and marks a capped window incomplete',async()=>{
  const all=Array.from({length:MAX_RISK_ANALYSIS_EVENTS+1},(_,index)=>event(index+1,'modify',{path:`src/file-${index}.ts`}));
  const requests:Array<{beforeSequence:number;limit:number}>=[];
  const page=async(beforeSequence:number,limit:number)=>{requests.push({beforeSequence,limit});return all.filter(item=>item.sequence<beforeSequence).slice(-limit);};
  const result=await readRecentRiskEvents(page);
  assert.strictEqual(result.events.length,MAX_RISK_ANALYSIS_EVENTS);assert.strictEqual(result.truncated,true);assert.deepStrictEqual(requests.map(request=>request.limit),[1000,1000]);assert.strictEqual(requests.length,2);assert.strictEqual(result.events[0]!.sequence,2);assert.strictEqual(result.events.at(-1)!.sequence,2001);
 });

 it('reports an exhausted history shorter than the window as complete',async()=>{
  const all=[event(2,'modify',{path:'src/a.ts'}),event(4,'modify',{path:'src/b.ts'})];
  const result=await readRecentRiskEvents(async(beforeSequence,limit)=>all.filter(item=>item.sequence<beforeSequence).slice(-limit));
  assert.deepStrictEqual(result.events.map(item=>item.sequence),[2,4]);assert.strictEqual(result.truncated,false);
 });

 it('ignores non-file history events even when they carry unrelated paths',()=>{
  const signals=analyzeSessionRiskSignals([
   event(1,'session-start'),event(2,'workspace-baseline',{path:'/absolute/test/x.test.ts'}),event(3,'checkpoint',{path:'package.json'}),
  ],workspaceId,sessionId);
  assert.deepStrictEqual(signals,[]);
 });

 it('rejects missing, malformed, and duplicate file-event evidence instead of returning a clean analysis',()=>{
  for(const kind of ['create','modify','delete','save'] as const){assert.throws(()=>analyzeSessionRiskSignals([event(1,kind)],workspaceId,sessionId),/invalid or missing path/);}
  assert.throws(()=>analyzeSessionRiskSignals([event(1,'rename',{path:'src/new.ts'})],workspaceId,sessionId),/invalid or missing path/);
  assert.throws(()=>analyzeSessionRiskSignals([event(1,'modify',{path:'tests/../x.test.ts'})],workspaceId,sessionId),/invalid or missing path/);
  assert.throws(()=>analyzeSessionRiskSignals([event(1,'delete',{path:'src/a.ts'}),{...event(2,'delete',{path:'src/b.ts'}),id:'event-1'}],workspaceId,sessionId),/identity is duplicated/);
 });

 it('propagates corrupt or incomplete event-page read failures',async()=>{
  await assert.rejects(readRecentRiskEvents(async()=>{throw new Error('corrupt history page');}),/corrupt history page/);
 });
});
