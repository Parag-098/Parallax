// Run only against a newly created temporary fixture.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { HistoryStore } = require('../out/core/store');
const { hashContent } = require('../out/core/content');
const { searchHistoricalSymbol } = require('../out/core/temporalSymbolSearch');
const { reconstructAt } = require('../out/core/reconstruct');
const { restoreWorkspace, planInterruptedWorkspaceRestore, restoreTemporaryPath } = require('../out/core/restore');
const { RestoreJournalStore } = require('../out/core/restoreJournal');
const { VerificationStore, createVerificationState, verificationStateRelation } = require('../out/core/verification');
const { runVerificationProcess } = require('../out/core/verificationExecution');
const { DevelopmentMemoryStore } = require('../out/core/developmentMemory');
const { ExperimentWorkspaceManager } = require('../out/core/experimentWorkspaces');
const { createWorkspaceSelectiveRecoveryPlan, applyWorkspaceSelectiveRecovery } = require('../out/core/workspaceSelectiveRecovery');
const { measureExperimentTextChanges } = require('../out/core/experimentMetrics');
const { TaskActivityStore } = require('../out/core/taskActivity');
const { TerminalActivityStore } = require('../out/core/terminalActivity');
const { DiagnosticActivityStore } = require('../out/core/diagnosticActivity');
const { AgentActivityStore,parseCodexHookEvent } = require('../out/core/agentActivity');
const { readUnifiedBlackBoxPage } = require('../out/core/unifiedBlackBox');
const execute = promisify(execFile);

async function lostCode(root) {
  const workspace = path.join(root, 'workspace'), history = path.join(root, 'history');
  await fs.mkdir(path.join(workspace, 'src'), { recursive: true });
  const store = new HistoryStore(history, hashContent('lost-code fixture'));
  const session = await store.startSession();
  const original = 'export function calculateTotal(items: number[]) {\n  return items.reduce((a, b) => a + b, 0);\n}\n';
  const changed = 'export function calculateTotal() { return 0; }\n';
  for (const [sequence, kind, content] of [[1, 'create', original], [2, 'modify', changed], [3, 'delete', undefined]]) {
    const contentHash = content === undefined ? undefined : await store.storeContent(content);
    await store.append({ schemaVersion: 1, id: 'event-' + sequence, workspaceId: store.workspaceId,
      sessionId: session.id, sequence, timestamp: Date.now(), kind, path: 'src/total.ts', contentHash }, 1000);
  }
  const search = await searchHistoricalSymbol(store, session.id, 'calculateTotal');
  const found = search.results.find(result => result.sequence === 1);
  assert.ok(found, 'original declaration must be found');
  const historicalContent = await reconstructAt(store, session.id, found.sequence, found.path);
  assert.equal(historicalContent, original);
  await restoreWorkspace(workspace, [{ path: found.path, expectedCurrentHash: undefined, historicalContent }]);
  assert.equal(await fs.readFile(path.join(workspace, 'src', 'total.ts'), 'utf8'), original);
  return { demo: 'lost-code', foundSequence: found.sequence, path: found.path, recoveredHash: hashContent(historicalContent) };
}

async function recoverySafety(root) {
  const workspace = path.join(root, 'workspace'), journalRoot = path.join(root, 'journal');
  await fs.mkdir(path.join(workspace, 'src'), { recursive: true });
  const file = path.join(workspace, 'src', 'example.ts'), name = 'src/example.ts';
  const before = 'export const value = 2;\n', target = 'export const value = 1;\n', other = 'export const value = 3;\n';
  await fs.writeFile(file, other);
  await assert.rejects(restoreWorkspace(workspace, [{ path: name, expectedCurrentHash: hashContent(before), historicalContent: target }]), /conflict/i);
  assert.equal(await fs.readFile(file, 'utf8'), other);
  await fs.writeFile(file, before);
  const transactionId = randomUUID(), workspaceId = hashContent('recovery fixture'), journal = new RestoreJournalStore(journalRoot, workspaceId);
  await journal.write({ transactionId, workspaceId, sessionId: 'demo-session', createdAt: Date.now(),
    entries: [{ folderUri: pathToFileURL(workspace).href, path: name, temporaryPath: restoreTemporaryPath(name, transactionId),
      beforeHash: hashContent(before), targetHash: hashContent(target) }] });
  await restoreWorkspace(workspace, [{ path: name, expectedCurrentHash: hashContent(before), historicalContent: target }], { transactionId });
  const saved = await journal.read();
  assert.ok(saved);
  const entry = saved.entries[0], currentContent = await fs.readFile(file, 'utf8');
  const plan = planInterruptedWorkspaceRestore([{ rootPath: workspace, path: name, beforeHash: entry.beforeHash ?? undefined,
    targetHash: entry.targetHash ?? undefined, currentContent, beforeContent: before, targetContent: target }], 'rollback');
  assert.deepEqual(plan.conflicts, []);
  await require('../out/core/restore').restoreWorkspaceGroups(plan.groups, { transactionId });
  assert.equal(await fs.readFile(file, 'utf8'), before);
  await journal.clear(transactionId);
  return { demo: 'recovery-safety', conflictPreserved: true, rolledBackHash: hashContent(before) };
}

