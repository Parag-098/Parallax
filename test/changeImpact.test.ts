import { strict as assert } from 'assert';
import { analyzeHistoricalChangeImpact, analyzeImpactSources } from '../src/core/changeImpact';
import { hashContent } from '../src/core/content';
import { HistoryEvent } from '../src/core/model';
import { HistoryStore } from '../src/core/store';
import { historicalImpactReferences } from '../src/core/impactReferences';

const workspaceId = 'a'.repeat(64), sessionId = 'session-impact';
const event = (sequence: number, kind: HistoryEvent['kind'], extra: Partial<HistoryEvent> = {}): HistoryEvent => ({
  schemaVersion: 1, id: `event-${sequence}`, workspaceId, sessionId, sequence, timestamp: sequence, kind, ...extra,
});

function historyFixture(baseline: Record<string, string>, changes: HistoryEvent[], extra: string[] = []) {
  const contents = new Map([...Object.values(baseline), ...extra].map(text => [hashContent(text), text]));
  const files = Object.fromEntries(Object.entries(baseline).map(([name, text]) => [name, hashContent(text)]));
  const events = [event(1, 'session-start'), event(2, 'workspace-baseline'), ...changes];
  const reads: string[] = [];
  const history = {
    workspaceId,
    async eventsBetween(id: string, after: number, through: number) {
      assert.equal(id, sessionId);
      return events.filter(item => item.sequence > after && item.sequence <= through);
    },
    async *snapshotCandidates() { yield { sequence: 2, files, inventoryComplete: true }; },
    async getContentBounded(hash: string, maxBytes: number) {
      reads.push(hash);
      const text = contents.get(hash);
      if (text === undefined) throw new Error('Missing content');
      const byteLength = Buffer.byteLength(text);
      return byteLength > maxBytes ? { tooLarge: true, byteLength } : { text, byteLength };
    },
  } as unknown as HistoryStore;
  return { history, reads };
}

