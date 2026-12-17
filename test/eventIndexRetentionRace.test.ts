import { strict as assert } from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { HistoryEvent } from '../src/core/model';
import { HistoryStore } from '../src/core/store';

describe('event index and retention', () => {
  let root: string;
  const workspaceId = 'a'.repeat(64), sessionId = 'session';
  const file = () => path.join(root, 'events-' + sessionId + '.jsonl');
  const index = () => path.join(root, 'events-' + sessionId + '.idx');
  const event = (sequence: number): HistoryEvent => ({
    schemaVersion: 1, id: 'event-' + sequence, workspaceId, sessionId, sequence,
    timestamp: sequence, kind: 'modify', path: 'src/file.ts',
  });
  const encode = (events: HistoryEvent[]) => events.map(item => JSON.stringify(item) + '\n').join('');
  beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-index-race-')); });
  afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });

  it('does not publish a rebuilt index from a read, even on a writable store', async () => {
    await fs.writeFile(file(), encode(Array.from({ length: 130 }, (_, i) => event(i + 1))));
    const store = new HistoryStore(root, workspaceId);
    await store.acquireWriterLease();
    try {
      assert.deepEqual((await store.eventsBetween(sessionId, 125, 130)).map(item => item.sequence), [126, 127, 128, 129, 130]);
      await assert.rejects(fs.access(index()));
    } finally { await store.releaseWriterLease(); }
  });

  it('rebuilds against the opened event file when retention replaces its pathname', async () => {
    const all = Array.from({ length: 200 }, (_, i) => event(i + 1));
    await fs.writeFile(file(), encode(all));
    const store = new HistoryStore(root, workspaceId, true);
    const injected = store as unknown as { eventIndex: (id: string) => Promise<{ sequence: number; offset: number }[]> };
    injected.eventIndex = async () => {
      const retained = all.slice(64);
      await fs.rename(file(), file() + '.old');
      await fs.writeFile(file(), encode(retained));
      const offset = Buffer.byteLength(encode(retained.filter(item => item.sequence < 128)));
      return [{ sequence: 128, offset }];
    };
    const result = await store.eventsBetween(sessionId, 128, 130);
    assert.deepEqual(result.map(item => item.sequence), [129, 130]);
    await assert.rejects(fs.access(index()));
  });

  it('publishes the retained index under the writer lease after trimming', async () => {
    const all = Array.from({ length: 228 }, (_, i) => event(i + 1));
    await fs.writeFile(file(), encode(all));
    const store = new HistoryStore(root, workspaceId);
    await store.append(event(229), 100);
    const text = await fs.readFile(index(), 'utf8');
    assert.match(text, /^192 \d+\n$/);
    assert.deepEqual((await store.eventsBetween(sessionId, 190, 195)).map(item => item.sequence), [191, 192, 193, 194, 195]);
  });
});
