import * as assert from 'assert';
import { randomUUID } from 'crypto';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { analyzeAgentRiskSignals, AgentRiskInput, validateAgentRiskPolicy } from '../src/core/agentRiskSignals';
import { HistoryEvent } from '../src/core/model';
import { TaskActivityStore, TaskActivitySummary } from '../src/core/taskActivity';
import { createVerificationState, VerificationHistoryLink, VerificationRunSummary, VerificationStore } from '../src/core/verification';

describe('bounded agent risk signals', () => {
  const workspaceId = 'a'.repeat(64), sessionId = randomUUID();
  function event(sequence: number, kind: HistoryEvent['kind'], path: string, timestamp = 150, oldPath?: string): HistoryEvent {
    return { schemaVersion: 1, id: randomUUID(), workspaceId, sessionId, sequence, timestamp, kind, path,
      ...(oldPath ? { oldPath } : {}) };
  }
  function task(startedAt = 100, endedAt: number | undefined = 200): TaskActivitySummary {
    return { runId: randomUUID(), workspaceId, sessionId, taskCategory: 'npm', startedAt,
      ...(endedAt === undefined ? {} : { endedAt }), outcome: endedAt === undefined ? 'incomplete' : 'passed' };
  }
  function fixture(): AgentRiskInput {
    return { workspaceId, sessionId, events: [], tasks: [], verificationRuns: [], verificationLinks: [],
      policy: { expectedPathGlobs: ['src/**', 'test/**'], testProfileIds: ['unit-tests'] },
      coverage: { events: true, tasks: true, verification: true }, isPathVisible: () => true };
  }
  function verification(result: 'passed' | 'failed', sequence = 3): {
    run: VerificationRunSummary; links: VerificationHistoryLink[];
  } {
    const runId = randomUUID(), state = createVerificationState({ 'src/a.ts': 'b'.repeat(64) }, true, 0);
    const run: VerificationRunSummary = { runId, workspaceId, sessionId, profileId: 'unit-tests',
      startedAt: 220, endedAt: 230, durationMs: 10, result, before: state, after: state, stateRelation: 'exact',
      status: result === 'passed' ? 'passed-same-endpoints' : 'failed' };
    const link: VerificationHistoryLink = { schemaVersion: 1, kind: 'endpoint-link', runId, workspaceId,
      sessionId, sequence, rootCount: 1, fingerprint: state.fingerprint, linkedAt: 230, phase: 'before' };
    return { run, links: [link, { ...link, phase: 'after' }] };
  }
  it('reports only visible paths outside scope during linked completed task windows', () => {
    const input = fixture(), first = task(), second = task(140, 180);
    input.tasks = [first, second, { ...task(), sessionId: randomUUID() }];
    input.events = [event(1, 'modify', 'src/a.ts'), event(2, 'modify', 'docs/a.md'),
      event(3, 'modify', 'private/hidden'), event(4, 'modify', 'docs/later.md', 250),
      event(5, 'rename', 'docs/moved.md', 150, 'private/original')];
    input.isPathVisible = name => !name.startsWith('private/');
    const result = analyzeAgentRiskSignals(input);
    const scope = result.signals.find(signal => signal.ruleId === 'task-scope')!;
    assert.equal(result.scope, 'observed');
    assert.equal(scope.evidenceCount, 1);
    assert.deepEqual(scope.evidence.map(row => row.path), ['docs/a.md']);
    assert.deepEqual(scope.taskRunIds.sort(), [first.runId, second.runId].sort());
    assert.match(scope.summary, /does not establish/);
  });
  it('detects test deletions and rename-away using the existing path convention', () => {
    const input = fixture();
    input.events = [event(1, 'delete', 'test/a.test.ts'), event(2, 'rename', 'src/a.ts', 150, 'test/b.ts'),
      event(3, 'rename', 'test/c.ts', 150, 'test/d.ts'), event(4, 'delete', 'src/a.ts')];
    const result = analyzeAgentRiskSignals(input);
    assert.equal(result.testExecution, 'not-observed');
    assert.equal(result.signals.find(signal => signal.ruleId === 'test-removal')!.evidenceCount, 2);
    assert.ok(result.signals.some(signal => signal.ruleId === 'test-execution-not-observed'));
  });
  for (const outcome of ['passed', 'failed'] as const) {
    it('accepts linked ' + outcome + ' verification as execution evidence', () => {
      const input = fixture(), { run, links } = verification(outcome);
      input.events = [event(2, 'delete', 'tests/a.ts')];
      input.verificationRuns = [run]; input.verificationLinks = links;
      const result = analyzeAgentRiskSignals(input);
      assert.equal(result.testExecution, 'observed');
      assert.deepEqual(result.verificationRunIds, [run.runId]);
      assert.ok(!result.signals.some(signal => signal.ruleId === 'test-execution-not-observed'));
    });
  }
  it('reports unknown for incomplete, missing, mismatched, or truncated evidence', () => {
    const input = fixture(), { run, links } = verification('passed');
    input.events = [event(2, 'delete', 'tests/a.ts')];
    input.verificationRuns = [run];
    assert.equal(analyzeAgentRiskSignals(input).testExecution, 'unknown');
    input.verificationLinks = [links[0]!, { ...links[1]!, fingerprint: 'c'.repeat(64) }];
    assert.equal(analyzeAgentRiskSignals(input).testExecution, 'unknown');
    input.verificationRuns = []; input.verificationLinks = []; input.coverage.verification = false;
    assert.equal(analyzeAgentRiskSignals(input).testExecution, 'unknown');
    input.events = []; input.coverage.events = false;
    assert.equal(analyzeAgentRiskSignals(input).testExecution, 'unknown');
    input.coverage.events = true; input.tasks = [{ ...task(), endedAt: undefined, outcome: 'incomplete' }];
    assert.equal(analyzeAgentRiskSignals(input).scope, 'unknown');
  });
  it('does not treat other sessions, profiles, earlier runs or stale endpoint sequences as execution', () => {
    const input = fixture(), { run, links } = verification('passed', 1);
    input.events = [event(2, 'delete', 'tests/a.ts')];
    input.verificationRuns = [{ ...run, sessionId: randomUUID() }]; input.verificationLinks = links;
    assert.equal(analyzeAgentRiskSignals(input).testExecution, 'not-observed');
    input.verificationRuns = [{ ...run, profileId: 'other' }];
    assert.equal(analyzeAgentRiskSignals(input).testExecution, 'not-observed');
    input.verificationRuns = [{ ...run, startedAt: 100 }];
    assert.equal(analyzeAgentRiskSignals(input).testExecution, 'not-observed');
    input.verificationRuns = [run];
    assert.equal(analyzeAgentRiskSignals(input).testExecution, 'unknown');
  });
  it('caps evidence while preserving counts and omits content and excluded rename endpoints', () => {
    const input = fixture();
    input.events = Array.from({ length: 25 }, (_, i) => ({ ...event(i + 1, 'delete', 'test/' + i + '.ts'), contentHash: 'd'.repeat(64) }));
    const signal = analyzeAgentRiskSignals(input).signals.find(row => row.ruleId === 'test-removal')!;
    assert.equal(signal.evidenceCount, 25); assert.equal(signal.evidence.length, 20);
    assert.equal(signal.evidenceTruncated, true);
    assert.ok(!JSON.stringify(signal).includes('d'.repeat(64)));
  });
  it('rejects unsafe policies, malformed paths, duplicate identities and oversized inputs', () => {
    for (const glob of ['../src/**', '/src/**', 'src\\**', 'C:/src/**', 'src//**'])
      assert.throws(() => validateAgentRiskPolicy({ expectedPathGlobs: [glob], testProfileIds: [] }));
    assert.throws(() => validateAgentRiskPolicy({ expectedPathGlobs: [], testProfileIds: ['bad id'] }));
    const input = fixture(), a = event(1, 'modify', '../private');
    input.events = [a]; assert.throws(() => analyzeAgentRiskSignals(input));
    const b = event(1, 'modify', 'src/a.ts');
    input.events = [b, { ...b, sequence: 2 }]; assert.throws(() => analyzeAgentRiskSignals(input));
    input.events = Array.from({ length: 2001 }, () => b); assert.throws(() => analyzeAgentRiskSignals(input));
    input.events = []; input.verificationLinks = [verification('passed').links[0]!, verification('passed').links[0]!];
    input.verificationLinks = [...input.verificationLinks, input.verificationLinks[0]!];
    assert.throws(() => analyzeAgentRiskSignals(input));
  });
  it('leaves unconfigured checks explicit', () => {
    const input = fixture(); input.policy = { expectedPathGlobs: [], testProfileIds: [] };
    input.events = [event(1, 'delete', 'tests/a.ts')];
    const result = analyzeAgentRiskSignals(input);
    assert.equal(result.scope, 'not-configured'); assert.equal(result.testExecution, 'not-configured');
    assert.deepEqual(result.signals.map(signal => signal.ruleId), ['test-removal']);
  });
  it('joins actual task and verification sidecars without command metadata', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-agent-risk-'));
    try {
      const tasks = new TaskActivityStore(path.join(root, 'tasks'), workspaceId);
      const checks = new VerificationStore(path.join(root, 'verification'), workspaceId);
      const taskRunId = randomUUID();
      await tasks.append({ schemaVersion: 1, kind: 'started', runId: taskRunId, workspaceId, sessionId,
        taskCategory: 'npm', startedAt: 100 });
      await tasks.append({ schemaVersion: 1, kind: 'completed', runId: taskRunId, workspaceId,
        endedAt: 200, durationMs: 100, outcome: 'passed', exitCode: 0 });
      const { run, links } = verification('failed');
      await checks.append({ schemaVersion: 1, kind: 'started', runId: run.runId, workspaceId, sessionId,
        profileId: run.profileId, startedAt: run.startedAt, before: run.before });
      await checks.append({ schemaVersion: 1, kind: 'completed', runId: run.runId, workspaceId,
        profileId: run.profileId, endedAt: run.endedAt!, durationMs: 10, result: 'failed',
        exitCode: 1, after: run.after!, stateRelation: 'exact' });
      for (const link of links) await checks.appendHistoryLink(link);
      const input = fixture();
      input.events = [event(1, 'modify', 'docs/notes.md'), event(2, 'delete', 'test/a.ts')];
      input.tasks = await tasks.runs();
      input.verificationRuns = await checks.runs();
      input.verificationLinks = await checks.historyLinks();
      const result = analyzeAgentRiskSignals(input);
      assert.equal(result.scope, 'observed'); assert.equal(result.testExecution, 'observed');
      assert.deepEqual(result.verificationRunIds, [run.runId]);
      assert.deepEqual(result.signals.find(signal => signal.ruleId === 'task-scope')!.evidence[0]!.taskRunIds, [taskRunId]);
    } finally { await fs.rm(root, { recursive: true, force: true }); }
  });
  it('reports only a current streak of three exact configured repair-profile failures', () => {
    const input = fixture();
    input.policy = { ...input.policy, repairProfileIds: ['unit-tests'], repeatedFailureSeverity: 'high' };
    const attempts = Array.from({ length: 4 }, (_, index) => {
      const item = verification(index === 3 ? 'passed' : 'failed', index + 1);
      item.run.profileFingerprint = 'c'.repeat(64);
      item.run.startedAt = 300 + index * 100;
      item.run.endedAt = item.run.startedAt + 10;
      return item;
    });
    input.verificationRuns = attempts.slice(0, 3).map(item => item.run);
    input.verificationLinks = attempts.slice(0, 3).flatMap(item => item.links);
    const signal = analyzeAgentRiskSignals(input).signals.find(item => item.ruleId === 'repeated-verification-failure')!;
    assert.equal(signal.severity, 'high');
    assert.deepEqual(signal.verificationRunIds, attempts.slice(0, 3).map(item => item.run.runId));
    input.verificationRuns = attempts.map(item => item.run);
    input.verificationLinks = attempts.flatMap(item => item.links);
    assert.ok(!analyzeAgentRiskSignals(input).signals.some(item => item.ruleId === 'repeated-verification-failure'));
    input.verificationRuns = attempts.slice(0, 3).map(item => item.run);
    input.coverage.verification = false;
    assert.ok(!analyzeAgentRiskSignals(input).signals.some(item => item.ruleId === 'repeated-verification-failure'));
    input.coverage.verification = true;
    attempts[1]!.run.profileFingerprint = 'd'.repeat(64);
    assert.ok(!analyzeAgentRiskSignals(input).signals.some(item => item.ruleId === 'repeated-verification-failure'));
    attempts[1]!.run.profileFingerprint = 'c'.repeat(64);
    attempts[1]!.run.stateRelation = 'spanned';
    assert.ok(!analyzeAgentRiskSignals(input).signals.some(item => item.ruleId === 'repeated-verification-failure'));
    attempts[1]!.run.stateRelation = 'exact';
    attempts[0]!.run.endedAt = 1000;
    assert.ok(!analyzeAgentRiskSignals(input).signals.some(item => item.ruleId === 'repeated-verification-failure'));
    attempts[0]!.run.endedAt = attempts[0]!.run.startedAt + 10;
    input.verificationLinks = attempts.slice(0, 3).flatMap(item => item.links).filter(link => link.runId !== attempts[1]!.run.runId);
    assert.ok(!analyzeAgentRiskSignals(input).signals.some(item => item.ruleId === 'repeated-verification-failure'));
  });
});
