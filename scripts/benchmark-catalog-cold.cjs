// Measure legacy catalog discovery and repeated source-stamp checks in a disposable store.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { createHash } = require('node:crypto');
const { HistoryStore } = require('../out/core/store.js');
const { searchHistory } = require('../out/core/historySearch.js');

async function measure(action) {
  global.gc?.();
  const before = process.memoryUsage().rss, start = performance.now();
  const result = await action();
  return { result, ms: +(performance.now() - start).toFixed(2), rssDelta: process.memoryUsage().rss - before };
}

async function run(count) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-cold-catalog-'));
  const identity = await fs.lstat(root, { bigint: true });
  try {
    for (let start = 0; start < count; start += 40) {
      await Promise.all(Array.from({ length: Math.min(40, count - start) }, async (_, offset) => {
        const index = start + offset, id = 'legacy-' + String(index).padStart(6, '0');
        await fs.writeFile(path.join(root, `session-${id}.json`),
          JSON.stringify({ id, workspaceId: 'benchmark', startedAt: index + 1 }));
      }));
    }
    const store = new HistoryStore(root, 'benchmark');
    const first = await measure(() => store.sessionsPage(100));
    assert.equal(first.result.items.length, 100);
    const indexComplete = async () => {
      const state = JSON.parse(await fs.readFile(path.join(root, 'catalog-v1', 'state.json'), 'utf8'));
      return state.sessions.complete === true;
    };
    let calls = 1, migrationMs = first.ms, indexed = await indexComplete();
    const callLimit = process.argv.includes('--full-migration') ? Math.ceil(count / 32) + 10 : 3;
    while (!indexed && calls < callLimit) {
      const step = await measure(() => store.sessionsPage(100));
      migrationMs += step.ms; calls++; indexed = await indexComplete();
    }
    if (process.argv.includes('--full-migration')) assert.equal(indexed, true, 'catalog migration exceeded its bound');
    const warm = [];
    for (let i = 0; i < 3; i++) {
      const sample = await measure(() => store.sessionsPage(100));
      assert.equal(sample.result.complete, true);
      warm.push({ ms: sample.ms, rssDelta: sample.rssDelta });
    }
    // Seed the same bounded catalog head produced by migration, so indexed
    // source-stamp cost can be measured separately from legacy fallback scans.
    const stateFile = path.join(root, 'catalog-v1', 'state.json');
    const state = JSON.parse(await fs.readFile(stateFile, 'utf8'));
    const sourceStamp = await store.catalogSourceStamp();
    state.sessions = { complete: true, overflow: count > 1000, sourceStamp,
      rows: Array.from({ length: Math.min(count, 1000) }, (_, offset) => {
        const index = count - offset - 1;
        return { timestamp: index + 1, id: 'legacy-' + String(index).padStart(6, '0') };
      }) };
    state.fingerprint = createHash('sha256').update(JSON.stringify({ schemaVersion: 1,
      sessions: state.sessions, checkpoints: state.checkpoints })).digest('hex');
    await fs.writeFile(stateFile, JSON.stringify(state));
    const indexedPages = [];
    for (let i = 0; i < 3; i++) {
      const sample = await measure(() => store.sessionsPage(100));
      assert.equal(sample.result.complete, true);
      assert.equal(sample.result.items[0].startedAt, count);
      indexedPages.push({ ms: sample.ms, rssDelta: sample.rssDelta });
    }
    let checks = 0;
    const cancelled = await measure(() => store.sessionsPage(100, undefined, () => ++checks >= 8));
    assert.equal(cancelled.result.complete, false);
    let search;
    if (process.argv.includes('--search')) {
      // Search beyond the indexed head, including the authoritative fallback pages.
      global.gc?.();
      const initialRss = process.memoryUsage().rss;
      let peakRss = initialRss;
      const sampler = setInterval(() => { peakRss = Math.max(peakRss, process.memoryUsage().rss); }, 10);
      const start = performance.now();
      try {
        const target = 'legacy-000000';
        const page = await searchHistory(store, 'session:' + target);
        assert.equal(page.catalogIncomplete, false);
        assert.ok(page.results.some(result => result.type === 'session' && result.sessionId === target));
        search = { ms: +(performance.now() - start).toFixed(2), peakRssIncrease: Math.max(0, peakRss - initialRss),
          results: page.results.length, scannedSequenceSlots: page.scannedSequenceSlots };
      } finally { clearInterval(sampler); }
    }
    return { sessions: count, firstPageMs: first.ms, firstPageComplete: first.result.complete,
      indexComplete: indexed, migrationCalls: calls, migrationMs: +migrationMs.toFixed(2),
      repeatPageMode: indexed ? 'indexed' : 'legacy-scan', repeatPages: warm,
      seededIndexedPages: indexedPages, cancellationMs: cancelled.ms, ...(search ? { search } : {}) };
  } finally {
    const current = await fs.lstat(root, { bigint: true });
    if (!current.isDirectory() || current.dev !== identity.dev || current.ino !== identity.ino)
      throw new Error('Benchmark directory identity changed; leaving it for inspection');
    await fs.rm(root, { recursive: true, force: true });
  }
}

(async () => {
  const results = [];
  const countArgument = process.argv.find(arg => arg.startsWith('--count='));
  const counts = countArgument ? [Number(countArgument.slice('--count='.length))] : [1000, 5000];
  if (counts.some(count => ![1000, 5000].includes(count))) throw new Error('Choose --count=1000 or --count=5000');
  for (const count of counts) results.push(await run(count));
  console.log(JSON.stringify({ node: process.version, platform: process.platform, results }, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });
