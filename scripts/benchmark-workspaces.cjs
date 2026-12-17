// Run after npm run build:extension. All fixtures live in a private OS temp directory.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { inventoryWorkspace } = require('../out/core/inventory.js');
const { HistoryStore } = require('../out/core/store.js');
const { reconstructWorkspaceAt } = require('../out/core/reconstruct.js');

const sizes = [100, 1000, 5000];
const runs = 3;
const workspaceId = 'a'.repeat(64);
const sources = Array.from({ length: 20 }, (_, i) =>
  `// Synthetic module ${i}\nexport function value${i}(): number {\n  return ${i};\n}\n` +
  `// Representative text content ${i}\n`.repeat(16));

async function measure(work) {
  if (global.gc) global.gc();
  const before = process.memoryUsage();
  let peakRss = before.rss;
  const sample = () => { peakRss = Math.max(peakRss, process.memoryUsage().rss); };
  const timer = setInterval(sample, 5);
  const start = performance.now();
  try {
    const result = await work();
    sample();
    return { result, ms: +(performance.now() - start).toFixed(2), sampledRssDelta: peakRss - before.rss };
  } finally {
    clearInterval(timer);
  }
}

async function report(name, work) {
  await work(); // Warm up filesystem and code paths before the measured runs.
  const samples = [];
  for (let i = 0; i < runs; i++) {
    const { ms, sampledRssDelta } = await measure(work);
    samples.push({ ms, sampledRssDelta });
  }
  const times = samples.map(s => s.ms).sort((a, b) => a - b);
  return { name, medianMs: times[Math.floor(times.length / 2)], samples };
}

async function reportAppend(root, count, initial) {
  const samples = [];
  for (let run = 0; run <= runs; run++) {
    const store = new HistoryStore(path.join(root, `append-${count}-${run}`), workspaceId);
    await store.acquireWriterLease();
    try {
      for (const text of sources) await store.storeContent(text);
      const session = await store.startSession();
      const append = (sequence, kind, extra = {}) => store.append({ schemaVersion: 1,
        id: randomUUID(), workspaceId, sessionId: session.id, sequence, timestamp: Date.now(), kind, ...extra }, 10000);
      await append(1, 'session-start');
      await append(2, 'workspace-baseline', { metadata: { files: String(count), complete: 'true' } });
      const work = async () => {
        for (let i = 0; i < 100; i++) {
          const file = `module-0/file-${i % Math.min(count, 50)}.ts`;
          await append(i + 3, 'modify', { path: file, contentHash: initial.files[file] });
        }
      };
      if (run === 0) await work();
      else {
        const { ms, sampledRssDelta } = await measure(work);
        samples.push({ ms, sampledRssDelta });
      }
      await append(103, 'session-end');
      await store.endSession(session);
    } finally {
      await store.releaseWriterLease();
    }
  }
  const times = samples.map(s => s.ms).sort((a, b) => a - b);
  return { name: 'append-100-events', medianMs: times[Math.floor(times.length / 2)], samples };
}

async function fixture(root, count) {
  const workspace = path.join(root, `workspace-${count}`);
  await fs.mkdir(workspace);
  for (let offset = 0; offset < count; offset += 50) {
    const directory = path.join(workspace, `module-${Math.floor(offset / 50)}`);
    await fs.mkdir(directory);
    await Promise.all(Array.from({ length: Math.min(50, count - offset) }, (_, j) =>
      fs.writeFile(path.join(directory, `file-${offset + j}.ts`), sources[(offset + j) % sources.length])));
  }
  return workspace;
}

async function runSize(root, count) {
  const workspace = await fixture(root, count);
  const inventory = async includeContents => {
    const result = await inventoryWorkspace(workspace, [], { includeContents });
    assert.equal(result.complete, true);
    assert.equal(result.filesRead, count);
    assert.equal(Object.keys(result.files).length, count);
    assert.equal(Object.keys(result.contents).length, includeContents ? count : 0);
    return result;
  };
  const initial = await inventory(false);
  const reports = [await report('inventory-references', () => inventory(false)),
    await report('inventory-with-contents', () => inventory(true))];
  const store = new HistoryStore(path.join(root, `history-${count}`), workspaceId);
  await store.acquireWriterLease();
  try {
    const session = await store.startSession();
    for (const text of sources) await store.storeContent(text);
    const append = (sequence, kind, extra = {}) => store.append({ schemaVersion: 1,
      id: randomUUID(), workspaceId, sessionId: session.id, sequence, timestamp: Date.now(), kind, ...extra }, 10000);
    await append(1, 'session-start');
    await append(2, 'workspace-baseline', { metadata: { files: String(count), complete: 'true' } });
    await store.snapshot(session.id, 2, initial.files, true);
    reports.push(await report('reconstruct-workspace', async () => {
      const state = await reconstructWorkspaceAt(store, session.id, 2);
      assert.equal(state.size, count);
    }));
    await append(3, 'session-end');
    await store.endSession(session);
  } finally {
    await store.releaseWriterLease();
  }
  reports.push(await reportAppend(root, count, initial));
  return { files: count, bytes: initial.bytesRead, reports };
}

async function main() {
  const temp = await fs.realpath(os.tmpdir());
  const root = await fs.mkdtemp(path.join(temp, 'parallax-workspace-bench-'));
  const identity = await fs.lstat(root);
  try {
    const results = [];
    for (const size of sizes) results.push(await runSize(root, size));
    console.log(JSON.stringify({ platform: process.platform, arch: process.arch,
      node: process.version, runs, warmup: 1, gc: Boolean(global.gc), results }, null, 2));
  } finally {
    const current = await fs.lstat(root);
    assert.ok(current.isDirectory() && !current.isSymbolicLink());
    assert.equal(current.dev, identity.dev);
    assert.equal(current.ino, identity.ino);
    assert.equal(await fs.realpath(root), root);
    assert.equal(path.dirname(root), temp);
    assert.ok(path.basename(root).startsWith('parallax-workspace-bench-'));
    await fs.rm(root, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
