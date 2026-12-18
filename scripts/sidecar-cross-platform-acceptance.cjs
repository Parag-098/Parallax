// Run on Windows after `npm run compile-tests`. Uses the existing Ubuntu
// VS Code Server Node runtime and disposable NTFS/ext4 directories only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { HistoryStore } = require('../out/src/core/store.js');
const { VerificationStore, createVerificationState } = require('../out/src/core/verification.js');
const { DevelopmentMemoryStore } = require('../out/src/core/developmentMemory.js');
const { TerminalActivityStore } = require('../out/src/core/terminalActivity.js');
const { DebugActivityStore } = require('../out/src/core/debugActivity.js');
const { GenericAgentReportStore } = require('../out/src/core/genericAgentReports.js');

const workspace = createHash('sha256').update('isolated cross-platform sidecars').digest('hex');
const hash = value => createHash('sha256').update(value).digest('hex');
const cli = path.resolve(__dirname, '../out/src/historyArchive.js');
const include = 'verification,verification-evidence,memory,activity-evidence,generic-agent-reports';
const run = (command, args) => execFileSync(command, args, {
  encoding: 'utf8', timeout: 120000, maxBuffer: 16 * 1024 * 1024, windowsHide: true,
  stdio: ['ignore', 'pipe', 'pipe'],
}).trim();
const invoke = (operation, store, policy, extra = []) => JSON.parse(run(process.execPath, [
  cli, operation, '--store', store, '--workspace', workspace, '--policy', policy, ...extra,
]));

async function inventory(directory) {
  const history = new HistoryStore(directory, workspace, true);
  const sessions = (await history.sessionsPage(100)).items;
  assert.equal(sessions.length, 1);
  const session = sessions[0];
  const events = await history.eventsBetween(session.id, 0, 4, 10);
  assert.equal(events.length, 4);
  const baseline = await history.getSnapshotAt(session.id, 2, 1024 * 1024, 100);
  assert.ok(baseline);
  const contents = {};
  for (const ref of new Set([...Object.values(baseline.snapshot.files), ...events.flatMap(e => [e.contentHash, e.previousHash].filter(Boolean))]))
    contents[ref] = await history.getContent(ref);
  const verification = new VerificationStore(path.join(directory, 'verification'), workspace);
  const notes = await new DevelopmentMemoryStore(directory, workspace).list();
  const terminals = await new TerminalActivityStore(path.join(directory, 'black-box'), workspace).entries();
  const debug = await new DebugActivityStore(path.join(directory, 'black-box'), workspace).observations();
  const genericReports = await new GenericAgentReportStore(directory, workspace).entries();
  assert.equal(notes.unavailable, 0);
  const result = {
    session, events, baseline: baseline.snapshot, contents,
    verification: await verification.entries(), links: await verification.historyLinks(),
    evidence: await verification.evidenceRecords(), terminals, debug, genericReports,
    notes: notes.notes.sort((a, b) => a.id.localeCompare(b.id)),
  };
  assert.equal(result.verification.length, 2);
  assert.equal(result.links.length, 2);
  assert.equal(result.evidence.length, 1);
  assert.equal(result.notes.length, 4);
  assert.equal(terminals.length, 2);
  assert.equal(debug.length, 2);
  assert.equal(genericReports.length, 1);
  assert.ok(Object.values(contents).includes('export const café = "初";\r\n'));
  assert.ok(Object.values(contents).includes('export const café = "次";\n'));
  return hash(JSON.stringify(result));
}

