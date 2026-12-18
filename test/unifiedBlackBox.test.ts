import * as assert from 'assert';
import { HistoryEvent } from '../src/core/model';
import { UnifiedBlackBoxRequest, readUnifiedBlackBoxPage, UNIFIED_BLACK_BOX_MAX_HISTORY } from '../src/core/unifiedBlackBox';
import { VerificationRunSummary, VerificationHistoryLink } from '../src/core/verification';
import { TaskActivitySummary } from '../src/core/taskActivity';
import { DiagnosticObservation } from '../src/core/diagnosticActivity';
import { AgentTurnSummary } from '../src/core/agentActivity';
import { TerminalActivitySummary } from '../src/core/terminalActivity';
import { DebugObservation } from '../src/core/debugActivity';
import { parseCodexToolObservation } from '../src/core/codexToolActivity';

const workspaceId = 'a'.repeat(64), sessionId = 'session-one';
function event(sequence: number, path = 'src/a.ts'): HistoryEvent {
  return { schemaVersion: 1, id: `e-${sequence}`, workspaceId, sessionId, sequence, timestamp: 100 + sequence, kind: 'modify', path };
}
function fixture(events: HistoryEvent[] = [event(1), event(2)]) {
  const state = {
    events, runs: [] as VerificationRunSummary[], links: [] as VerificationHistoryLink[],
    tasks: [] as TaskActivitySummary[], terminals: [] as TerminalActivitySummary[], diagnostics: [] as DiagnosticObservation[], agents: [] as AgentTurnSummary[],
  };
  const request: UnifiedBlackBoxRequest = {
    sessionId, isPathVisible: file => !file.startsWith('private/'),
    history: { workspaceId, getSession: async id => id === sessionId ? { id, workspaceId, startedAt: 100, endedAt: 10000 } : undefined,
      eventPage: async (_id, before = Number.MAX_SAFE_INTEGER, limit = 100) => state.events.filter(e => e.sequence < before).slice(-limit) },
    verification: { workspaceId, runs: async () => state.runs, historyLinks: async () => state.links },
    tasks: { workspaceId, runs: async () => state.tasks },
    terminals: { workspaceId, runs: async () => state.terminals },
    diagnostics: { workspaceId, observations: async () => state.diagnostics },
    agents: { workspaceId, turns: async () => state.agents },
  };
  return { state, request };
}
const stateFingerprint = { fingerprint: 'b'.repeat(64), complete: true, files: 1, omitted: 0 };
function verification(): VerificationRunSummary {
  return { runId: 'v1', workspaceId, sessionId, profileId: 'tests', startedAt: 102, endedAt: 105,
    result: 'failed', status: 'failed', stateRelation: 'exact', before: stateFingerprint, after: stateFingerprint };
}

