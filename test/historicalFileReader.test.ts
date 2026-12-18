import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { HistoricalFileReadCancelledError, HistoricalFileReader } from '../src/core/historicalFileReader';
import { reconstructAt } from '../src/core/reconstruct';
import { HistoryStore } from '../src/core/store';
import { CHECKPOINT_FILE_PAGE_SIZE, MAX_CHECKPOINT_PATH_LENGTH } from '../src/core/historicalReadProtocol';
import { isHistoricalPathVisible } from '../src/core/historicalPathAccess';
import { isExcluded } from '../src/core/excludes';

describe('Historical file worker', () => {
  let root: string;
  let store: HistoryStore;
  let sessionId: string;
  let reader: HistoricalFileReader;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-file-worker-'));
    store = new HistoryStore(root, 'workspace');
    reader = new HistoricalFileReader();
    sessionId = (await store.startSession()).id;
    const hash = await store.storeContent('before');
    const base = { schemaVersion: 1 as const, workspaceId: 'workspace', sessionId, timestamp: 1 };
    await store.append({ ...base, id: 'one', sequence: 1, kind: 'create', path: 'a.ts', contentHash: hash }, 100);
    await store.snapshot(sessionId, 1, { 'a.ts': hash });
    await store.append({ ...base, id: 'two', sequence: 2, kind: 'rename', oldPath: 'a.ts', path: 'b.ts' }, 100);
    const after = await store.storeContent('');
    await store.append({ ...base, id: 'three', sequence: 3, kind: 'modify', path: 'b.ts', contentHash: after }, 100);
  });

  afterEach(async () => {
    reader.dispose();
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('matches direct reconstruction across snapshots, renames, empty and missing files', async () => {
    const requests = [[1, 'a.ts'], [2, 'a.ts'], [2, 'b.ts'], [3, 'b.ts'], [3, 'missing.ts']] as const;
    const expected = await Promise.all(requests.map(([sequence, name]) => reconstructAt(store, sessionId, sequence, name)));
    const actual = await Promise.all(requests.map(([sequence, name]) => reader.read(store, sessionId, sequence, name)));
    assert.deepStrictEqual(actual, expected);
    assert.deepStrictEqual(actual, ['before', undefined, 'before', '', undefined]);
  });

  it('preserves bounded read and integrity errors', async () => {
    await assert.rejects(reader.read(store, sessionId, 1, 'a.ts', 2), /read limit/);
    const hash = await store.storeContent('before');
    await fs.writeFile(path.join(root, 'content', hash), 'tampered');
    await assert.rejects(reader.read(store, sessionId, 1, 'a.ts'), /integrity check failed/);
    await assert.rejects(reader.read(store, sessionId, -1, 'a.ts'), /Invalid historical reconstruction target/);
  });

  it('does not follow an excluded rename through a later snapshot', async () => {
    const hash=await store.storeContent('before');
    await store.snapshot(sessionId,2,{'b.ts':hash});
    assert.strictEqual(await reader.read(store,sessionId,2,'b.ts',undefined,()=>false,{patterns:[],rootPrefixes:[]}),'before');
    assert.strictEqual(await reader.read(store,sessionId,2,'b.ts',undefined,()=>false,{patterns:['a.ts'],rootPrefixes:[]}),undefined);
    assert.strictEqual(await reader.read(store,sessionId,3,'b.ts',undefined,()=>false,{patterns:['a.ts'],rootPrefixes:[]}),undefined);
  });

  it('passes trusted single-root context to the inspection worker without trusting unknown roots',async()=>{
    const another=await store.startSession(),hash=await store.storeContent('literal content');
    const base={schemaVersion:1 as const,workspaceId:'workspace',sessionId:another.id,timestamp:1};
    const literal='@012345abcdef/file.ts';
    await store.append({...base,id:'start',sequence:1,kind:'session-start'},100);
    await store.append({...base,id:'baseline',sequence:2,kind:'workspace-baseline'},100);
    await store.snapshot(another.id,2,{[literal]:hash},true);
    await assert.rejects(reader.read(store,another.id,2,literal,undefined,()=>false,{patterns:[],rootPrefixes:[]}),/excluded/);
    assert.strictEqual(await reader.read(store,another.id,2,literal,undefined,()=>false,{patterns:[],rootPrefixes:[],singleRoot:true}),'literal content');
    await assert.rejects(reader.read(store,another.id,2,literal,undefined,()=>false,{patterns:[],rootPrefixes:['abcdef123456'],singleRoot:true}),/excluded/);
  });

  it('does not migrate or repair storage during a read', async () => {
    const schema = path.join(root, 'schema.json');
    const index = path.join(root, `events-${sessionId}.idx`);
    await fs.unlink(schema);
    await fs.writeFile(index, 'invalid index');
    const before = (await fs.readdir(root)).sort();
    assert.strictEqual(await reader.read(store, sessionId, 3, 'b.ts'), '');
    assert.deepStrictEqual((await fs.readdir(root)).sort(), before);
    assert.strictEqual(await fs.readFile(index, 'utf8'), 'invalid index');
    const readOnly = new HistoryStore(root, 'workspace', true);
    await assert.rejects(readOnly.storeContent('new'), /read only/);
    assert.deepStrictEqual((await fs.readdir(root)).sort(), before);
  });

  it('pages checkpoint paths in deterministic order and rejects changed snapshots', async () => {
    const hash = await store.storeContent('before');
    const files: Record<string, string> = {};
    for (let i = 509; i >= 0; i--) files[`src/${String(i).padStart(3, '0')}.ts`] = hash;
    files['x'.repeat(MAX_CHECKPOINT_PATH_LENGTH + 1)] = hash;
    await store.snapshot(sessionId, 3, files);
    const first = await reader.checkpointPage(store, sessionId, 3);
    assert.strictEqual(first.files.length, CHECKPOINT_FILE_PAGE_SIZE);
    assert.strictEqual(first.files[0], 'src/000.ts');
    assert.strictEqual(first.omittedPaths, 1);
    assert.ok(first.snapshotKey && first.nextOffset);
    const second = await reader.checkpointPage(store, sessionId, 3, first.nextOffset, first.snapshotKey);
    assert.strictEqual(second.files[0], 'src/250.ts');
    assert.ok(second.nextOffset);
    const last = await reader.checkpointPage(store, sessionId, 3, second.nextOffset, second.snapshotKey);
    assert.strictEqual(last.files.length, 10);
    assert.strictEqual(last.nextOffset, undefined);
    const previous = await reader.checkpointPage(store, sessionId, 3, 0, first.snapshotKey);
    assert.deepStrictEqual(previous, first);
    await store.snapshot(sessionId, 3, { 'changed.ts': hash });
    await assert.rejects(reader.checkpointPage(store, sessionId, 3, 250, first.snapshotKey), /snapshot or exclusions changed/);
    await assert.rejects(reader.checkpointPage(store, sessionId, 3, 250), /Invalid checkpoint/);
  });

  it('returns an empty checkpoint page when no snapshot exists', async () => {
    const other = await store.startSession();
    assert.deepStrictEqual(await reader.checkpointPage(store, other.id, 0), { files: [], offset: 0, omittedPaths: 0 });
  });

  it('filters newly excluded paths before paging and invalidates cursors when exclusions change', async () => {
    const hash=await store.storeContent('before'),files:Record<string,string>={};
    for(let i=0;i<300;i++)files[`src/${String(i).padStart(3,'0')}.ts`]=hash;
    files['secrets/private.ts']=hash;files['secrets/'+'x'.repeat(MAX_CHECKPOINT_PATH_LENGTH)]=hash;
    await store.snapshot(sessionId,3,files);
    const first=await reader.checkpointPage(store,sessionId,3,0,undefined,()=>false,['secrets/**']);
    assert.strictEqual(first.files.length,250);assert.strictEqual(first.omittedPaths,0);
    assert.ok(first.files.every(file=>!file.startsWith('secrets/')));
    await assert.rejects(reader.checkpointPage(store,sessionId,3,250,first.snapshotKey,()=>false,['secrets/**','src/000.ts']),/exclusions changed/);
    assert.strictEqual(isHistoricalPathVisible('@abcdef123456/src/a.ts',['src/a.ts'],['abcdef123456']),false);
    assert.strictEqual(isHistoricalPathVisible('@abcdef123456/src/a.ts',[],['abcdef123456']),true);
    assert.strictEqual(isHistoricalPathVisible('@000000000000/src/a.ts',[],['abcdef123456']),false);
    assert.strictEqual(isHistoricalPathVisible('src/./private.ts',[]),false);
    assert.strictEqual(isHistoricalPathVisible('secrets/private.ts',['secrets/**']),false);
    const windowsPattern='secrets'+String.fromCharCode(92)+'**';
    assert.strictEqual(isExcluded('secrets/private.ts',[windowsPattern]),true);
    assert.strictEqual(isHistoricalPathVisible('secrets/private.ts',[windowsPattern],[],'posix'),false);
    assert.strictEqual(isHistoricalPathVisible('Secrets/Private.ts',['secrets/**'],[],'win32'),false);
    assert.strictEqual(isHistoricalPathVisible('cafe\u0301/private.ts',['caf\u00e9/**'],[],'darwin'),false);
  });

  it('cancels active and queued requests and continues processing', async () => {
    let cancelled = false;
    const active = reader.read(store, sessionId, 1, 'a.ts', undefined, () => cancelled);
    const queued = reader.read(store, sessionId, 2, 'b.ts', undefined, () => cancelled);
    const rejected = Promise.all([
      assert.rejects(active, HistoricalFileReadCancelledError),
      assert.rejects(queued, HistoricalFileReadCancelledError),
    ]);
    cancelled = true;
    await rejected;
    assert.strictEqual(await reader.read(store, sessionId, 3, 'b.ts'), '');
  });

  it('accepts the latest selection after many superseded reads', async () => {
    let generation = 0;
    const obsolete: Promise<unknown>[] = [];
    for (let index = 0; index < 60; index++) {
      const current = ++generation;
      obsolete.push(assert.rejects(reader.read(store, sessionId, 1, 'a.ts', undefined, () => current !== generation), HistoricalFileReadCancelledError));
    }
    const latest = ++generation;
    const result = reader.read(store, sessionId, 3, 'b.ts', undefined, () => latest !== generation);
    await Promise.all(obsolete);
    assert.strictEqual(await result, '');
  });

  it('rejects pending and future requests on disposal', async () => {
    const active = reader.read(store, sessionId, 1, 'a.ts');
    const queued = reader.read(store, sessionId, 2, 'b.ts');
    const rejected = Promise.all([
      assert.rejects(active, HistoricalFileReadCancelledError),
      assert.rejects(queued, HistoricalFileReadCancelledError),
    ]);
    reader.dispose();
    await rejected;
    await assert.rejects(reader.read(store, sessionId, 1, 'a.ts'), HistoricalFileReadCancelledError);
  });
});
