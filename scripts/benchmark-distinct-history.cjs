// Bounded PERF-001 workload. Compile the extension first. See docs/benchmarks/distinct-history.md.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { createHash } = require('node:crypto');

const build = path.resolve(process.env.PARALLAX_BENCHMARK_BUILD || 'out');
const { HistoryStore } = require(path.join(build, 'core/store.js'));
const { searchHistoricalContent } = require(path.join(build, 'core/historicalContentSearch.js'));
const BLOB_COUNT = 128;
const BLOB_BYTES = 256 * 1024;
const SESSION_COUNT = 5000;
const REPEATS = 3;

async function measure(action) {
  global.gc?.();
  const initialRss = process.memoryUsage().rss;
  let peakRss = initialRss;
  const sampler = setInterval(() => { peakRss = Math.max(peakRss, process.memoryUsage().rss); }, 10);
  const start = performance.now();
  try {
    const result = await action();
    peakRss = Math.max(peakRss, process.memoryUsage().rss);
    return { result, ms: +(performance.now() - start).toFixed(2), peakRss, peakRssIncrease: peakRss - initialRss };
  } finally { clearInterval(sampler); }
}

function metrics(sample) {
  return { ms: sample.ms, peakRss: sample.peakRss, peakRssIncrease: sample.peakRssIncrease };
}

async function distinctContent(root) {
  await fs.mkdir(root);
  const store = new HistoryStore(root, 'benchmark');
  const session = await store.startSession();
  const base = { schemaVersion: 1, workspaceId: 'benchmark', sessionId: session.id };
  await store.append({ ...base, id: 'start', sequence: 1, timestamp: 1, kind: 'session-start' }, 1000);
  await store.append({ ...base, id: 'baseline', sequence: 2, timestamp: 2, kind: 'workspace-baseline' }, 1000);
  const files = {};
  const hashes = new Set();
  for (let index = 0; index < BLOB_COUNT; index++) {
    const prefix = 'needle ' + String(index).padStart(4, '0') + ' ';
    const content = prefix + 'x'.repeat(BLOB_BYTES - prefix.length);
    const hash = await store.storeContent(content);
    hashes.add(hash);
    files['src/file-' + index + '.txt'] = hash;
  }
  assert.equal(hashes.size, BLOB_COUNT);
  await store.snapshot(session.id, 2, files, true);
  const samples = [];
  for (let index = 0; index <= REPEATS; index++) {
    const sample = await measure(() => searchHistoricalContent(store, 'needle'));
    assert.equal(sample.result.blobsRead, BLOB_COUNT);
    assert.equal(sample.result.bytesRead, BLOB_COUNT * BLOB_BYTES);
    assert.equal(sample.result.results.length, BLOB_COUNT);
    assert.equal(sample.result.truncated, false);
    samples.push({ ...metrics(sample), blobsRead: sample.result.blobsRead, bytesRead: sample.result.bytesRead });
  }
  return { distinctBlobs: BLOB_COUNT, bytesPerBlob: BLOB_BYTES, firstRead: samples[0], repeatReads: samples.slice(1) };
}

async function catalog(root) {
  await fs.mkdir(root);
  // Legacy metadata only. Bound parallel writes to avoid exhausting file handles.
  for (let start = 0; start < SESSION_COUNT; start += 40) {
    await Promise.all(Array.from({ length: Math.min(40, SESSION_COUNT - start) }, async (_, offset) => {
      const index = start + offset, id = 'legacy-' + String(index).padStart(6, '0');
      await fs.writeFile(path.join(root, 'session-' + id + '.json'),
        JSON.stringify({ id, workspaceId: 'benchmark', startedAt: index + 1 }));
    }));
  }
  const store = new HistoryStore(root, 'benchmark');
  const legacy = [];
  for (let index = 0; index <= REPEATS; index++) {
    const sample = await measure(() => store.sessionsPage(100));
    assert.equal(sample.result.items.length, 100);
    legacy.push({ ...metrics(sample), complete: sample.result.complete, hasMore: sample.result.hasMore });
  }
  // Construct the same bounded indexed head used by the catalog benchmark.
  // This isolates steady-state indexed reads from the cost of migrating 5,000 files.
  const stateFile = path.join(root, 'catalog-v1', 'state.json');
  const state = JSON.parse(await fs.readFile(stateFile, 'utf8'));
  const sourceStamp = await store.catalogSourceStamp();
  state.sessions = { complete: true, overflow: true, sourceStamp,
    rows: Array.from({ length: 1000 }, (_, offset) => {
      const index = SESSION_COUNT - offset - 1;
      return { timestamp: index + 1, id: 'legacy-' + String(index).padStart(6, '0') };
    }) };
  state.fingerprint = createHash('sha256').update(JSON.stringify({
    schemaVersion: 1, sessions: state.sessions, checkpoints: state.checkpoints
  })).digest('hex');
  await fs.writeFile(stateFile, JSON.stringify(state));
  const indexed = [];
  for (let index = 0; index < REPEATS; index++) {
    const sample = await measure(() => store.sessionsPage(100));
    assert.equal(sample.result.complete, true);
    assert.equal(sample.result.items[0].startedAt, SESSION_COUNT);
    indexed.push(metrics(sample));
  }
  return { sessions: SESSION_COUNT, pageSize: 100, firstLegacyPage: legacy[0],
    repeatedLegacyPages: legacy.slice(1), seededIndexedPages: indexed };
}

(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-distinct-history-'));
  const identity = await fs.lstat(root, { bigint: true });
  try {
    const content = await distinctContent(path.join(root, 'content-workload'));
    const sessions = await catalog(path.join(root, 'catalog-workload'));
    console.log(JSON.stringify({ measuredAt: new Date().toISOString(), node: process.version,
      platform: process.platform, arch: process.arch, cpu: os.cpus()[0]?.model,
      totalMemoryBytes: os.totalmem(), gcAvailable: typeof global.gc === 'function',
      cache: 'OS cache uncontrolled; fixtures were just written', content, catalog: sessions }, null, 2));
  } finally {
    const current = await fs.lstat(root, { bigint: true });
    if (!current.isDirectory() || current.dev !== identity.dev || current.ino !== identity.ino)
      throw new Error('Benchmark directory identity changed; leaving it for inspection');
    await fs.rm(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
