import { strict as assert } from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { HistoryStore } from '../src/core/store';

describe('read-only checkpoint catalog', () => {
  let root: string;
  const record = (id: string, timestamp: number, workspaceId = 'workspace') => ({
    id, timestamp, workspaceId, sessionId: 'session', sequence: 1, name: 'Checkpoint ' + id,
  });
  const write = async (id: string, value: unknown) =>
    fs.writeFile(path.join(root, 'checkpoint-' + id + '.json'), JSON.stringify(value));
  beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-readonly-checkpoints-')); });
  afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });

  it('pages legacy checkpoints without creating or modifying any storage files', async () => {
    await write('d', record('d', 1));
    await write('b', record('b', 3));
    await write('a', record('a', 3));
    await write('c', record('c', 2));
    const original = await Promise.all((await fs.readdir(root)).sort().map(async name =>
      [name, await fs.readFile(path.join(root, name), 'utf8')]));
    const reader = new HistoryStore(root, 'workspace', true);
    const first = await reader.checkpointsPage(2);
    assert.deepEqual(first.items.map(item => item.id), ['a', 'b']);
    assert.equal(first.hasMore, true);
    assert.equal(first.complete, true);
    assert.deepEqual(first.nextCursor, { timestamp: 3, id: 'b' });
    const second = await reader.checkpointsPage(2, first.nextCursor);
    assert.deepEqual(second.items.map(item => item.id), ['c', 'd']);
    assert.equal(second.hasMore, false);
    assert.equal(second.complete, true);
    const after = await Promise.all((await fs.readdir(root)).sort().map(async name =>
      [name, await fs.readFile(path.join(root, name), 'utf8')]));
    assert.deepEqual(after, original);
  });

  it('marks invalid and foreign records incomplete and honors cancellation', async () => {
    await write('valid', record('valid', 5));
    await write('foreign', record('foreign', 6, 'other'));
    await fs.writeFile(path.join(root, 'checkpoint-broken.json'), '{');
    const reader = new HistoryStore(root, 'workspace', true);
    const page = await reader.checkpointsPage(10);
    assert.deepEqual(page.items.map(item => item.id), ['valid']);
    assert.equal(page.complete, false);
    assert.equal(page.hasMore, false);
    assert.deepEqual(await reader.checkpointsPage(10, undefined, () => true),
      { items: [], hasMore: true, complete: false });
    assert.deepEqual((await fs.readdir(root)).sort(), [
      'checkpoint-broken.json', 'checkpoint-foreign.json', 'checkpoint-valid.json',
    ]);
    await assert.rejects(reader.checkpointsPage(0), /Invalid checkpoint catalog page/);
  });
});