async function developmentMemory(root) {
  const workspace = path.join(root, 'workspace'), history = path.join(root, 'history');
  await fs.mkdir(path.join(workspace, 'src'), { recursive: true });
  await fs.mkdir(history);
  const workspaceId = hashContent('memory fixture'), store = new HistoryStore(history, workspaceId);
  const session = await store.startSession(), verification = new VerificationStore(path.join(history, 'verification'), workspaceId);
  const file = path.join(workspace, 'src', 'value.js'), memory = new DevelopmentMemoryStore(history, workspaceId);
  const policy = path.join(root, 'policy.json');
  await fs.writeFile(policy, JSON.stringify({ excludePatterns: [], rootPrefixes: [] }));
  const outcomes = [];
  for (const [sequence, source] of [[1, 'module.exports = 0;\n'], [2, 'module.exports = 42;\n']]) {
    await fs.writeFile(file, source);
    const hash = await store.storeContent(source);
    await store.append({ schemaVersion: 1, id: 'event-' + sequence, workspaceId, sessionId: session.id,
      sequence, timestamp: Date.now(), kind: sequence === 1 ? 'create' : 'modify', path: 'src/value.js', contentHash: hash }, 1000);
    const before = createVerificationState({ 'src/value.js': hash }, true, 0), runId = randomUUID(), startedAt = Date.now();
    await verification.append({ schemaVersion: 1, kind: 'started', runId, workspaceId, sessionId: session.id,
      profileId: 'value-test', startedAt, before });
    const result = await runVerificationProcess({ id: 'value-test', label: 'Value test', program: process.execPath,
      args: ['-e', "if(require('./src/value.js') !== 42) process.exit(1)"], cwd: '.', timeoutMs: 10000 }, workspace,
      { isCancellationRequested: false, onCancellationRequested: () => ({ dispose() {} }) });
    const afterHash = hashContent(await fs.readFile(file, 'utf8')), after = createVerificationState({ 'src/value.js': afterHash }, true, 0);
    await verification.append({ schemaVersion: 1, kind: 'completed', runId, workspaceId, profileId: 'value-test',
      endedAt: result.endedAt, durationMs: result.durationMs, result: result.result, exitCode: result.exitCode,
      after, stateRelation: verificationStateRelation(before, after) });
    outcomes.push(result.result);
    await memory.add(sequence === 1 ? 'Initial implementation failed the value test.' : 'Corrected implementation passed the value test.',
      { kind: 'verification', runId }, async evidence => (await verification.runs()).some(run => run.runId === evidence.runId));
  }
  assert.deepEqual(outcomes, ['failed', 'passed']);
  const flags = ['--store', history, '--workspace', workspaceId, '--policy', policy];
  const notes = JSON.parse((await execute(process.execPath, [path.join(__dirname, '../out/cli.js'), ...flags, 'memory', '{"limit":20}'])).stdout);
  const runs = JSON.parse((await execute(process.execPath, [path.join(__dirname, '../out/cli.js'), ...flags, 'verification'])).stdout);
  const changes = JSON.parse((await execute(process.execPath, [path.join(__dirname, '../out/cli.js'), ...flags, 'events', JSON.stringify({ sessionId: session.id })])).stdout);
  assert.equal(notes.data.items.length, 2);
  assert.equal(runs.data.items.length, 2);
  assert.equal(changes.data.items.length, 2);
  return { demo: 'development-memory', outcomes, evidenceLinkedNotes: notes.data.items.length, recordedChanges: changes.data.items.length };
}

