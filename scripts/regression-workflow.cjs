// Demonstrates the real history, verification, investigation and recovery APIs.
// Every file is created beneath a fresh temporary directory.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { HistoryStore } = require('../out/core/store');
const { hashContent } = require('../out/core/content');
const { VerificationStore, createVerificationState, verificationStateRelation } = require('../out/core/verification');
const { runVerificationProcess, verificationProfileFingerprint } = require('../out/core/verificationExecution');
const { buildRegressionInvestigation } = require('../out/core/regressionInvestigation');
const { createWorkspaceSelectiveRecoveryPlan, readWorkspaceSelectiveCurrent,
  applyWorkspaceSelectiveRecovery } = require('../out/core/workspaceSelectiveRecovery');
const { RestoreJournalStore } = require('../out/core/restoreJournal');
const { restoreTemporaryPath } = require('../out/core/restore');

const nodeFiles = {
  'src/calculate.cjs': [
    'function calculate(values) {',
    '  const initial = 0;',
    '  return values.reduce((total, value) => total + value, initial);',
    '}',
    '',
    '// The description is maintained separately.',
    '// Its later edit should survive recovery.',
    '',
    'function describe() {',
    "  return 'sum';",
    '}',
    '',
    'module.exports = { calculate, describe };',
    '',
  ].join('\n'),
  'src/format.cjs': "function format(value) {\n  return 'TOTAL ' + value;\n}\nmodule.exports = { format };\n",
  'test/regression.test.cjs': [
    "const test = require('node:test');",
    "const assert = require('node:assert/strict');",
    "const { calculate } = require('../src/calculate.cjs');",
    "const { format } = require('../src/format.cjs');",
    "test('total is formatted correctly', () => {",
    "  assert.equal(format(calculate([5, 2])), 'TOTAL 7');",
    '});',
    '',
  ].join('\n'),
};
const pythonFiles = {
  'calculate.py': [
    'def calculate(values):',
    '    initial = 0',
    '    return sum(values, initial)',
    '',
    '# The description is maintained separately.',
    '# Its later edit should survive recovery.',
    '',
    'def describe():',
    "    return 'sum'",
    '',
  ].join('\n'),
  'formatting.py': "def format_total(value):\n    return 'TOTAL ' + str(abs(value))\n",
  'notes.py': "def description():\n    return 'original'\n",
  'test_regression.py': [
    'import unittest',
    'from calculate import calculate',
    'from formatting import format_total',
    '',
    'class Regression(unittest.TestCase):',
    '    def test_total(self):',
    "        self.assertEqual(format_total(calculate([5, 2])), 'TOTAL 7')",
    '',
  ].join('\n'),
};

function parseOptions(args) {
  if (!args.length) return { experiment: false };
  if (args.length !== 3 || args[0] !== '--experiment' || args[1] !== '--cgroup' ||
    !args[2].startsWith('/sys/fs/cgroup/') || path.posix.normalize(args[2]) !== args[2])
    throw new Error('Usage: node scripts/regression-workflow.cjs [--experiment --cgroup /sys/fs/cgroup/DELEGATED_GROUP]');
  if (process.platform !== 'linux') throw new Error('The isolated experiment requires Linux');
  return { experiment: true, cgroup: args[2] };
}

async function inventory(root) {
  const files = {};
  async function visit(relative) {
    const directory = path.join(root, ...relative.split('/').filter(Boolean));
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const name = relative ? relative + '/' + entry.name : entry.name;
      if (entry.isDirectory()) await visit(name);
      else if (entry.isFile()) files[name] = hashContent(await fs.readFile(path.join(root, ...name.split('/')), 'utf8'));
      else throw new Error('Unexpected fixture entry: ' + name);
    }
  }
  await visit('');
  return files;
}

