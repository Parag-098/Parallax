// Measure actual incremental migration of 5,000 legacy session metadata files.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const build = path.resolve(process.env.PARALLAX_BENCHMARK_BUILD || 'out');
const { HistoryStore } = require(path.join(build, 'core/store.js'));
const COUNT = 5000;
const MAX_CALLS = Math.ceil(COUNT / 32) + 10;
const MAX_MS = 15 * 60 * 1000;

(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-catalog-migration-'));
  const identity = await fs.lstat(root, { bigint: true });
  try {
    for (let start = 0; start < COUNT; start += 40) {
      await Promise.all(Array.from({ length: Math.min(40, COUNT - start) }, async (_, offset) => {
        const index = start + offset, id = 'legacy-' + String(index).padStart(6, '0');
        await fs.writeFile(path.join(root, 'session-' + id + '.json'),
          JSON.stringify({ id, workspaceId: 'benchmark', startedAt: index + 1 }));
      }));
    }
    const store = new HistoryStore(root, 'benchmark');
    global.gc?.();
    const initialRss = process.memoryUsage().rss;
    let peakRss = initialRss, calls = 0, firstPageMs, stateComplete = false;
    const sampler = setInterval(() => { peakRss = Math.max(peakRss, process.memoryUsage().rss); }, 10);
    const start = performance.now();
    try {
      while (!stateComplete && calls < MAX_CALLS && performance.now() - start < MAX_MS) {
        const callStart = performance.now();
        const page = await store.sessionsPage(100);
        if (calls === 0) firstPageMs = +(performance.now() - callStart).toFixed(2);
        assert.equal(page.items.length, 100);
        calls++;
        const state = JSON.parse(await fs.readFile(path.join(root, 'catalog-v1', 'state.json'), 'utf8'));
        stateComplete = state.sessions.complete === true;
        if (calls % 25 === 0) process.stderr.write('Migration calls: ' + calls + '\n');
      }
      peakRss = Math.max(peakRss, process.memoryUsage().rss);
      const migrationMs = +(performance.now() - start).toFixed(2);
      assert.equal(stateComplete, true, 'Migration exceeded its call or time bound');
      const indexedStart = performance.now();
      const indexed = await store.sessionsPage(100);
      const indexedPageMs = +(performance.now() - indexedStart).toFixed(2);
      assert.equal(indexed.complete, true);
      assert.equal(indexed.items[0].startedAt, COUNT);
      console.log(JSON.stringify({ measuredAt: new Date().toISOString(), node: process.version,
        platform: process.platform, arch: process.arch, cpu: os.cpus()[0]?.model, sessions: COUNT,
        calls, firstPageMs, migrationMs, indexedPageMs, initialRss, peakRss,
        peakRssIncrease: peakRss - initialRss, gcAvailable: typeof global.gc === 'function',
        cache: 'OS cache uncontrolled; metadata files were just written',
        scope: 'Wall time includes page queries and reading migration state; excludes fixture creation and cleanup'
      }, null, 2));
    } finally { clearInterval(sampler); }
  } finally {
    const current = await fs.lstat(root, { bigint: true });
    if (!current.isDirectory() || current.dev !== identity.dev || current.ino !== identity.ino)
      throw new Error('Benchmark directory identity changed; leaving it for inspection');
    await fs.rm(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