async function seed(root) {
  const store = path.join(root, 'source');
  await fsp.mkdir(store);
  const policy = { excludePatterns: ['private/**'], rootPrefixes: [] };
  await fsp.writeFile(path.join(root, 'policy.json'), JSON.stringify(policy));
  await fsp.writeFile(path.join(root, 'strict.json'), JSON.stringify({ ...policy, excludePatterns: ['src/**'] }));
  const history = new HistoryStore(store, workspace);
  let session, eventId, initial, changed;
  await history.acquireWriterLease();
  try {
    session = await history.startSession();
    initial = await history.storeContent('export const café = "初";\r\n');
    changed = await history.storeContent('export const café = "次";\n');
    const append = async (sequence, kind, extra = {}) => {
      const id = randomUUID();
      await history.append({ schemaVersion: 1, workspaceId: workspace, sessionId: session.id,
        id, sequence, timestamp: Date.now(), kind, ...extra }, 100);
      return id;
    };
    await append(1, 'session-start');
    await append(2, 'workspace-baseline', { metadata: { files: '1', complete: 'true' } });
    await history.snapshot(session.id, 2, { 'src/naïve.ts': initial }, true);
    eventId = await append(3, 'modify', { path: 'src/naïve.ts', previousHash: initial, contentHash: changed });
    await append(4, 'session-end');
    await history.endSession(session);
  } finally { await history.releaseWriterLease(); }
  const verification = new VerificationStore(path.join(store, 'verification'), workspace);
  const runId = randomUUID(), state = createVerificationState({ 'src/naïve.ts': changed }, true, 0);
  await verification.append({ schemaVersion: 1, kind: 'started', runId, workspaceId: workspace,
    sessionId: session.id, profileId: 'unit', startedAt: 10, before: state });
  await verification.append({ schemaVersion: 1, kind: 'completed', runId, workspaceId: workspace,
    profileId: 'unit', endedAt: 20, durationMs: 10, result: 'passed', exitCode: 0, after: state, stateRelation: 'exact' });
  for (const phase of ['before', 'after']) await verification.appendHistoryLink({
    schemaVersion: 1, kind: 'endpoint-link', workspaceId: workspace, runId, phase,
    sessionId: session.id, sequence: 3, rootCount: 1, fingerprint: state.fingerprint, linkedAt: 20,
  });
  await verification.appendEvidence({ schemaVersion: 1, runId, workspaceId: workspace,
    environment: { basis: 'extension-host', before: hash('host'), after: hash('host') },
    tests: { basis: 'configured-jest-json', complete: true, cases: [{ id: hash('test'), status: 'passed' }] },
    mutations: { basis: 'vscode-file-events', coverage: 'observed-only', fileEvents: 1, documentChanges: 0 } });
  const memory = new DevelopmentMemoryStore(store, workspace);
  await memory.add('Reviewed verification', { kind: 'verification', runId }, async () => true, 'decision',
    { rationale: 'Review the result', alternatives: 'Repeat later', consequences: 'Keep the evidence' });
  await memory.add('Reviewed file change', { kind: 'event', sessionId: session.id, sequence: 3, eventId,
    file: { path: 'src/naïve.ts', contentHash: changed } }, async () => true);
  const terminal = new TerminalActivityStore(path.join(store, 'black-box'), workspace);
  const terminalId = randomUUID(), debugId = randomUUID(), debugStart = randomUUID(), debugEnd = randomUUID();
  await terminal.append({ schemaVersion: 1, kind: 'started', workspaceId: workspace,
    sessionId: session.id, runId: terminalId, startedAt: session.startedAt });
  await terminal.append({ schemaVersion: 1, kind: 'completed', workspaceId: workspace,
    runId: terminalId, endedAt: session.startedAt + 1, exitCode: 0 });
  const debug = new DebugActivityStore(path.join(store, 'black-box'), workspace);
  for (const [phase, observationId, observedAt] of [['started', debugStart, session.startedAt],
    ['terminated', debugEnd, session.startedAt + 1]]) {
    await debug.append({ schemaVersion: 1, kind: 'boundary', workspaceId: workspace,
      sessionId: session.id, runId: debugId, observationId, phase, observedAt });
  }
  await memory.add('Reviewed terminal', { kind: 'terminal', runId: terminalId, sessionId: session.id }, async () => true);
  await memory.add('Reviewed debug', { kind: 'debug', runId: debugId, sessionId: session.id,
    observationId: debugEnd }, async () => true);
  await new GenericAgentReportStore(store, workspace).append({
    agent: 'Fixture Agent', taskKey: hash('fixture task'), kind: 'change-reported',
    evidence: { path: 'src/naïve.ts', sessionId: session.id, eventId, sequence: 3 },
  }, async () => true);
  return inventory(store);
}

function exportArchive(store, policy, archive) {
  const preview = invoke('sidecar-export-preview', store, policy, ['--include', include]);
  assert.equal(preview.schemaVersion, 7);
  assert.equal(preview.memory.length, 4);
  assert.equal(preview.terminals.length, 2);
  assert.equal(preview.debug.length, 2);
  assert.equal(preview.verification.links.length, 2);
  assert.equal(preview.verification.evidence.length, 1);
  assert.equal(preview.genericAgentReports.length, 1);
  invoke('sidecar-export', store, policy, ['--include', include, '--output', archive, '--confirm', preview.digest]);
}
function importArchive(anchor, policy, archive, output) {
  const inspected = invoke('sidecar-inspect', anchor, policy, ['--archive', archive]);
  assert.equal(inspected.memory.length, 4);
  const preview = invoke('sidecar-import-preview', anchor, policy, ['--archive', archive, '--output', output]);
  invoke('sidecar-import', anchor, policy, ['--archive', archive, '--output', output, '--confirm', preview.confirmation]);
  assert.equal(fs.existsSync(path.join(output, '.parallax-history-import-incomplete')), false);
}
function deny(operation, store, policy, extra) {
  assert.throws(() => invoke(operation, store, policy, extra), /Command failed/);
}

