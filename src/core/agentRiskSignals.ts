import { HistoryEvent } from './model';
import { assertSafeRestorePath } from './pathSafety';
import { isTestPath, MAX_RISK_EVIDENCE_PER_SIGNAL, RiskEvidence } from './riskAnalysis';
import { compileSafeGlob, GlobBudget } from './safeGlob';
import { TaskActivitySummary } from './taskActivity';
import { validateVerificationHistoryLink, VerificationHistoryLink, VerificationRunSummary } from './verification';

export interface AgentRiskPolicy {
  /** Explicit user expectations, applied to every linked task in this session. */
  expectedPathGlobs: readonly string[];
  /** IDs of verification profiles the user identifies as test runs. */
  testProfileIds: readonly string[];
  /** Explicit profiles used for repair verification. */
  repairProfileIds?: readonly string[];
  repeatedFailureSeverity?: 'off' | 'info' | 'warning' | 'high';
}

export interface AgentRiskCoverage {
  /** False when the corresponding bounded read was unavailable or truncated. */
  events: boolean;
  tasks: boolean;
  verification: boolean;
}

export interface AgentRiskSignal {
  ruleId: 'task-scope' | 'test-removal' | 'test-execution-not-observed' | 'repeated-verification-failure';
  severity: 'warning' | 'info' | 'high';
  title: string;
  summary: string;
  evidence: (RiskEvidence & { taskRunIds?: string[] })[];
  evidenceCount: number;
  evidenceTruncated: boolean;
  taskRunIds: string[];
  verificationRunIds?: string[];
}

export interface AgentRiskReview {
  signals: AgentRiskSignal[];
  scope: 'not-configured' | 'observed' | 'none-observed' | 'unknown';
  testExecution: 'not-configured' | 'no-removal-observed' | 'observed' | 'not-observed' | 'unknown';
  verificationRunIds: string[];
  coverage: AgentRiskCoverage;
}

export interface AgentRiskInput {
  workspaceId: string;
  sessionId: string;
  events: readonly HistoryEvent[];
  tasks: readonly TaskActivitySummary[];
  verificationRuns: readonly VerificationRunSummary[];
  verificationLinks: readonly VerificationHistoryLink[];
  policy: AgentRiskPolicy;
  coverage: AgentRiskCoverage;
  isPathVisible: (path: string) => boolean;
}

const HASH = /^[a-f0-9]{64}$/;
const ID = /^[\w-]{1,128}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PROFILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const FILE_KINDS = new Set(['create', 'modify', 'delete', 'rename', 'save']);
const validTime = (value: number): boolean => Number.isSafeInteger(value) && value >= 0 && value <= 8_640_000_000_000_000;
function safeEventPath(value: unknown): asserts value is string {
  if (typeof value !== 'string' || value.length > 4096 || /[\u0000-\u001f\u007f\u2028\u2029]/.test(value))
    throw new Error('Invalid agent risk path');
  assertSafeRestorePath(value);
}

/** Validate explicit policy instead of silently widening an invalid scope. */
export function validateAgentRiskPolicy(policy: AgentRiskPolicy): void {
  if (!policy || !Array.isArray(policy.expectedPathGlobs) || policy.expectedPathGlobs.length > 64 ||
    !Array.isArray(policy.testProfileIds) || policy.testProfileIds.length > 50) throw new Error('Invalid agent risk policy');
  if (policy.repairProfileIds !== undefined && (!Array.isArray(policy.repairProfileIds) ||
    policy.repairProfileIds.length > 50 || policy.repairProfileIds.some(id => typeof id !== 'string' || !PROFILE.test(id)) ||
    new Set(policy.repairProfileIds).size !== policy.repairProfileIds.length)) throw new Error('Invalid repair profile policy');
  if (policy.repeatedFailureSeverity !== undefined && !['off', 'info', 'warning', 'high'].includes(policy.repeatedFailureSeverity))
    throw new Error('Invalid repeated failure severity');
  for (const glob of policy.expectedPathGlobs) {
    if (typeof glob !== 'string' || !glob || glob.length > 256 || /[\\:\u0000-\u001f\u007f]/.test(glob))
      throw new Error('Invalid expected path pattern');
    // Wildcards are permitted in patterns, but the remaining path must be safe.
    assertSafeRestorePath(glob.replace(/[*?]/g, 'x'));
  }
  if (policy.testProfileIds.some(id => typeof id !== 'string' || !PROFILE.test(id)) ||
    new Set(policy.testProfileIds).size !== policy.testProfileIds.length ||
    new Set(policy.expectedPathGlobs).size !== policy.expectedPathGlobs.length) throw new Error('Invalid test profile policy');
}

/**
 * Analyze already-read metadata. Task windows provide temporal context only.
 * No source text, command arguments, or agent attribution is used.
 */
export function analyzeAgentRiskSignals(input: AgentRiskInput): AgentRiskReview {
  if (!input || typeof input.workspaceId !== 'string' || !HASH.test(input.workspaceId) ||
    typeof input.sessionId !== 'string' || !ID.test(input.sessionId) ||
    !Array.isArray(input.events) || input.events.length > 2000 ||
    !Array.isArray(input.tasks) || input.tasks.length > 1000 ||
    !Array.isArray(input.verificationRuns) || input.verificationRuns.length > 2500 ||
    !Array.isArray(input.verificationLinks) || input.verificationLinks.length > 5000 ||
    !input.coverage || ['events', 'tasks', 'verification'].some(key => typeof input.coverage[key as keyof AgentRiskCoverage] !== 'boolean') ||
    typeof input.isPathVisible !== 'function') throw new Error('Invalid or oversized agent risk context');
  validateAgentRiskPolicy(input.policy);
  const patterns = input.policy.expectedPathGlobs.map(compileSafeGlob);
  const profiles = new Set(input.policy.testProfileIds);
  const ids = new Set<string>(), sequences = new Set<number>();
  const visible: HistoryEvent[] = [];
  for (const event of input.events) {
    if (!event || event.workspaceId !== input.workspaceId || event.sessionId !== input.sessionId ||
      typeof event.id !== 'string' || !ID.test(event.id) || !Number.isSafeInteger(event.sequence) ||
      event.sequence < 0 || !validTime(event.timestamp) || ids.has(event.id) || sequences.has(event.sequence))
      throw new Error('Invalid or duplicate session event');
    ids.add(event.id); sequences.add(event.sequence);
    if (!FILE_KINDS.has(event.kind)) continue;
    safeEventPath(event.path);
    if (event.kind === 'rename') safeEventPath(event.oldPath);
    if (input.isPathVisible(event.path) && (event.kind !== 'rename' || input.isPathVisible(event.oldPath!))) visible.push(event);
  }
  visible.sort((a, b) => a.sequence - b.sequence);

  const taskIds = new Set<string>();
  const tasks = input.tasks.filter(task => {
    if (!task || task.workspaceId !== input.workspaceId || typeof task.runId !== 'string' || !UUID.test(task.runId) || taskIds.has(task.runId) ||
      !validTime(task.startedAt) || task.endedAt !== undefined && (!validTime(task.endedAt) || task.endedAt < task.startedAt))
      throw new Error('Invalid or duplicate task evidence');
    taskIds.add(task.runId);
    return task.sessionId === input.sessionId && task.endedAt !== undefined;
  });

  const runIds = new Set<string>();
  for (const run of input.verificationRuns) {
    if (!run || run.workspaceId !== input.workspaceId || typeof run.runId !== 'string' || !UUID.test(run.runId) || runIds.has(run.runId) ||
      typeof run.profileId !== 'string' || !PROFILE.test(run.profileId) || !validTime(run.startedAt) ||
      run.endedAt !== undefined && (!validTime(run.endedAt) || run.endedAt < run.startedAt))
      throw new Error('Invalid or duplicate verification evidence');
    runIds.add(run.runId);
  }
  const links = new Map<string, Map<'before' | 'after', VerificationHistoryLink>>();
  for (const link of input.verificationLinks) {
    validateVerificationHistoryLink(link);
    if (link.workspaceId !== input.workspaceId) throw new Error('Verification link belongs to another workspace');
    const pair = links.get(link.runId) ?? new Map<'before' | 'after', VerificationHistoryLink>();
    if (pair.has(link.phase)) throw new Error('Duplicate verification endpoint link');
    pair.set(link.phase, link); links.set(link.runId, pair);
  }

  const scopeEvents: HistoryEvent[] = [], removed: HistoryEvent[] = [], scopeTasks = new Set<string>();
  const taskIdsByEvent = new Map<string, string[]>();
  const budget: GlobBudget = { remaining: 5_000_000 };
  for (const event of visible) {
    if (event.kind === 'delete' && isTestPath(event.path) ||
      event.kind === 'rename' && isTestPath(event.oldPath) && !isTestPath(event.path)) removed.push(event);
    if (!patterns.length) continue;
    const windowTasks = tasks.filter(task => task.startedAt <= event.timestamp && task.endedAt! >= event.timestamp);
    if (!windowTasks.length) continue;
    const paths = event.kind === 'rename' ? [event.path!, event.oldPath!] : [event.path!];
    const outside = paths.some(name => !patterns.some(match => {
      const result = match(name, budget);
      if (budget.remaining < 0) throw new Error('Expected path analysis exceeded its work limit');
      return result;
    }));
    if (outside) {
      scopeEvents.push(event);
      for (const task of windowTasks) scopeTasks.add(task.runId);
      taskIdsByEvent.set(event.id, windowTasks.map(task => task.runId).sort().slice(0, MAX_RISK_EVIDENCE_PER_SIGNAL));
    }
  }

  const signals: AgentRiskSignal[] = [];
  function signal(ruleId: AgentRiskSignal['ruleId'], severity: AgentRiskSignal['severity'], title: string,
    summary: string, events: HistoryEvent[], taskRunIds: string[] = []): void {
    const evidence = events.slice(0, MAX_RISK_EVIDENCE_PER_SIGNAL).map(event => ({
      eventId: event.id, sequence: event.sequence, kind: event.kind,
      ...(event.path ? { path: event.path } : {}), ...(event.kind === 'rename' && event.oldPath ? { oldPath: event.oldPath } : {}),
      ...(ruleId === 'task-scope' ? { taskRunIds: taskIdsByEvent.get(event.id) } : {}),
    }));
    signals.push({ ruleId, severity, title, summary, evidence, evidenceCount: events.length,
      evidenceTruncated: evidence.length < events.length,
      taskRunIds: taskRunIds.sort().slice(0, MAX_RISK_EVIDENCE_PER_SIGNAL) });
  }
  if (scopeEvents.length) signal('task-scope', 'warning', 'Paths outside expected task scope',
    'Visible file events outside the configured paths overlap linked task windows. Timing does not establish who made these changes.',
    scopeEvents, [...scopeTasks]);
  if (removed.length) signal('test-removal', 'warning', 'Test-like path removed or renamed',
    'A path matching test conventions was deleted or renamed away. Review the change and relevant verification.',
    removed);

  // A consecutive failure is an observation about a configured profile, not proof of a repair attempt.
  // Require complete coverage and exact linked endpoints. Unknown or overlapping runs break the chain.
  if (input.coverage.verification && input.policy.repeatedFailureSeverity !== 'off') {
    for (const profile of input.policy.repairProfileIds ?? []) {
      const runs = input.verificationRuns.filter(run => run.sessionId === input.sessionId && run.profileId === profile)
        .sort((a, b) => a.startedAt - b.startedAt || a.runId.localeCompare(b.runId));
      let failures: VerificationRunSummary[] = [];
      let occupiedUntil = -1;
      for (let i = 0; i < runs.length; i++) {
        const run = runs[i]!, previous = runs[i - 1], pair = links.get(run.runId);
        const overlaps = run.startedAt <= occupiedUntil;
        occupiedUntil = Math.max(occupiedUntil, run.endedAt ?? Infinity);
        const before = pair?.get('before'), after = pair?.get('after');
        const exact = !!run.after && run.endedAt !== undefined && run.stateRelation === 'exact' &&
          run.before.complete && run.after.complete && run.before.omitted === 0 && run.after.omitted === 0 &&
          !!before && !!after && before.rootCount !== undefined && before.rootCount === after.rootCount &&
          before.sessionId === input.sessionId && after.sessionId === input.sessionId &&
          before.fingerprint === run.before.fingerprint && after.fingerprint === run.after.fingerprint &&
          before.fingerprint === after.fingerprint && before.sequence <= after.sequence;
        if (overlaps || !exact || !run.profileFingerprint || !HASH.test(run.profileFingerprint) || run.status !== 'failed' || run.result !== 'failed') {
          failures = []; continue;
        }
        if (previous && previous.profileFingerprint !== run.profileFingerprint) failures = [];
        failures.push(run);
      }
      if (failures.length >= 3) {
          signals.push({ ruleId: 'repeated-verification-failure', severity: input.policy.repeatedFailureSeverity ?? 'warning',
            title: 'Repeated verification failures',
            summary: 'Three consecutive linked runs of the configured profile failed. The records do not establish who attempted a repair.',
            evidence: [], evidenceCount: 3, evidenceTruncated: false, taskRunIds: [],
            verificationRunIds: failures.slice(-3).map(item => item.runId) });
      }
    }
  }

  const result: AgentRiskReview = { signals, scope: !patterns.length ? 'not-configured' :
    scopeEvents.length ? 'observed' : input.coverage.events && input.coverage.tasks &&
      !input.tasks.some(task => task.sessionId === input.sessionId && task.endedAt === undefined) ? 'none-observed' : 'unknown',
    testExecution: !profiles.size ? 'not-configured' : 'no-removal-observed', verificationRunIds: [],
    coverage: { ...input.coverage } };
  if (!profiles.size || !removed.length) {
    if (profiles.size && !input.coverage.events) result.testExecution = 'unknown';
    return result;
  }
  const latest = removed[removed.length - 1]!;
  const latestTime = removed.reduce((time, event) => Math.max(time, event.timestamp), 0);
  let ambiguous = false;
  const observed: string[] = [];
  for (const run of input.verificationRuns) {
    if (run.sessionId !== input.sessionId || !profiles.has(run.profileId) || run.startedAt < latestTime) continue;
    const pair = links.get(run.runId), before = pair?.get('before'), after = pair?.get('after');
    if (!run.after || run.endedAt === undefined || run.stateRelation !== 'exact' ||
      !(run.status === 'passed-same-endpoints' && run.result === 'passed' || run.status === 'failed' && run.result === 'failed') ||
      !run.before.complete || !run.after.complete || run.before.omitted !== 0 || run.after.omitted !== 0 ||
      !before || !after || before.rootCount === undefined || before.rootCount !== after.rootCount ||
      before.sessionId !== input.sessionId || after.sessionId !== input.sessionId ||
      before.fingerprint !== run.before.fingerprint || after.fingerprint !== run.after.fingerprint ||
      before.fingerprint !== after.fingerprint || before.sequence > after.sequence) {
      ambiguous = true; continue;
    }
    if (before.sequence >= latest.sequence) observed.push(run.runId);
    else ambiguous = true;
  }
  result.verificationRunIds = observed.sort().slice(0, MAX_RISK_EVIDENCE_PER_SIGNAL);
  result.testExecution = observed.length ? 'observed' :
    ambiguous || !input.coverage.events || !input.coverage.verification ? 'unknown' : 'not-observed';
  if (result.testExecution === 'not-observed') signal('test-execution-not-observed', 'info',
    'No linked test verification observed after removal',
    'The inspected records contain no linked run of a configured test profile after the latest test-path removal. Tests may have run outside these records.',
    removed);
  return result;
}
