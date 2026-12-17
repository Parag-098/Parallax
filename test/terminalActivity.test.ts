import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { TerminalActivityStore, TerminalActivityStarted, validateTerminalActivityEntry } from '../src/core/terminalActivity';

const workspaceId = 'a'.repeat(64), sessionId = 'session';
function start(startedAt: number): TerminalActivityStarted {
  return { schemaVersion: 1, kind: 'started', runId: randomUUID(), workspaceId, sessionId, startedAt };
}
describe('terminal activity metadata', () => {
  it('persists observed outcomes without command text or output, and treats missing exit codes as unknown', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-terminal-'));
    try {
      const store = new TerminalActivityStore(root, workspaceId), a = start(100), b = start(200), c = start(300);
      await store.append(a);
      await store.append({ schemaVersion: 1, kind: 'completed', runId: a.runId, workspaceId, endedAt: 110, exitCode: 0 });
      await store.append(b);
      await store.append({ schemaVersion: 1, kind: 'completed', runId: b.runId, workspaceId, endedAt: 210 });
      await store.append(c);
      const rows = await new TerminalActivityStore(root, workspaceId).runs();
      assert.deepStrictEqual(rows.map(row => row.outcome), ['incomplete', 'unknown', 'passed']);
      const raw = await fs.readFile(path.join(root, 'terminal-events-v1.jsonl'), 'utf8');
      assert.ok(!raw.includes('command') && !raw.includes('output'));
      assert.throws(() => validateTerminalActivityEntry({ ...a, command: 'sensitive' }));
      await assert.rejects(store.append({ schemaVersion: 1, kind: 'completed', runId: randomUUID(), workspaceId, endedAt: 500 }));
      await assert.rejects(store.append({ schemaVersion: 1, kind: 'completed', runId: c.runId, workspaceId, endedAt: 299 }));
    } finally { await fs.rm(root, { recursive: true, force: true }); }
  });
  it('serializes separate windows and retains complete run groups within the cap', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-terminal-retention-'));
    try {
      const stores = [new TerminalActivityStore(root, workspaceId, { maxEntries: 4 }), new TerminalActivityStore(root, workspaceId, { maxEntries: 4 })];
      await Promise.all([0, 1].map(async (i) => {
        const a = start(i * 100);
        await stores[i]!.append(a);
        await stores[i]!.append({ schemaVersion: 1, kind: 'completed', runId: a.runId, workspaceId, endedAt: a.startedAt + 1, exitCode: i });
      }));
      const a = start(300);
      await stores[0]!.append(a);
      await stores[0]!.append({ schemaVersion: 1, kind: 'completed', runId: a.runId, workspaceId, endedAt: 301, exitCode: 1 });
      const rows = await stores[1]!.runs();
      assert.strictEqual(rows.length, 2); assert.ok(rows.every(row => row.endedAt !== undefined));
      assert.strictEqual(rows[0]!.outcome, 'failed');
      await assert.rejects(new TerminalActivityStore(root, 'b'.repeat(64)).runs());
    } finally { await fs.rm(root, { recursive: true, force: true }); }
  });
});