function orchestrate() {
  assert.equal(process.platform, 'win32', 'Run the orchestrator on Windows');
  const wsl = (...args) => run('wsl.exe', ['-d', 'Ubuntu', '--', ...args]);
  const toLinux = p => wsl('wslpath', '-u', p.replaceAll('\\', '/'));
  const home = wsl('printenv', 'HOME');
  assert.match(home, /^\/home\/[a-zA-Z0-9_-]+$/);
  const candidates = wsl('find', home + '/.vscode-server/bin', '-mindepth', '2', '-maxdepth', '2', '-type', 'f', '-name', 'node').split('\n');
  const runtimes = candidates.map(file => ({ file, version: wsl(file, '--version') }))
    .filter(runtime => /^v\d+\.\d+\.\d+$/.test(runtime.version) && Number(runtime.version.split('.')[0].slice(1)) >= 22)
    .sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }) || a.file.localeCompare(b.file));
  assert.ok(runtimes.length, 'An installed VS Code Server Node 22+ runtime is required');
  const linuxNode = runtimes[0].file, linuxScript = toLinux(__filename);
  assert.equal(wsl('findmnt', '-n', '-o', 'FSTYPE', '-T', home), 'ext4');
  const temp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'parallax-sidecar-cross-'));
  let linuxRoot;
  try {
    const drive = /^[A-Za-z]:/.exec(temp)?.[0][0];
    assert.ok(drive);
    const fsType = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "(Get-Volume -DriveLetter '" + drive + "').FileSystem"]);
    assert.equal(fsType, 'NTFS');
    linuxRoot = wsl('mktemp', '-d', home + '/parallax-sidecar-cross.XXXXXXXX');
    assert.match(linuxRoot, new RegExp('^' + home + '/parallax-sidecar-cross\\.[A-Za-z0-9]{8}$'));
    const win = (mode, ...args) => run(process.execPath, [__filename, mode, ...args]);
    const linux = (mode, ...args) => wsl(linuxNode, linuxScript, mode, ...args);
    const wn = toLinux(temp);
    const wp = name => path.join(temp, name);
    const lp = name => linuxRoot + '/' + name;
    const copy = (from, to) => wsl('cp', '--', from, to);
    const winDigest = win('seed', temp);
    const linuxDigest = linux('seed', linuxRoot);
    // Windows-authored history, then Linux-authored re-export back to Windows.
    win('export', wp('source'), wp('policy.json'), wp('win.bundle'));
    copy(wn + '/win.bundle', lp('from-win.bundle'));
    linux('import', lp('source'), lp('policy.json'), lp('from-win.bundle'), lp('received-win'));
    assert.equal(linux('verify', lp('received-win')), winDigest);
    linux('export', lp('received-win'), lp('policy.json'), lp('return-win.bundle'));
    copy(lp('return-win.bundle'), wn + '/return-win.bundle');
    win('import', wp('source'), wp('policy.json'), wp('return-win.bundle'), wp('returned-win'));
    assert.equal(win('verify', wp('returned-win')), winDigest);
    // Linux-authored history, then Windows-authored re-export back to Linux.
    linux('export', lp('source'), lp('policy.json'), lp('linux.bundle'));
    copy(lp('linux.bundle'), wn + '/from-linux.bundle');
    win('import', wp('source'), wp('policy.json'), wp('from-linux.bundle'), wp('received-linux'));
    assert.equal(win('verify', wp('received-linux')), linuxDigest);
    win('export', wp('received-linux'), wp('policy.json'), wp('return-linux.bundle'));
    copy(wn + '/return-linux.bundle', lp('return-linux.bundle'));
    linux('import', lp('source'), lp('policy.json'), lp('return-linux.bundle'), lp('returned-linux'));
    assert.equal(linux('verify', lp('returned-linux')), linuxDigest);
    console.log(JSON.stringify({ windowsFilesystem: fsType, linuxFilesystem: 'ext4',
      windowsNode: process.version, linuxNode: wsl(linuxNode, '--version'),
      directions: 2, imports: 4, exactRecordChecks: 4, policyRejections: 6, result: 'passed' }));
  } finally {
    if (linuxRoot && new RegExp('^' + home + '/parallax-sidecar-cross\\.[A-Za-z0-9]{8}$').test(linuxRoot))
      wsl('rm', '-rf', '--', linuxRoot);
    assert.equal(path.dirname(temp), fs.realpathSync(os.tmpdir()));
    assert.match(path.basename(temp), /^parallax-sidecar-cross-[A-Za-z0-9]+$/);
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

async function main() {
  const [mode, ...args] = process.argv.slice(2);
  if (!mode) return orchestrate();
  if (mode === 'seed') return console.log(await seed(args[0]));
  if (mode === 'verify') return console.log(await inventory(args[0]));
  if (mode === 'export') {
    exportArchive(...args);
    deny('sidecar-export-preview', args[0], path.join(path.dirname(args[1]), 'strict.json'), ['--include', include]);
    return;
  }
  if (mode === 'import') {
    deny('sidecar-inspect', args[0], path.join(path.dirname(args[1]), 'strict.json'), ['--archive', args[2]]);
    importArchive(...args);
    return;
  }
  throw new Error('Invalid mode');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