async function workflow(root, options) {
  const workspace = path.join(root, 'workspace');
  const storage = path.join(root, 'history');
  await fs.mkdir(workspace);
  const originals = options.experiment ? pythonFiles : nodeFiles;
  const [calculation, formatting] = options.experiment
    ? ['calculate.py', 'formatting.py'] : ['src/calculate.cjs', 'src/format.cjs'];
  const bad = {
    [calculation]: options.experiment
      ? originals[calculation].replace('sum(values, initial)', 'initial - sum(values)')
      : originals[calculation].replace('total + value', 'total - value'),
    [formatting]: options.experiment ? originals[formatting].replace('str(abs(value))', 'str(value)')
      : originals[formatting].replace("'TOTAL '", "'BROKEN '"),
    ...(options.experiment ? { 'notes.py': originals['notes.py'].replace('original', 'improved') } : {}),
  };
  const profile = options.experiment
    ? { id: 'total-test', label: 'Total test', program: '/usr/bin/python3',
      args: ['-m', 'unittest', 'test_regression.Regression.test_total'], cwd: '.', timeoutMs: 15000 }
    : { id: 'total-test', label: 'Total test', program: process.execPath,
      args: ['--test', 'test/regression.test.cjs'], cwd: '.', timeoutMs: 15000 };
  const workspaceId = hashContent('parallax-regression-demo:' + randomUUID());
  const history = new HistoryStore(storage, workspaceId);
  const verification = new VerificationStore(path.join(storage, 'verification'), workspaceId);
  const journal = new RestoreJournalStore(storage, workspaceId);
  const session = await history.startSession();
  let sequence = 0;
  async function event(kind, name, content, previous) {
    const contentHash = content === undefined ? undefined : await history.storeContent(content);
    const previousHash = previous === undefined ? undefined : await history.storeContent(previous);
    await history.append({ schemaVersion: 1, id: randomUUID(), workspaceId, sessionId: session.id,
      sequence: ++sequence, timestamp: Date.now(), kind, ...(name ? { path: name } : {}),
      ...(contentHash ? { contentHash } : {}), ...(previousHash ? { previousHash } : {}) }, 1000);
  }
  async function write(name, text) {
    const destination = path.join(workspace, ...name.split('/'));
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.writeFile(destination, text, 'utf8');
  }
  for (const [name, text] of Object.entries(originals)) {
    await write(name, text);
    await history.storeContent(text);
  }
  await event('session-start');
  await event('workspace-baseline');
  await history.snapshot(session.id, sequence, await inventory(workspace), true);
  await history.checkpoint(session.id,'Working baseline',sequence);
  // Record an explicitly reported task with real checkpoint references.
  const { ManualAgentTaskStore } = require('../out/core/manualAgentTasks');
  const tasks = new ManualAgentTaskStore(storage, workspaceId);
  const verificationResults = [];

  async function verify(expected) {
    const before = createVerificationState(await inventory(workspace), true, 0);
    const endpointSequence = sequence;
    const runId = randomUUID();
    const profileFingerprint = verificationProfileFingerprint(profile);
    assert.ok(profileFingerprint);
    await verification.append({ schemaVersion: 1, kind: 'started', runId, workspaceId,
      sessionId: session.id, profileId: profile.id, profileFingerprint, startedAt: Date.now(), before });
    const priorBytecodeSetting = process.env.PYTHONDONTWRITEBYTECODE;
    if (options.experiment) process.env.PYTHONDONTWRITEBYTECODE = '1';
    let result;
    try {
      result = await runVerificationProcess(profile, workspace,
        { isCancellationRequested: false, onCancellationRequested: () => ({ dispose() {} }) });
    } finally {
      if (options.experiment) {
        if (priorBytecodeSetting === undefined) delete process.env.PYTHONDONTWRITEBYTECODE;
        else process.env.PYTHONDONTWRITEBYTECODE = priorBytecodeSetting;
      }
    }
    const after = createVerificationState(await inventory(workspace), true, 0);
    const relation = verificationStateRelation(before, after);
    await verification.append({ schemaVersion: 1, kind: 'completed', runId, workspaceId, profileId: profile.id,
      endedAt: result.endedAt, durationMs: result.durationMs, result: result.result, exitCode: result.exitCode,
      after, stateRelation: relation });
    assert.equal(result.executionScopeStopped, true, 'verification process scope must stop');
    assert.equal(result.result, expected);
    verificationResults.push(result.result);
    assert.equal(relation, 'exact', 'verification must not change fixture files');
    assert.equal(sequence, endpointSequence);
    const link = { schemaVersion: 1, kind: 'endpoint-link', runId, workspaceId, sessionId: session.id,
      sequence: endpointSequence, rootCount: 1, fingerprint: before.fingerprint, linkedAt: Date.now() };
    await verification.appendHistoryLink({ ...link, phase: 'before' });
    await verification.appendHistoryLink({ ...link, phase: 'after' });
    return runId;
  }

  let passingRunId = await verify('passed');
  if (options.experiment) {
    // A real transient regression is repaired before the later interacting failure.
    // The investigation must use the latest passing endpoint, even when history is non-monotonic.
    const transient = originals[calculation].replace('sum(values, initial)', '0');
    assert.notEqual(transient, originals[calculation]);
    await write(calculation, transient);
    await event('modify', calculation, transient, originals[calculation]);
    await verify('failed');
    await write(calculation, originals[calculation]);
    await event('modify', calculation, originals[calculation], transient);
    passingRunId = await verify('passed');
  }
  const startCheckpoint = await history.checkpoint(session.id, 'Agent task start', sequence);
  const task = await tasks.start('Demo agent', 'Update calculation and formatting', {
    sessionId: session.id, sequence, checkpointId: startCheckpoint.id });
  for (const [name, text] of Object.entries(bad)) {
    assert.notEqual(text, originals[name]);
    await write(name, text);
    await event('modify', name, text, originals[name]);
  }
  const endCheckpoint = await history.checkpoint(session.id, 'Agent task end', sequence);
  const taskEnd = await tasks.finish(task.id, 'completed', {
    sessionId: session.id, sequence, checkpointId: endCheckpoint.id });
  const failingRunId = await verify('failed');
  const investigation = await buildRegressionInvestigation(history, verification, failingRunId, []);
  assert.equal(investigation.passingRunId, passingRunId);
  assert.equal(investigation.profileMatch, 'same');
  assert.deepEqual(investigation.changes.map(change => change.path).sort(),
    [calculation, formatting, ...(options.experiment ? ['notes.py'] : [])].sort());

  let selectedIds = investigation.changes.map(change => change.id);
  let causal;
  if (options.experiment) {
    const { LinuxExperimentProvider } = require('../out/core/linuxExperiment');
    const { describeRegressionExperiment, runRegressionExperiment } = require('../out/core/causalExperiment');
    const provider = new LinuxExperimentProvider({
      helperPath: path.resolve(__dirname, '../resources/linux-experiment.py'), cgroupPath: options.cgroup,
      limits: { diskBytes: 64 * 1024 * 1024, memoryBytes: 512 * 1024 * 1024, tasks: 32,
        timeoutMs: 15000, maxRuns: 32 },
    });
    const target = { testId: profile.args[2], category: 'assertion', profile };
    const budget = { maxCalls: 32, maxDurationMs: 300000 };
    const confirmation = describeRegressionExperiment(investigation, provider, target, budget);
    causal = await runRegressionExperiment(history, verification, investigation, [], provider, target, budget, confirmation);
    assert.equal(causal.cleanup, 'complete', 'isolated experiment cleanup must complete');
    assert.equal(causal.status, 'one-minimal', 'isolated experiment must establish a one-minimal result');
    selectedIds = [...causal.units];
    assert.ok(selectedIds.length);
    assert.deepEqual(investigation.changes.filter(change => selectedIds.includes(change.id)).map(change => change.path).sort(),
      [calculation, formatting].sort(), 'both interacting changes must be supported by the experiments');
  }

  // A later change in the same file is outside the regression endpoints.
  const later = bad[calculation].replace("return 'sum'", "return 'sum with annotation'");
  assert.notEqual(later, bad[calculation]);
  await write(calculation, later);
  await event('modify', calculation, later, bad[calculation]);
  const selected = investigation.changes.filter(change => selectedIds.includes(change.id));
  assert.equal(selected.length, selectedIds.length);
  const inputs = [];
  for (const change of selected) {
    inputs.push({ path: change.path, base: change.afterHash ? await history.getContent(change.afterHash) : undefined,
      desired: change.beforeHash ? await history.getContent(change.beforeHash) : undefined,
      current: await readWorkspaceSelectiveCurrent(workspace, change.path) });
  }
  const plan = await createWorkspaceSelectiveRecoveryPlan(inputs);
  assert.ok(plan.files.every(file => file.status === 'ready' && file.preview), 'all selected changes need a clean preview');
  // The fixture explicitly approves this exact preview. Real users review it in VS Code.
  const transactionId = randomUUID();
  const entries = [];
  for (const file of plan.files) {
    const beforeHash = file.before === undefined ? null : await history.storeContent(file.before);
    const targetHash = file.after === undefined ? null : await history.storeContent(file.after);
    entries.push({ folderUri: pathToFileURL(workspace).href, path: file.path,
      temporaryPath: restoreTemporaryPath(file.path, transactionId), beforeHash, targetHash });
  }
  await journal.write({ transactionId, workspaceId, sessionId: session.id, createdAt: Date.now(), entries });
  assert.ok(await journal.read());
  await applyWorkspaceSelectiveRecovery(workspace, plan, plan.fingerprint, { transactionId });
  for (const file of plan.files) {
    assert.equal(await readWorkspaceSelectiveCurrent(workspace, file.path), file.after);
    await event(file.after === undefined ? 'delete' : file.before === undefined ? 'create' : 'modify',
      file.path, file.after, file.before);
  }
  await journal.clear(transactionId);
  const recoveredRunId = await verify('passed');
  const finalCalculation = await readWorkspaceSelectiveCurrent(workspace, calculation);
  assert.ok(finalCalculation.includes("return 'sum with annotation'"), 'later unrelated edit must survive');
  if (options.experiment) {
    assert.equal(await readWorkspaceSelectiveCurrent(workspace, 'notes.py'), bad['notes.py'],
      'unrelated endpoint improvement must survive');
  }
  await history.endSession(session);
  return { workflow: options.experiment ? 'isolated-causal-regression' : 'regression-investigation',
    verification: verificationResults, observedChanges: investigation.changes.map(change => change.path),
    recoveredFiles: plan.files.map(file => file.path), unrelatedEditPreserved: finalCalculation.includes("return 'sum with annotation'"), journalCleared: !(await journal.read()),
    ...(causal ? { causalStatus: causal.status, experimentCalls: causal.observations.length,
      unrelatedEndpointChangePreserved: true } : {}),
    agentBoundary:{source:'manual task', outcome:taskEnd.outcome, taskId:task.id},runIds: { passingRunId, failingRunId, recoveredRunId } };
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-regression-demo-'));
  try {
    const result = await workflow(root, options);
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}
main().catch(error => { process.stderr.write(String(error.message) + '\n'); process.exitCode = 1; });
