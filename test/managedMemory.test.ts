import { strict as assert } from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { hashContent } from '../src/core/content';
import { DevelopmentMemoryStore } from '../src/core/developmentMemory';
import { manageMemory } from '../src/core/managedMemory';
import { HistoryStore } from '../src/core/store';

describe('confirmed memory management', () => {
  it('rechecks policy after waiting for the write lock on add and removal', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-memory-policy-'));
    const directory = path.join(root, 'history'), workspaceId = hashContent('memory policy');
    await fs.mkdir(directory);
    const history = new HistoryStore(directory, workspaceId);
    try {
      const session = await history.startSession();
      for (const [sequence, kind] of [[1, 'session-start'], [2, 'workspace-baseline'], [3, 'checkpoint']] as const)
        await history.append({ schemaVersion: 1, id: 'event-' + sequence, workspaceId, sessionId: session.id,
          sequence, timestamp: sequence, kind }, 1000);
      const config = { directory, workspaceId, patterns: [], rootPrefixes: [] };
      const draft = { text: 'Remember the parser', evidence: { kind: 'event', sessionId: session.id, sequence: 3, eventId: 'event-3' } };
      const preview = await manageMemory(config, 'add', draft);
      assert.ok('confirmation' in preview);
      const memory = new DevelopmentMemoryStore(directory, workspaceId);
      const memoryDir = path.join(directory, 'memory-v1'), lock = path.join(memoryDir, '.write-lock');
      await fs.mkdir(memoryDir);
      await fs.mkdir(lock);
      let revoked = false;
      const policy = async () => { if (revoked) throw new Error('Policy changed'); };
      const adding = manageMemory(config, 'add', draft, preview.confirmation, policy);
      const rejectedAdd = assert.rejects(adding, /Policy changed/);
      await new Promise(resolve => setTimeout(resolve, 150));
      revoked = true;
      await fs.rmdir(lock);
      await rejectedAdd;
      assert.deepEqual((await memory.list()).notes, []);
      revoked = false;
      const added = await manageMemory(config, 'add', draft, preview.confirmation, policy);
      assert.ok('id' in added);
      const removal = await manageMemory(config, 'remove', added.id);
      assert.ok('confirmation' in removal);
      await fs.mkdir(lock);
      const removing = manageMemory(config, 'remove', added.id, removal.confirmation, policy);
      const rejectedRemove = assert.rejects(removing, /Policy changed/);
      await new Promise(resolve => setTimeout(resolve, 150));
      revoked = true;
      await fs.rmdir(lock);
      await rejectedRemove;
      assert.equal((await memory.list()).notes.length, 1);
    } finally {
      await history.releaseWriterLease();
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it('does not expose notes through hardlinks', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-memory-link-'));
    const workspaceId = hashContent('memory links');
    try {
      const first = path.join(root, 'first'), second = path.join(root, 'second');
      await fs.mkdir(first); await fs.mkdir(second);
      const memory = new DevelopmentMemoryStore(first, workspaceId);
      const note = await memory.add('Local note', { kind: 'verification', runId: 'run-1' }, async () => true);
      await fs.mkdir(path.join(second, 'memory-v1'));
      await fs.link(path.join(first, 'memory-v1', note.id + '.json'), path.join(second, 'memory-v1', note.id + '.json'));
      const result = await new DevelopmentMemoryStore(second, workspaceId).list();
      assert.deepEqual(result.notes, []);
      assert.equal(result.unavailable, 1);
    } finally { await fs.rm(root, { recursive: true, force: true }); }
  });

  it('previews, validates evidence, confirms changes and refuses changed requests', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-managed-memory-'));
    const directory = path.join(root, 'history'), workspaceId = hashContent('managed memory');
    await fs.mkdir(directory);
    const store = new HistoryStore(directory, workspaceId);
    try {
      const session = await store.startSession();
      for (const [sequence, kind] of [[1, 'session-start'], [2, 'workspace-baseline'], [3, 'checkpoint']] as const) {
        await store.append({ schemaVersion: 1, id: 'event-' + sequence, workspaceId, sessionId: session.id,
          sequence, timestamp: sequence, kind }, 1000);
      }
      const config = { directory, workspaceId, patterns: [], rootPrefixes: [] };
      const draft = { text: 'Review the parser decision', category: 'decision',
        evidence: { kind: 'event', sessionId: session.id, sequence: 3, eventId: 'event-3' } };
      const preview = await manageMemory(config, 'add', draft);
      assert.ok('confirmation' in preview);
      assert.deepEqual((await new DevelopmentMemoryStore(directory, workspaceId).list()).notes, []);
      await assert.rejects(manageMemory(config, 'add', { ...draft, text: 'Changed' }, preview.confirmation), /changed/);
      await assert.rejects(manageMemory(config, 'add', { ...draft, evidence: { ...draft.evidence, eventId: 'missing' } }), /unavailable/);
      await assert.rejects(manageMemory(config, 'add', { ...draft, text: 'ghp_' + 'A'.repeat(36) }), /Invalid/);
      const added = await manageMemory(config, 'add', draft, preview.confirmation);
      assert.ok('id' in added);
      const removal = await manageMemory(config, 'remove', added.id);
      assert.ok('confirmation' in removal);
      await assert.rejects(manageMemory(config, 'remove', added.id, '0'.repeat(64)), /changed/);
      await manageMemory(config, 'remove', added.id, removal.confirmation);
      assert.deepEqual((await new DevelopmentMemoryStore(directory, workspaceId).list()).notes, []);
      const policy = path.join(root, 'policy.json'), request = path.join(root, 'request.json');
      await fs.writeFile(policy, JSON.stringify({ excludePatterns: [], rootPrefixes: [] }));
      await fs.writeFile(request, JSON.stringify(draft));
      const run = promisify(execFile);
      const result = JSON.parse((await run(process.execPath, [path.join(__dirname, '../src/manage.js'), 'memory-add-preview',
        '--store', directory, '--workspace', workspaceId, '--policy', policy, '--request', request])).stdout) as { confirmation: string };
      assert.match(result.confirmation, /^[a-f0-9]{64}$/);
    } finally {
      await store.releaseWriterLease();
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});
