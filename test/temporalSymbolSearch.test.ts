import { strict as assert } from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { HistoryEvent, Session } from '../src/core/model';
import { hashContent } from '../src/core/content';
import { HistoryStore } from '../src/core/store';
import { searchHistoricalSymbol } from '../src/core/temporalSymbolSearch';

const workspaceId = 'a'.repeat(64);
const sessionId = 'temporal-session';

function makeEvent(sequence: number, historyPath: string, content: string, kind: HistoryEvent['kind'] = 'modify'): HistoryEvent {
  return { schemaVersion: 1, id: `event-${sequence}`, workspaceId, sessionId, sequence, timestamp: 1_700_000_000_000 + sequence, kind, path: historyPath, contentHash: hashContent(content) };
}

function makeStore(events: HistoryEvent[], contents: Map<string, string>, readLog: { hash: string; maxBytes: number }[] = []): HistoryStore {
  const store = {
    workspaceId,
    async getSession(id: string): Promise<Session | undefined> { return id === sessionId ? { id, workspaceId, startedAt: 1_700_000_000_000 } : undefined; },
    async eventPage(id: string, beforeSequence = Number.MAX_SAFE_INTEGER, limit = 100): Promise<HistoryEvent[]> {
      return events.filter(event => event.sessionId === id && event.sequence < beforeSequence).slice(-limit);
    },
    async getContentBounded(hash: string, maxBytes: number): Promise<{ text: string; byteLength: number } | { tooLarge: true; byteLength: number }> {
      readLog.push({ hash, maxBytes });
      const value = contents.get(hash);
      if (value === undefined) throw new Error('missing blob');
      const byteLength = Buffer.byteLength(value, 'utf8');
      return byteLength > maxBytes ? { tooLarge: true, byteLength } : { text: value, byteLength };
    },
  };
  return store as unknown as HistoryStore;
}

