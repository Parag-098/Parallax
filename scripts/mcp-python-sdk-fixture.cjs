// Seed only the disposable directory supplied by the Python acceptance harness.
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { HistoryStore } = require('../out/core/store.js');
const digest = value => createHash('sha256').update(value).digest('hex');

async function main() {
  const root = process.argv[2];
  if (!root || !path.isAbsolute(root)) throw new Error('Absolute fixture directory required');
  const directory = path.join(root, 'history');
  const workspace = digest('isolated Python MCP acceptance');
  await fs.mkdir(directory);
  await fs.writeFile(path.join(root, 'policy.json'), JSON.stringify({ excludePatterns: ['private/**'], rootPrefixes: [] }));
  const store = new HistoryStore(directory, workspace);
  await store.acquireWriterLease();
  let session;
  try {
    session = await store.startSession();
    const base = { schemaVersion: 1, workspaceId: workspace, sessionId: session.id, timestamp: 1 };
    await store.append({ ...base, id: 'start', sequence: 1, kind: 'session-start' }, 1000);
    await store.append({ ...base, id: 'baseline', sequence: 2, kind: 'workspace-baseline' }, 1000);
    await store.snapshot(session.id, 2, {}, true);
    const visible = await store.storeContent('export const example = 1;\n');
    const hidden = await store.storeContent('excluded fixture content');
    await store.append({ ...base, id: 'visible', sequence: 3, kind: 'create', path: 'src/example.ts', contentHash: visible }, 1000);
    await store.append({ ...base, id: 'hidden', sequence: 4, kind: 'create', path: 'private/hidden.ts', contentHash: hidden }, 1000);
    await store.endSession(session);
  } finally { await store.releaseWriterLease(); }
  process.stdout.write(JSON.stringify({ workspace, session: session.id }));
}
main().catch(() => { process.stderr.write('Could not seed MCP fixture.\n'); process.exitCode = 1; });
