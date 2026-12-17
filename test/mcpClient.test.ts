import { strict as assert } from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { hashContent } from '../src/core/content';

describe('MCP SDK interoperability', () => {
  it('negotiates a real stdio session and reads tools without modifying the store', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-mcp-client-'));
    const store = path.join(root, 'store'), policy = path.join(root, 'policy.json');
    const workspace = hashContent('MCP client fixture');
    await fs.mkdir(store);
    await fs.writeFile(policy, JSON.stringify({ excludePatterns: [], rootPrefixes: [] }));
    const client = new Client({ name: 'parallax-interoperability-test', version: '1.0.0' });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [path.join(__dirname, '../src/mcp.js'), '--store', store, '--workspace', workspace, '--policy', policy],
      stderr: 'pipe',
    });
    try {
      await client.connect(transport);
      assert.equal(client.getServerVersion()?.name, 'parallax-local');
      const tools = await client.listTools();
      assert.ok(tools.tools.some(tool => tool.name === 'sessions'));
      assert.ok(tools.tools.every(tool => tool.annotations?.readOnlyHint === true));
      const response = await client.callTool({ name: 'sessions', arguments: { limit: 5 } });
      assert.notEqual(response.isError, true);
      const content = response.content as { type: string; text: string }[];
      assert.equal(content[0]?.type, 'text');
      const result = JSON.parse(content[0]!.text) as { operation: string };
      assert.equal(result.operation, 'sessions');
      const invalid = await client.callTool({ name: 'sessions', arguments: { limit: -1 } });
      assert.equal(invalid.isError, true);
      assert.deepEqual(await fs.readdir(store), []);
    } finally {
      await client.close().catch(() => undefined);
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});