describe('event-linked temporal symbol search', () => {
  it('verifies real baseline snapshots and rejects tampered manifests', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-symbol-baseline-'));
    try {
      const store = new HistoryStore(root, workspaceId), session = await store.startSession();
      const hash = await store.storeContent('export function originalTarget() {}');
      const base = { schemaVersion: 1 as const, workspaceId, sessionId: session.id, timestamp: 100 };
      await store.append({ ...base, id: 'start', sequence: 1, kind: 'session-start' }, 1000);
      await store.append({ ...base, id: 'baseline', sequence: 2, kind: 'workspace-baseline' }, 1000);
      await store.snapshot(session.id, 2, { 'src/original.ts': hash }, true);
      const page = await searchHistoricalSymbol(store, session.id, 'originalTarget');
      assert.deepStrictEqual(page.results.map(result => [result.origin, result.sequence, result.path]), [['baseline', 2, 'src/original.ts']]);
      const snapshotPath = path.join(root, `snapshot-${session.id}-2.json`);
      const snapshot = JSON.parse(await fs.readFile(snapshotPath, 'utf8')) as { files: Record<string, string> };
      snapshot.files['src/tampered.ts'] = hash;
      await fs.writeFile(snapshotPath, JSON.stringify(snapshot));
      const corrupt = await searchHistoricalSymbol(store, session.id, 'originalTarget');
      assert.deepStrictEqual(corrupt.results, []);
      assert.ok(corrupt.limitReached.includes('baseline-manifest'));
    } finally { await fs.rm(root, { recursive: true, force: true }); }
  });

  it('finds original baseline declarations with bounded reads and original path provenance', async () => {
    const text = 'export function baselineTarget() {}';
    const hash = hashContent(text);
    const start = { ...makeEvent(1, '', ''), kind: 'session-start' as const };
    const baseline = { ...makeEvent(2, '', ''), kind: 'workspace-baseline' as const };
    const later = makeEvent(3, 'src/later.ts', 'export function other() {}');
    const reads: { hash: string; maxBytes: number }[] = [];
    const store = makeStore([start, baseline, later], new Map([[hash, text], [later.contentHash!, 'export function other() {}']]), reads);
    let snapshotCalls = 0;
    Object.assign(store, { async getSnapshotAt(id: string, sequence: number, bytes: number, files: number) {
      snapshotCalls++;
      assert.deepStrictEqual([id, sequence, bytes, files], [sessionId, 2, 4 * 1024 * 1024, 5000]);
      return { snapshot: { files: { 'src/original.ts': hash, 'private/hidden.ts': hash } }, byteLength: 100 };
    } });
    const page = await searchHistoricalSymbol(store, sessionId, 'baselineTarget', { maxEvents: 1, excludePatterns: ['private/**'] });
    assert.strictEqual(snapshotCalls, 1);
    assert.deepStrictEqual(page.results.map(result => [result.origin, result.sequence, result.path, result.contentHash]), [['baseline', 2, 'src/original.ts', hash]]);
    assert.strictEqual(reads.filter(read => read.hash === hash).length, 1);
    assert.ok(page.limitReached.includes('event-window'));
  });

  it('withholds baseline content when the original start or manifest is unavailable', async () => {
    const text = 'export function hiddenBaseline() {}', hash = hashContent(text);
    const baseline = { ...makeEvent(2, '', ''), kind: 'workspace-baseline' as const };
    const start = { ...makeEvent(1, '', ''), kind: 'session-start' as const };
    const reads: { hash: string; maxBytes: number }[] = [];
    const store = makeStore([start, baseline], new Map([[hash, text]]), reads);
    Object.assign(store, { async getSnapshotAt() { throw new Error('Invalid snapshot fingerprint'); } });
    const corrupt = await searchHistoricalSymbol(store, sessionId, 'hiddenBaseline');
    assert.ok(corrupt.limitReached.includes('baseline-manifest'));
    assert.deepStrictEqual(corrupt.results, []);
    const missing = makeStore([baseline], new Map([[hash, text]]), reads);
    Object.assign(missing, { async getSnapshotAt() { throw new Error('Must not read without original start'); } });
    const unavailable = await searchHistoricalSymbol(missing, sessionId, 'hiddenBaseline');
    assert.ok(unavailable.limitReached.includes('baseline-manifest'));
    assert.deepStrictEqual(reads, []);
  });

  it('cancels after a bounded baseline read before accessing content', async () => {
    const start = { ...makeEvent(1, '', ''), kind: 'session-start' as const };
    const baseline = { ...makeEvent(2, '', ''), kind: 'workspace-baseline' as const };
    const reads: { hash: string; maxBytes: number }[] = [];
    const store = makeStore([start, baseline], new Map(), reads);
    let cancelled = false;
    Object.assign(store, { async getSnapshotAt() {
      cancelled = true;
      return { snapshot: { files: { 'src/a.ts': hashContent('source') } }, byteLength: 100 };
    } });
    await assert.rejects(searchHistoricalSymbol(store, sessionId, 'target', { isCancelled: () => cancelled }), /cancelled/);
    assert.deepStrictEqual(reads, []);
  });

  it('returns observed files from a partial baseline while reporting incomplete coverage', async () => {
    const text = 'export function partialTarget() {}', hash = hashContent(text);
    const start = { ...makeEvent(1, '', ''), kind: 'session-start' as const };
    const baseline = { ...makeEvent(2, '', ''), kind: 'workspace-baseline' as const };
    const store = makeStore([start, baseline], new Map([[hash, text]]));
    Object.assign(store, { async getSnapshotAt() {
      return { snapshot: { files: { 'src/a.ts': hash }, inventoryComplete: false }, byteLength: 100 };
    } });
    const page = await searchHistoricalSymbol(store, sessionId, 'partialTarget');
    assert.strictEqual(page.results[0]?.origin, 'baseline');
    assert.ok(page.limitReached.includes('baseline-manifest'));
  });

  it('shares result and blob limits between event and baseline versions', async () => {
    const text = 'export function target() {}', hash = hashContent(text);
    const start = { ...makeEvent(1, '', ''), kind: 'session-start' as const };
    const baseline = { ...makeEvent(2, '', ''), kind: 'workspace-baseline' as const };
    const event = makeEvent(3, 'src/changed.ts', text);
    const reads: { hash: string; maxBytes: number }[] = [];
    const store = makeStore([start, baseline, event], new Map([[hash, text]]), reads);
    Object.assign(store, { async getSnapshotAt() {
      return { snapshot: { files: { 'src/original.ts': hash } }, byteLength: 100 };
    } });
    const page = await searchHistoricalSymbol(store, sessionId, 'target', { maxResults: 1 });
    assert.deepStrictEqual(page.results.map(result => result.origin), ['event']);
    assert.ok(page.limitReached.includes('results'));
    assert.strictEqual(reads.length, 1);
  });

  it('finds exact declarations and returns hash-backed session/sequence/location evidence without snippets', async () => {
    const oldText = 'export function target() { return 1; }\n';
    const newText = 'export function target() { return 2; }\n';
    const events = [makeEvent(1, 'src/example.ts', oldText, 'create'), makeEvent(2, 'src/example.ts', newText)];
    const contents = new Map(events.map(event => [event.contentHash!, event.contentHash === hashContent(oldText) ? oldText : newText]));
    const reads: { hash: string; maxBytes: number }[] = [];
    const page = await searchHistoricalSymbol(makeStore(events, contents, reads), sessionId, 'target');
    assert.strictEqual(page.parserVersion, '5.9.3');
    assert.strictEqual(page.truncated, false);
    assert.deepStrictEqual(page.results.map(item => ({ sequence: item.sequence, path: item.path, name: item.name, kind: item.kind, line: item.line, hash: item.contentHash })), [
      { sequence: 2, path: 'src/example.ts', name: 'target', kind: 'function', line: 1, hash: hashContent(newText) },
      { sequence: 1, path: 'src/example.ts', name: 'target', kind: 'function', line: 1, hash: hashContent(oldText) },
    ]);
    assert.ok(!('snippet' in page.results[0]!));
    assert.strictEqual(reads.length, 2);
    assert.ok(reads.every(item => item.maxBytes === 512 * 1024));
  });

  it('parses repeated hashes once while preserving each exact event reference', async () => {
    const text = 'export class Reused {}\n';
    const eventA = makeEvent(1, 'src/a.ts', text, 'create');
    const eventB = makeEvent(2, 'src/a.ts', text);
    const reads: { hash: string; maxBytes: number }[] = [];
    const page = await searchHistoricalSymbol(makeStore([eventA, eventB], new Map([[eventA.contentHash!, text]]), reads), sessionId, 'Reused');
    assert.deepStrictEqual(page.results.map(item => item.sequence), [2, 1]);
    assert.strictEqual(reads.length, 1);
  });

  it('searches legacy sequence-zero file events without rejecting or shifting their evidence', async () => {
    const oldText = 'export function fromLegacyZero() {}';
    const newText = 'export function fromLegacyZero() { return 1; }';
    const events = [makeEvent(0, 'src/legacy.ts', oldText, 'create'), makeEvent(1, 'src/legacy.ts', newText)];
    const contents = new Map(events.map(event => [event.contentHash!, event.sequence === 0 ? oldText : newText]));
    const page = await searchHistoricalSymbol(makeStore(events, contents), sessionId, 'fromLegacyZero');
    assert.deepStrictEqual(page.results.map(item => item.sequence), [1, 0]);
    assert.deepStrictEqual(page.results.map(item => item.contentHash), [hashContent(newText), hashContent(oldText)]);
  });

  it('stops paging at legacy sequence zero when a full event page reaches the history floor', async () => {
    const text = 'export function floorProbe() {}';
    const events = Array.from({ length: 1_000 }, (_, sequence) => makeEvent(sequence, `src/${sequence}.ts`, text, sequence === 0 ? 'create' : 'modify'));
    const page = await searchHistoricalSymbol(makeStore(events, new Map([[hashContent(text), text]])), sessionId, 'floorProbe');
    assert.strictEqual(page.results.length, 200);
    assert.ok(page.limitReached.includes('results'));
  });

  it('applies current exclusions before any blob read, including multi-root-prefixed paths', async () => {
    const text = 'export function hiddenName() {}';
    const event = makeEvent(1, '@abcdef123456/private/hidden.ts', text, 'create');
    const reads: { hash: string; maxBytes: number }[] = [];
    const page = await searchHistoricalSymbol(makeStore([event], new Map([[event.contentHash!, text]]), reads), sessionId, 'hiddenName', {
      multiRootPrefixes: ['abcdef123456'],
      excludePatterns: ['**/private/**'],
    });
    assert.strictEqual(reads.length, 0);
    assert.strictEqual(page.results.length, 0);
    assert.strictEqual(page.truncated, false, 'deliberately excluded files do not make eligible coverage incomplete');
  });

  it('applies exclusions beyond the former rule limit before reading source', async () => {
    const text='export function hiddenName() {}',event=makeEvent(1,'private/hidden.ts',text,'create');
    const reads:{hash:string;maxBytes:number}[]=[];
    const page=await searchHistoricalSymbol(makeStore([event],new Map([[event.contentHash!,text]]),reads),sessionId,'hiddenName',{
      excludePatterns:[...Array.from({length:300},(_,i)=>`unused-${i}`),'private/**'],
    });
    assert.strictEqual(reads.length,0);assert.deepStrictEqual(page.results,[]);
  });

  it('labels malformed syntax, unsupported declarations and unsupported source languages as incomplete coverage', async () => {
    const malformed = 'function {\n';
    const arrow = 'export const callback = () => 1;\n';
    const python = 'def target():\n  return 1\n';
    const dart = 'void target() {}';
    const noExtension = 'function target() {}';
    const events = [makeEvent(1, 'src/malformed.ts', malformed), makeEvent(2, 'src/arrow.ts', arrow), makeEvent(3, 'src/python.py', python), makeEvent(4, 'src/dart.dart', dart), makeEvent(5, 'src/extensionless', noExtension)];
    const contents = new Map(events.map(event => [event.contentHash!, event.path === 'src/malformed.ts' ? malformed : event.path === 'src/arrow.ts' ? arrow : event.path === 'src/python.py' ? python : event.path === 'src/dart.dart' ? dart : noExtension]));
    const page = await searchHistoricalSymbol(makeStore(events, contents), sessionId, 'missing');
    assert.strictEqual(page.results.length, 0);
    assert.strictEqual(page.truncated, true);
    assert.strictEqual(page.syntaxDiagnosticFiles, 1);
    assert.strictEqual(page.unsupportedDeclarations, 1);
    assert.strictEqual(page.unsupportedSourceFiles, 2);
    assert.ok(page.limitReached.includes('syntax-diagnostics'));
    assert.ok(page.limitReached.includes('unsupported-syntax'));
    assert.ok(page.limitReached.includes('unsupported-source'));
  });

  it('skips likely credential blobs before parser execution and marks absent or corrupt content incomplete', async () => {
    const secret = `export const apiKey = "ghp_${'A'.repeat(40)}"; export function hidden() {}`;
    const secretEvent = makeEvent(1, 'src/token.ts', secret);
    const missingEvent = makeEvent(2, 'src/missing.ts', 'export function missing() {}');
    const page = await searchHistoricalSymbol(makeStore([secretEvent, missingEvent], new Map([[secretEvent.contentHash!, secret]]), []), sessionId, 'hidden');
    assert.strictEqual(page.results.length, 0);
    assert.strictEqual(page.credentialLikeBlobs, 1);
    assert.strictEqual(page.unreadableBlobs, 1);
    assert.ok(page.limitReached.includes('credential-like'));
    assert.ok(page.limitReached.includes('unreadable-content'));
  });

  it('reports invalid UTF-8 content as incomplete coverage', async () => {
    const text = 'export function invalidText() {}';
    const event = makeEvent(1, 'src/invalid.ts', text);
    const baseStore = makeStore([event], new Map([[event.contentHash!, text]]));
    const store = Object.assign(Object.create(baseStore), {
      async getContentBounded(): Promise<never> { throw new TypeError('The encoded data was not valid for encoding utf-8'); },
    }) as HistoryStore;
    const page = await searchHistoricalSymbol(store, sessionId, 'invalidText');
    assert.strictEqual(page.results.length, 0);
    assert.strictEqual(page.unreadableBlobs, 1);
    assert.ok(page.limitReached.includes('unreadable-content'));
  });

  it('enforces file-size, blob, aggregate-byte, result, and event-window caps', async () => {
    const large = ' '.repeat(512 * 1024 + 1);
    const textA = 'export function capHit() {}\n';
    const textB = 'export function capHit() { return 2; }\n';
    const events = [makeEvent(1, 'src/a.ts', textA, 'create'), makeEvent(2, 'src/b.ts', textB), makeEvent(3, 'src/large.ts', large)];
    const contents = new Map(events.map(event => [event.contentHash!, event.contentHash === hashContent(large) ? large : event.contentHash === hashContent(textA) ? textA : textB]));
    const sizePage = await searchHistoricalSymbol(makeStore(events, contents), sessionId, 'capHit', { maxEvents: 3 });
    assert.ok(sizePage.limitReached.includes('file-bytes'));
    assert.strictEqual(sizePage.oversizedFiles, 1);

    const blobPage = await searchHistoricalSymbol(makeStore(events.slice(0, 2), contents), sessionId, 'capHit', { maxBlobs: 1 });
    assert.ok(blobPage.limitReached.includes('unique-blobs'));

    const bytePage = await searchHistoricalSymbol(makeStore(events.slice(0, 2), contents), sessionId, 'capHit', { maxTotalBytes: 4 });
    assert.ok(bytePage.limitReached.includes('total-bytes'));

    const resultPage = await searchHistoricalSymbol(makeStore(events.slice(0, 2), contents), sessionId, 'capHit', { maxResults: 1 });
    assert.strictEqual(resultPage.results.length, 1);
    assert.ok(resultPage.limitReached.includes('results'));

    const windowPage = await searchHistoricalSymbol(makeStore(events.slice(0, 2), contents), sessionId, 'capHit', { maxEvents: 2 });
    assert.ok(windowPage.limitReached.includes('event-window'));
  });

  it('rejects invalid names and sessions and propagates cancellation without a partial page', async () => {
    const text = 'export function safeName() {}';
    const event = makeEvent(1, 'src/a.ts', text);
    const store = makeStore([event], new Map([[event.contentHash!, text]]));
    await assert.rejects(searchHistoricalSymbol(store, sessionId, 'not a symbol'), /identifier name/);
    await assert.rejects(searchHistoricalSymbol(store, 'missing-session', 'safeName'), /session is unavailable/);
    await assert.rejects(searchHistoricalSymbol(store, sessionId, 'safeName', { isCancelled: () => true }), /cancelled/);
  });
});