async function parallelExperiments(root) {
  const workspace=path.join(root,'source'),storage=path.join(root,'history');
  await fs.mkdir(workspace);
  const file=path.join(workspace,'value.js'),original='module.exports = 42;\n';
  await fs.writeFile(file,original);
  const workspaceId=hashContent('parallel fixture'),history=new HistoryStore(storage,workspaceId);
  const session=await history.startSession(),verification=new VerificationStore(path.join(storage,'verification'),workspaceId);
  const hash=await history.storeContent(original),state=createVerificationState({'value.js':hash},true,0);
  const common={schemaVersion:1,workspaceId,sessionId:session.id,timestamp:Date.now()};
  await history.append({...common,id:randomUUID(),sequence:1,kind:'session-start'},1000);
  await history.append({...common,id:randomUUID(),sequence:2,kind:'workspace-baseline'},1000);
  await history.snapshot(session.id,2,{'value.js':hash},true);
  const profile={id:'value-test',label:'Value test',program:process.execPath,
    args:['-e',"if(require('./value.js') !== 42) process.exit(1)"],cwd:'.',timeoutMs:10000};
  const verify=async directory=>runVerificationProcess(profile,directory,
    {isCancellationRequested:false,onCancellationRequested:()=>({dispose(){}})});
  const initial=await verify(workspace),runId=randomUUID();
  assert.equal(initial.result,'passed');
  await verification.append({schemaVersion:1,kind:'started',runId,workspaceId,sessionId:session.id,
    profileId:profile.id,startedAt:Date.now(),before:state});
  await verification.append({schemaVersion:1,kind:'completed',runId,workspaceId,profileId:profile.id,
    endedAt:initial.endedAt,durationMs:initial.durationMs,result:initial.result,exitCode:initial.exitCode,
    after:state,stateRelation:verificationStateRelation(state,state)});
  const link={schemaVersion:1,kind:'endpoint-link',runId,workspaceId,sessionId:session.id,sequence:2,
    rootCount:1,fingerprint:state.fingerprint,linkedAt:Date.now()};
  await verification.appendHistoryLink({...link,phase:'before'});
  await verification.appendHistoryLink({...link,phase:'after'});
  const manager=new ExperimentWorkspaceManager(path.join(root,'experiments'));
  const first=await manager.create(history,verification,runId,'after',{excludePatterns:[],name:'Incorrect'});
  const second=await manager.create(history,verification,runId,'after',{excludePatterns:[],name:'Improved'});
  await fs.writeFile(path.join(first.root,'value.js'),'module.exports = 41;\n');
  const improved='// Documented result\n'+original;
  await fs.writeFile(path.join(second.root,'value.js'),improved);
  const outcomes=[(await verify(first.root)).result,(await verify(second.root)).result];
  assert.deepEqual(outcomes,['failed','passed']);
  const comparison=await manager.compareBetween(first.id,second.id,()=>true);
  const change=comparison.changes.find(item=>item.path==='value.js');
  assert.ok(change);
  const metrics=await measureExperimentTextChanges([change],
    async()=>manager.readComparedFile(first.id,change.path,change.baseHash),
    async()=>manager.readComparedFile(second.id,change.path,change.experimentHash));
  const desired=await manager.readComparedFile(second.id,change.path,change.experimentHash);
  const plan=await createWorkspaceSelectiveRecoveryPlan([{path:'value.js',base:original,desired,
    current:await fs.readFile(file,'utf8')}]);
  assert.equal(plan.files[0].status,'ready');
  const journal=new RestoreJournalStore(storage,workspaceId),transactionId=randomUUID();
  const { restoreTemporaryPath }=require('../out/core/restore');
  const { pathToFileURL }=require('node:url');
  const beforeHash=await history.storeContent(original),targetHash=await history.storeContent(desired);
  await journal.write({transactionId,workspaceId,sessionId:session.id,createdAt:Date.now(),entries:[{
    folderUri:pathToFileURL(workspace).href,path:'value.js',temporaryPath:restoreTemporaryPath('value.js',transactionId),
    beforeHash,targetHash}]});
  await applyWorkspaceSelectiveRecovery(workspace,plan,plan.fingerprint,{transactionId});
  assert.equal((await verify(workspace)).result,'passed');
  await journal.clear(transactionId);
  await manager.cleanup(first.id,(await manager.previewCleanup(first.id)).confirmation);
  await manager.cleanup(second.id,(await manager.previewCleanup(second.id)).confirmation);
  return {demo:'parallel-experiments',outcomes,files:comparison.counts,metrics,merged:true};
}

