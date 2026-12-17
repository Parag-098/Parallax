// Exercise the built server with the official MCP SDK and a disposable history.
// Set PARALLAX_MCP_SDK_ROOT to use an isolated npm installation of the SDK.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createRequire } = require('node:module');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '..');
const sdk = process.env.PARALLAX_MCP_SDK_ROOT
  ? createRequire(path.join(path.resolve(process.env.PARALLAX_MCP_SDK_ROOT), 'package.json'))
  : createRequire(path.join(root, 'package.json'));
const { Client } = sdk('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = sdk('@modelcontextprotocol/sdk/client/stdio.js');
const { HistoryStore } = require('../out/core/store.js');
const hash = text => createHash('sha256').update(text).digest('hex');

async function inventory(directory) {
  const result = {};
  async function visit(dir, prefix) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const name = prefix ? `${prefix}/${entry.name}` : entry.name;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) await visit(file, name);
      else if (entry.isFile()) result[name] = hash(await fs.readFile(file));
      else throw Error('Unexpected fixture entry');
    }
  }
  await visit(directory, '');
  return result;
}

async function main() {
  const fixture = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-sdk-acceptance-'));
  const directory = path.join(fixture, 'history'), policy = path.join(fixture, 'policy.json');
  const workspace = hash('isolated MCP acceptance');
  const client = new Client({ name: 'parallax-sdk-acceptance', version: '1.0.0' });
  try {
    await fs.mkdir(directory);
    await fs.writeFile(policy, JSON.stringify({ excludePatterns: ['private/**'], rootPrefixes: [] }));
    const store = new HistoryStore(directory, workspace);
    await store.acquireWriterLease();
    let session;
    try {
      session = await store.startSession();
      const contentHash = await store.storeContent('export const example = 1;\n');
      for (const [sequence, file] of [[1, 'src/example.ts'], [2, 'private/hidden.ts']]) {
        await store.append({ schemaVersion: 1, id: `event-${sequence}`, workspaceId: workspace,
          sessionId: session.id, sequence, timestamp: sequence, kind: 'create', path: file, contentHash }, 1000);
      }
      await store.endSession(session);
    } finally { await store.releaseWriterLease(); }
    const before = await inventory(directory);
    const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'out', 'mcp.js'),
      '--store', directory, '--workspace', workspace, '--policy', policy], stderr: 'pipe' });
    await client.connect(transport);
    assert.equal(client.getServerVersion()?.name, 'parallax-local');
    const listing = await client.listTools();
    assert.ok(listing.tools.length > 0 && listing.tools.every(tool => tool.annotations?.readOnlyHint));
    async function call(name, args) {
      const result = await client.callTool({ name, arguments: args });
      assert.notEqual(result.isError, true);
      return JSON.parse(result.content[0].text).data;
    }
    assert.equal((await call('sessions', { limit: 5 })).items[0].id, session.id);
    const events = await call('events', { sessionId: session.id, limit: 10 });
    assert.deepEqual(events.items.map(item => item.path), ['src/example.ts']);
    const search = await call('search', { sessionId: session.id, query: 'example' });
    assert.equal(search.items.length, 1);
    assert.equal((await client.callTool({ name: 'sessions', arguments: { limit: -1 } })).isError, true);
    await client.close();
    assert.deepEqual(await inventory(directory), before);
    console.log(`MCP SDK session passed: ${listing.tools.length} read-only tools, visible events, search, invalid input, unchanged store.`);
  } finally {
    await client.close().catch(() => undefined);
    await fs.rm(fixture, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