describe('unified development timeline', () => {
  it('includes provider boundaries as workspace observations without exposing provider identifiers',async()=>{
    const {request}=fixture();
    const items=[
      {observationId:'b1',provider:'Cline' as const,kind:'task-started',observedAt:150},
      {observationId:'b2',provider:'Cursor' as const,kind:'session-ended',observedAt:99}
    ];
    const boundaries={workspaceId,observations:async()=>({items,incomplete:false})};
    const page=await readUnifiedBlackBoxPage({...request,agentBoundaries:boundaries});
    assert.deepStrictEqual(page.rows.filter(row=>row.kind==='agent-boundary').map(row=>[row.provider,row.boundary,row.scope]),
      [['Cline','task-started','workspace']]);
    assert.ok(!JSON.stringify(page).includes('b2'));
    const first=await readUnifiedBlackBoxPage({...request,agentBoundaries:boundaries,limit:1});assert.ok(first.next);
    await assert.rejects(readUnifiedBlackBoxPage({...request,agentBoundaries:{...boundaries,observations:async()=>({items:[],incomplete:false})},cursor:first.next}),/changed/);
    const partial=await readUnifiedBlackBoxPage({...request,agentBoundaries:{...boundaries,observations:async()=>({items,incomplete:true})}});
    assert.deepStrictEqual(partial.unavailable,['agent-boundaries']);
    assert.strictEqual(partial.rows.filter(row=>row.kind==='agent-boundary').length,1);
    const unavailable=await readUnifiedBlackBoxPage({...request,agentBoundaries:{workspaceId,observations:async()=>{throw new Error('corrupt');}}});
    assert.deepStrictEqual(unavailable.unavailable,['agent-boundaries']);
    await assert.rejects(readUnifiedBlackBoxPage({...request,agentBoundaries:{...boundaries,workspaceId:'b'.repeat(64)}}),/different workspaces/);
  });
  it('labels Codex tool observations as workspace time overlap and isolates their failures',async()=>{
    const {request}=fixture();
    const observation=(id:string,time:number)=>parseCodexToolObservation({hook_event_name:'PostToolUse',session_id:'s',
      turn_id:'t',tool_use_id:id,tool_name:'Bash',tool_input:{command:'PRIVATE'}},workspaceId,time);
    const inside=observation('inside',150),outside=observation('outside',99);
    const codexTools={workspaceId,observations:async()=>[inside,outside]};
    const page=await readUnifiedBlackBoxPage({...request,codexTools});
    assert.deepEqual(page.rows.filter(row=>row.kind==='codex-tool').map(row=>[row.scope,row.category]),[['workspace','shell']]);
    assert.ok(!JSON.stringify(page).includes('PRIVATE'));assert.ok(!JSON.stringify(page).includes(inside.toolKey));
    const first=await readUnifiedBlackBoxPage({...request,codexTools,limit:1});assert.ok(first.next);
    await assert.rejects(readUnifiedBlackBoxPage({...request,codexTools:{...codexTools,observations:async()=>[]},cursor:first.next}),/changed/);
    const unavailable=await readUnifiedBlackBoxPage({...request,codexTools:{workspaceId,observations:async()=>{throw new Error('corrupt');}}});
    assert.deepEqual(unavailable.unavailable,['codex-tools']);assert.equal(unavailable.rows.length,2);
  });
  it('includes only exact-session debug boundaries and isolates unavailable debug history', async () => {
    const { request } = fixture();
    const boundary: DebugObservation = { schemaVersion: 1, kind: 'boundary', observationId: 'd1', runId: 'r1',
      workspaceId, sessionId, phase: 'started', observedAt: 110 };
    const debug = { workspaceId, observations: async () => [boundary,
      { ...boundary, observationId: 'd2', phase: 'terminated' as const, observedAt: 120 },
      { ...boundary, observationId: 'other', sessionId: 'other-session' }] };
    const page = await readUnifiedBlackBoxPage({ ...request, debug });
    assert.deepStrictEqual(page.rows.filter(row => row.kind === 'debug').map(row => [row.phase, row.runId, row.scope]),
      [['terminated', 'r1', 'session'], ['started', 'r1', 'session']]);
    const first = await readUnifiedBlackBoxPage({ ...request, debug, limit: 1 });
    assert.ok(first.next);
    await assert.rejects(readUnifiedBlackBoxPage({ ...request, debug: { ...debug, observations: async () => [boundary] }, cursor: first.next }), /changed/);
    const unavailable = await readUnifiedBlackBoxPage({ ...request, debug: { workspaceId, observations: async () => { throw new Error('corrupt'); } } });
    assert.deepStrictEqual(unavailable.unavailable, ['debug']); assert.strictEqual(unavailable.incomplete, true);
    assert.strictEqual(unavailable.rows.length, 2);
    await assert.rejects(readUnifiedBlackBoxPage({ ...request, debug: { ...debug, workspaceId: 'b'.repeat(64) } }), /different workspaces/);
  });
  it('joins exact session evidence, labels agent turns as workspace observations, and omits excluded renames', async () => {
    const { state, request } = fixture([event(1), { ...event(2), kind: 'rename', oldPath: 'private/secret.ts' }]);
    state.runs.push(verification(), { ...verification(), runId: 'other', sessionId: 'other-session' });
    state.links.push({ schemaVersion: 1, kind: 'endpoint-link', runId: 'v1', workspaceId, sessionId,
      phase: 'after', sequence: 1, fingerprint: stateFingerprint.fingerprint, linkedAt: 106 });
    state.tasks.push({ runId: 'task', workspaceId, sessionId, taskCategory: 'process', startedAt: 103, outcome: 'incomplete' },
      { runId: 'unlinked', workspaceId, taskCategory: 'npm', startedAt: 103, outcome: 'passed' });
    state.terminals.push({ runId: 'terminal', workspaceId, sessionId, startedAt: 103, outcome: 'unknown', endedAt: 104 },
      { runId: 'other-terminal', workspaceId, sessionId: 'other', startedAt: 103, outcome: 'passed' });
    state.diagnostics.push({ schemaVersion: 1, kind: 'observation', observationId: 'd1', workspaceId, sessionId, observedAt: 104,
      sampledUris: 1, diagnostics: { error: 2, warning: 0, information: 0, hint: 0 }, truncated: false });
    state.agents.push({ providerSessionKey: 'p', turnKey: 't', startedAt: 105, state: 'open' },
      { providerSessionKey: 'p', turnKey: 'outside', startedAt: 99, state: 'stopped', endedAt: 101 });
    const page = await readUnifiedBlackBoxPage(request);
    assert.deepStrictEqual(page.rows.map(row => row.kind), ['agent', 'diagnostic', 'task', 'terminal', 'verification', 'history']);
    assert.strictEqual(page.rows[0]!.scope, 'workspace');
    const v = page.rows.find(row => row.kind === 'verification');
    assert.ok(v?.kind === 'verification'); assert.strictEqual(v.sequence, 1); assert.strictEqual(v.phase, 'after');
    assert.ok(!JSON.stringify(page).includes('private/')); assert.strictEqual(page.incomplete, false);
  });
  it('pages deterministically, rejects changes during paging and handles timestamp ties', async () => {
    const { state, request } = fixture();
    state.tasks.push({ runId: 'task', workspaceId, sessionId, taskCategory: 'npm', startedAt: 102, outcome: 'unknown' });
    const first = await readUnifiedBlackBoxPage({ ...request, limit: 1 });
    assert.strictEqual(first.rows[0]!.kind, 'history'); assert.ok(first.next);
    const second = await readUnifiedBlackBoxPage({ ...request, limit: 1, cursor: first.next });
    assert.strictEqual(second.rows[0]!.kind, 'task'); assert.ok(second.next);
    state.events.push(event(3));
    await assert.rejects(readUnifiedBlackBoxPage({ ...request, cursor: second.next }), /changed/);
  });
  it('isolates source failures and cancellation, and rejects mismatched workspace sources', async () => {
    const { request } = fixture();
    const page = await readUnifiedBlackBoxPage({ ...request, tasks: { workspaceId, runs: async () => { throw new Error('corrupt'); } } });
    assert.deepStrictEqual(page.unavailable, ['tasks']); assert.strictEqual(page.incomplete, true);
    assert.strictEqual(page.rows.length, 2);
    await assert.rejects(readUnifiedBlackBoxPage({ ...request, isCancelled: () => true }), /cancelled/);
    await assert.rejects(readUnifiedBlackBoxPage({ ...request, agents: { ...request.agents, workspaceId: 'b'.repeat(64) } }), /different workspaces/);
    await assert.rejects(readUnifiedBlackBoxPage({ ...request, sessionId: 'missing' }), /unavailable/);
  });
  it('bounds the history scan and marks omitted older records', async () => {
    const { request } = fixture(Array.from({ length: UNIFIED_BLACK_BOX_MAX_HISTORY + 2 }, (_, i) => event(i + 1)));
    const page = await readUnifiedBlackBoxPage({ ...request, limit: 10 });
    assert.strictEqual(page.rows.length, 10); assert.strictEqual(page.incomplete, true); assert.ok(page.next);
    assert.strictEqual(page.rows[0]!.kind, 'history');
  });
});
