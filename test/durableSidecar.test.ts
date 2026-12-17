import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { publishDurableSidecar } from '../src/core/durableSidecar';

describe('durable sidecar publication', () => {
  let root: string;
  beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-durable-')); });
  afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });

  it('replaces a complete file and removes staging files', async () => {
    const file = path.join(root, 'records.jsonl');
    await fs.writeFile(file, 'old\\n');
    assert.equal(await publishDurableSidecar(file, 'new\\n'), true);
    assert.equal(await fs.readFile(file, 'utf8'), 'new\\n');
    assert.deepEqual(await fs.readdir(root), ['records.jsonl']);
  });

  it('preserves the previous file when authorization is revoked', async () => {
    const file = path.join(root, 'records.jsonl');
    await fs.writeFile(file, 'old');
    assert.equal(await publishDurableSidecar(file, 'new', async () => false), false);
    assert.equal(await fs.readFile(file, 'utf8'), 'old');
    assert.deepEqual(await fs.readdir(root), ['records.jsonl']);
  });

  it('cleans up staging when publication fails', async () => {
    const destination = path.join(root, 'directory');
    await fs.mkdir(destination);
    await assert.rejects(publishDurableSidecar(destination, 'new'));
    assert.deepEqual(await fs.readdir(root), ['directory']);
    assert.deepEqual(await fs.readdir(destination), []);
  });
});