describe('structural change impact', () => {
  it('withholds semantic evidence when unmodeled module formats exist',async()=>{
    const old='export function oldName() { return 1; }',next='export function newName() { return 1; }';
    const useOld="import { oldName as run } from './core';",useNew="import { newName as run } from './core';";
    const f=historyFixture({'src/core.ts':old,'src/use.ts':useOld,'src/other.mts':"import './core.js';"},[
      event(3,'modify',{path:'src/core.ts',contentHash:hashContent(next)}),
      event(4,'modify',{path:'src/use.ts',contentHash:hashContent(useNew)}),
    ],[next,useNew]);
    const result=await analyzeHistoricalChangeImpact(f.history,sessionId,2,4,'src/core.ts',[]);
    assert.equal(result.semanticBindings?.status,'unavailable');
  });
  it('resolves binding continuity from both recorded endpoints without reading excluded consumers',async()=>{
    const old='export function oldName() { return 1; }',next='export function newName() { return 1; }';
    const useOld="import { oldName as run } from './core'; run();",useNew="import { newName as run } from './core'; run();";
    const hidden="import { oldName as hidden } from '../src/core'; hidden();";
    const f=historyFixture({'src/core.ts':old,'src/use.ts':useOld,'private/use.ts':hidden},[
      event(3,'modify',{path:'src/core.ts',contentHash:hashContent(next)}),
      event(4,'modify',{path:'src/use.ts',contentHash:hashContent(useNew)}),
    ],[next,useNew]);
    const result=await analyzeHistoricalChangeImpact(f.history,sessionId,2,4,'src/core.ts',['private/**']);
    assert.equal(result.semanticBindings?.status,'unavailable');
    assert.ok(!f.reads.includes(hashContent(hidden)));
    const complete=historyFixture({'src/core.ts':old,'src/use.ts':useOld},[
      event(3,'modify',{path:'src/core.ts',contentHash:hashContent(next)}),
      event(4,'modify',{path:'src/use.ts',contentHash:hashContent(useNew)}),
    ],[next,useNew]);
    const bounded=await analyzeHistoricalChangeImpact(complete.history,sessionId,2,4,'src/core.ts',[]);
    assert.equal(bounded.semanticBindings?.status,'bounded');
    assert.equal(bounded.semanticBindings?.entries[0]?.relation,'rename-candidate');
    assert.equal(bounded.semanticBindings?.entries[0]?.consumer,'src/use.ts');
  });
  it('omits import deltas when recorded project configuration changes', async () => {
    const priorConfig='{"compilerOptions":{"paths":{"@x":["./src/old"]}}}';
    const nextConfig='{"compilerOptions":{"paths":{"@x":["./src/new"]}}}';
    const before="import '@x'; export const x=1;", after="import '@x'; export const x=2;";
    const f=historyFixture({'tsconfig.json':priorConfig,'src/main.ts':before,'src/old.ts':'export {};','src/new.ts':'export {};'},
      [event(3,'modify',{path:'tsconfig.json',contentHash:hashContent(nextConfig)}),
       event(4,'modify',{path:'src/main.ts',contentHash:hashContent(after)})],[nextConfig,after]);
    const result=await analyzeHistoricalChangeImpact(f.history,sessionId,2,4,'src/main.ts',[]);
    assert.equal(result.incomplete,true);
    assert.deepEqual(result.imports,{added:[],removed:[]});
  });

  it('does not apply an ancestor config across an excluded nested configuration', async () => {
    const config='{"compilerOptions":{"paths":{"@x":["./src/core"]}}}';
    const f=historyFixture({'tsconfig.json':config,'src/core.ts':'export const run=1;',
      'nested/tsconfig.json':'{"compilerOptions":{"paths":{"@x":["./other"]}}}',
      'nested/use.ts':"import {run} from '@x'; run();"},[]);
    const result=await analyzeHistoricalChangeImpact(f.history,sessionId,2,2,'src/core.ts',['nested/tsconfig.json']);
    assert.equal(result.incomplete,true);
    assert.deepEqual(result.dependents,[]);
    assert.equal(result.references?.status,'unavailable');
    assert.ok(!f.reads.includes(hashContent('{"compilerOptions":{"paths":{"@x":["./other"]}}}')));
  });

  it('reads recorded project configuration for impact without consulting the workspace', async () => {
    const config='{"compilerOptions":{"baseUrl":".","paths":{"@app/*":["src/*"]}}}';
    const core='export function run(){return 2;}';
    const f=historyFixture({'tsconfig.json':config,'src/core.ts':core,'src/use.ts':"import {run} from '@app/core'; run();"},
      [event(3,'modify',{path:'src/core.ts',contentHash:hashContent(core)})],['export function run(){return 1;}']);
    // The baseline contains the earlier version, and the event contains the later one.
    const before='export function run(){return 1;}';
    const original=f.history.snapshotCandidates.bind(f.history);
    f.history.snapshotCandidates=async function* (...args:Parameters<HistoryStore['snapshotCandidates']>){
      for await(const snapshot of original(...args))yield {...snapshot,files:{...snapshot.files,'src/core.ts':hashContent(before)}};
    };
    const result=await analyzeHistoricalChangeImpact(f.history,sessionId,2,3,'src/core.ts',[]);
    assert.deepEqual(result.dependents.map(d=>d.path),['src/use.ts']);
    assert.ok(f.reads.includes(hashContent(config)));
  });

  it('loads named historical TypeScript base configurations for semantic bindings', async () => {
    const base='{"compilerOptions":{"baseUrl":".","paths":{"@core":["src/core"]}}}';
    const config='{"extends":"./tsconfig.base.json","include":["src/**/*.ts"]}';
    const core='export function run(){return 2;}';
    const f=historyFixture({'tsconfig.json':config,'tsconfig.base.json':base,'src/core.ts':'export function run(){return 1;}',
      'src/use.ts':"import {run} from '@core'; run();"},
      [event(3,'modify',{path:'src/core.ts',contentHash:hashContent(core)})],[core]);
    const result=await analyzeHistoricalChangeImpact(f.history,sessionId,2,3,'src/core.ts',[]);
    assert.ok(f.reads.includes(hashContent(base)),'the recorded base configuration is read');
    assert.equal(result.semanticBindings?.status,'bounded');
    assert.equal(result.semanticBindings?.entries[0]?.consumer,'src/use.ts');
  });

  it('resolves changed TypeScript exports through aliases without matching unrelated names', async () => {
    const result = await analyzeImpactSources({
      target: 'src/core.ts', before: 'export function run() { return 1; }',
      files: {
        'src/core.ts': 'export function run() { return 2; }',
        'src/use.ts': "import { run as execute } from './core';\nexecute();",
        'src/other.ts': 'function run() {}\nrun();',
      },
    });
    assert.equal(result.references?.status, 'bounded');
    assert.deepEqual(result.references?.entries, [{ symbol: 'run', path: 'src/use.ts', line: 2, column: 1 }]);
  });

  it('reports unavailable reference analysis for deleted targets or excessive source', () => {
    const changes = [{ name: 'run', kind: 'function', change: 'removed' as const }];
    assert.equal(historicalImpactReferences({}, 'gone.ts', changes).status, 'unavailable');
    const files = Object.fromEntries(Array.from({ length: 151 }, (_, i) => [`${i}.ts`, 'export {};']));
    assert.equal(historicalImpactReferences(files, '0.ts', changes).status, 'unavailable');
  });

  it('resolves shorthand property values through imported aliases', async () => {
    const result=await analyzeImpactSources({target:'core.ts',before:'export const run = 1;',files:{
      'core.ts':'export const run = 2;',
      'use.ts':"import { run as execute } from './core';\nexport const obj = { execute };",
    }});
    assert.deepEqual(result.references?.entries,[{symbol:'run',path:'use.ts',line:2,column:22}]);
  });
  it('marks unrelated unreadable content incomplete while refusing an unreadable target',async()=>{
    const target='export function run() {}',other='export const x=1;';
    const f=historyFixture({'src/core.ts':target,'src/other.ts':other},[]);
    const read=f.history.getContentBounded.bind(f.history);
    f.history.getContentBounded=async(hash,max)=>{if(hash===hashContent(other))throw new Error('corrupt');return read(hash,max);};
    const result=await analyzeHistoricalChangeImpact(f.history,sessionId,2,2,'src/core.ts',[]);
    assert.equal(result.incomplete,true);
    await assert.rejects(analyzeHistoricalChangeImpact(f.history,sessionId,2,2,'src/other.ts',[]),/unavailable/);
  });
  it('reports changes to resolved local imports',async()=>{
    const result=await analyzeImpactSources({target:'src/main.ts',before:"import './old';",
      files:{'src/main.ts':"import './new';",'src/old.ts':'export {};','src/new.ts':'export {};'}});
    assert.deepEqual(result.imports,{added:['src/new.ts'],removed:['src/old.ts']});
  });
  it('reports exported symbol changes and follows direct and transitive imports without looping on cycles', async () => {
    const result = await analyzeImpactSources({
      target: 'src/core.ts', before: 'export function run() { return 1; }\nexport interface Old {}',
      files: {
        'src/core.ts': 'export function run() { return 2; }\nexport type New = string;',
        'src/direct.ts': "import { run } from './core'; import './indirect'; export const value = run();",
        'src/indirect.ts': "export { value } from './direct';",
        'src/unrelated.ts': 'export const untouched = 1;',
      },
    });
    assert.deepEqual(result.symbols, [
      { name: 'run', kind: 'function', change: 'modified' },
      { name: 'Old', kind: 'interface', change: 'removed' },
      { name: 'New', kind: 'type', change: 'added' },
    ]);
    assert.deepEqual(result.dependents, [
      { path: 'src/direct.ts', via: 'src/core.ts', distance: 1 },
      { path: 'src/indirect.ts', via: 'src/direct.ts', distance: 2 },
    ]);
  });

  it('finds dependents of a deleted module and flags unresolved relative imports', async () => {
    const result = await analyzeImpactSources({ target: 'src/gone.ts', before: 'export const gone = 1;', files: {
      'src/use.ts': "import { gone } from './gone.js'; import './missing'; import 'external'; void gone;",
    } });
    assert.deepEqual(result.symbols, [{ name: 'gone', kind: 'variable', change: 'removed' }]);
    assert.deepEqual(result.dependents, [{ path: 'src/use.ts', via: 'src/gone.ts', distance: 1 }]);
    assert.equal(result.unresolvedImports, 1);
    assert.equal(result.incomplete, true);
  });

  it('marks malformed prior syntax and unsupported re-exports as incomplete', async () => {
    const prior = await analyzeImpactSources({ target: 'src/a.ts', before: 'export function broken( {',
      files: { 'src/a.ts': 'export function valid() {}' } });
    assert.equal(prior.incomplete, true, 'prior syntax diagnostics must remain visible');
    const reexport = await analyzeImpactSources({ target: 'src/a.ts', before: "export { a } from './b';",
      files: { 'src/a.ts': "export { b } from './b';", 'src/b.ts': 'export const a = 1, b = 2;' } });
    assert.ok(reexport.incomplete || reexport.symbols.length > 0, 're-export changes must not be reported as complete and unchanged');
  });

  it('reports CommonJS export changes with incomplete semantic coverage', async () => {
    const result=await analyzeImpactSources({target:'core.js',before:'module.exports = function run(){ return 1; };',
      files:{'core.js':'module.exports = function run(){ return 2; };','use.js':"const run = require('./core'); run();"}});
    assert.deepEqual(result.symbols,[{name:'default',kind:'commonjs',change:'modified'}]);
    assert.equal(result.incomplete,true);
  });

  it('refuses cancellation and oversized source input', async () => {
    assert.throws(() => analyzeImpactSources({ target: 'a.ts', files: { 'a.ts': 'x'.repeat(512 * 1024 + 1) } }), /limits/);
    assert.throws(() => analyzeImpactSources({ target: 'a.ts', files: { 'a.ts': '' } }, () => true), /cancelled/);
  });

  it('uses historical endpoints and never reads content from an excluded rename origin', async () => {
    const old = 'export function run() { return 1; }', next = 'export function run() { return 2; }';
    const hidden = 'export const privateValue = 42;';
    const f = historyFixture({ 'src/core.ts': old, 'src/use.ts': "import './core';", 'private/secret.ts': hidden }, [
      event(3, 'modify', { path: 'src/core.ts', contentHash: hashContent(next) }),
      event(4, 'rename', { oldPath: 'private/secret.ts', path: 'src/leak.ts' }),
    ], [next]);
    const result = await analyzeHistoricalChangeImpact(f.history, sessionId, 2, 4, 'src/core.ts', ['private/**']);
    assert.deepEqual(result.symbols, [{ name: 'run', kind: 'function', change: 'modified' }]);
    assert.deepEqual(result.dependents, [{ path: 'src/use.ts', via: 'src/core.ts', distance: 1 }]);
    assert.ok(!f.reads.includes(hashContent(hidden)), 'excluded origin must never be read after rename');
    await assert.rejects(analyzeHistoricalChangeImpact(f.history, sessionId, 2, 4, 'src/leak.ts', ['private/**']), /target|unavailable|visible/i);
    assert.ok(!f.reads.includes(hashContent(hidden)));
  });

  it('rejects missing original history and excluded targets before reading content', async () => {
    const f = historyFixture({ 'src/a.ts': 'export const a = 1;' }, [event(4, 'modify', { path: 'src/a.ts', contentHash: 'b'.repeat(64) })]);
    await assert.rejects(analyzeHistoricalChangeImpact(f.history, sessionId, 2, 4, 'src/a.ts', []), /complete original history/);
    await assert.rejects(analyzeHistoricalChangeImpact(f.history, sessionId, 2, 2, 'src/a.ts', ['src/**']), /eligible/);
    assert.deepEqual(f.reads, []);
  });
});