async function developmentBlackBox(root) {
  const workspace=path.join(root,'workspace'),storage=path.join(root,'history'),blackBox=path.join(root,'black-box');
  await fs.mkdir(workspace);
  const workspaceId=hashContent('black-box fixture'),history=new HistoryStore(storage,workspaceId);
  const session=await history.startSession(),tasks=new TaskActivityStore(blackBox,workspaceId);
  const terminals=new TerminalActivityStore(blackBox,workspaceId),diagnostics=new DiagnosticActivityStore(blackBox,workspaceId);
  const agents=new AgentActivityStore(blackBox,workspaceId),verification=new VerificationStore(path.join(storage,'verification'),workspaceId);
  const common={schemaVersion:1,workspaceId,sessionId:session.id};
  await history.append({...common,id:randomUUID(),sequence:1,timestamp:Date.now(),kind:'session-start'},1000);
  // These two observations simulate a provider hook and an editor diagnostic sample.
  for(const hook_event_name of ['UserPromptSubmit','Stop']){
    await agents.append(parseCodexHookEvent({hook_event_name,session_id:'fixture-session',turn_id:'fixture-turn'},workspaceId));
  }
  await fs.writeFile(path.join(workspace,'value.js'),'module.exports = 42;\n');
  const hash=await history.storeContent('module.exports = 42;\n');
  await history.append({...common,id:randomUUID(),sequence:2,timestamp:Date.now(),kind:'create',path:'value.js',contentHash:hash},1000);
  await diagnostics.append({...common,kind:'observation',observationId:randomUUID(),observedAt:Date.now(),sampledUris:1,
    diagnostics:{error:0,warning:1,information:0,hint:0},truncated:false});
  const profile={id:'value-test',label:'Value test',program:process.execPath,
    args:['-e',"if(require('./value.js') !== 42) process.exit(1)"],cwd:'.',timeoutMs:10000};
  const execute=()=>runVerificationProcess(profile,workspace,{isCancellationRequested:false,onCancellationRequested:()=>({dispose(){}})});
  const taskId=randomUUID(),taskStarted=Date.now();
  await tasks.append({...common,kind:'started',runId:taskId,taskCategory:'process',startedAt:taskStarted});
  const task=await execute();
  await tasks.append({schemaVersion:1,kind:'completed',workspaceId,runId:taskId,endedAt:task.endedAt,durationMs:task.endedAt-taskStarted,
    outcome:task.result==='passed'?'passed':'failed',exitCode:task.exitCode});
  const terminalId=randomUUID();
  await terminals.append({...common,kind:'started',runId:terminalId,startedAt:Date.now()});
  const terminal=await execute();
  await terminals.append({schemaVersion:1,kind:'completed',workspaceId,runId:terminalId,endedAt:terminal.endedAt,exitCode:terminal.exitCode});
  const state=createVerificationState({'value.js':hash},true,0),runId=randomUUID();
  await verification.append({...common,kind:'started',runId,profileId:profile.id,startedAt:Date.now(),before:state});
  const result=await execute();
  await verification.append({schemaVersion:1,kind:'completed',workspaceId,runId,profileId:profile.id,endedAt:result.endedAt,
    durationMs:result.durationMs,result:result.result,exitCode:result.exitCode,after:state,stateRelation:'exact'});
  const page=await readUnifiedBlackBoxPage({history,verification,tasks,terminals,diagnostics,agents,
    sessionId:session.id,isPathVisible:()=>true});
  const kinds=[...new Set(page.rows.map(row=>row.kind))].sort();
  assert.deepEqual(kinds,['agent','diagnostic','history','task','terminal','verification']);
  assert.equal(result.result,'passed');
  return {demo:'development-black-box',kinds,verification:result.result,simulated:['agent hook','diagnostic sample']};
}

async function main() {
  const demos = { 'lost-code': lostCode, 'recovery-safety': recoverySafety, 'development-memory': developmentMemory,
    'parallel-experiments':parallelExperiments,'development-black-box':developmentBlackBox };
  const selected = process.argv[2] ?? 'all';
  if (selected !== 'all' && !Object.hasOwn(demos, selected)) throw new Error('Choose a named demo or all');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-demo-'));
  try {
    for (const [name, run] of Object.entries(demos)) {
      if (selected !== 'all' && selected !== name) continue;
      const directory = path.join(root, name);
      await fs.mkdir(directory);
      process.stdout.write(JSON.stringify(await run(directory)) + '\n');
    }
  } finally { await fs.rm(root, { recursive: true, force: true }); }
}
main().catch(error => { process.stderr.write(String(error.message) + '\n'); process.exitCode = 1; });
