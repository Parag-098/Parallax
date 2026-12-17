// Measure verified publication of a disposable history snapshot and event stream.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { HistoryStore } = require('../out/core/store.js');

async function measure(action) {
  const start = performance.now(), rss = process.memoryUsage().rss;
  await action();
  return { ms: +(performance.now() - start).toFixed(2), rssDelta: process.memoryUsage().rss - rss };
}

async function storageBytes(root) {
  let total=0;
  for(const entry of await fs.readdir(root,{withFileTypes:true})){
    const file=path.join(root,entry.name);
    if(entry.isDirectory())total+=await storageBytes(file);
    else if(entry.isFile())total+=(await fs.stat(file)).size;
    else throw new Error('Unexpected benchmark entry');
  }
  return total;
}

async function run(count) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-publication-'));
  const identity = await fs.lstat(root, { bigint: true });
  const store = new HistoryStore(root, 'benchmark');
  try {
    await store.acquireWriterLease();
    const session = await store.startSession(), files = Object.create(null);
    for (let start = 0; start < count; start += 32) {
      await Promise.all(Array.from({ length: Math.min(32, count - start) }, async (_, offset) => {
        const index = start + offset, text = `// ${index}\n` + 'x'.repeat(1024);
        const hash = createHash('sha256').update(text).digest('hex');
        await fs.writeFile(path.join(root, 'content', hash), text, { flag: 'wx' });
        files[`src/file-${index}.ts`] = hash;
      }));
    }
    const seededBytes=await storageBytes(root);
    const snapshot = await measure(() => store.snapshot(session.id, 2, files, true));
    const snapshotBytes=await storageBytes(root);
    const events = await measure(async () => {
      for (let sequence = 1; sequence <= 100; sequence++) {
        await store.append({ schemaVersion: 1, id: randomUUID(), workspaceId: 'benchmark', sessionId: session.id,
          sequence, timestamp: sequence, kind: 'modify', path: 'src/file-0.ts', contentHash: files['src/file-0.ts'] }, 1000);
      }
    });
    const finalBytes=await storageBytes(root);
    return { files: count, bytesPerFile: 'approximately 1 KiB', snapshot, events100: events,
      storage:{seededBytes,snapshotGrowthBytes:snapshotBytes-seededBytes,eventGrowthBytes:finalBytes-snapshotBytes,finalBytes} };
  } finally {
    await store.releaseWriterLease();
    const current = await fs.lstat(root, { bigint: true });
    if (!current.isDirectory() || current.dev !== identity.dev || current.ino !== identity.ino)
      throw new Error('Benchmark directory identity changed; leaving it for inspection');
    await fs.rm(root, { recursive: true, force: true });
  }
}

(async () => {
  const results = [];
  for (const count of [100, 1000, 5000]) results.push(await run(count));
  console.log(JSON.stringify({ node: process.version, platform: process.platform, results }, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });
