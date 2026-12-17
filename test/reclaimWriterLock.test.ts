import { strict as assert } from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { reclaimDeadWriterLock } from '../src/core/reclaimWriterLock';

describe('writer lock reclamation', () => {
  let root: string, lock: string, claim: string;
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-reclaim-'));
    lock = path.join(root, 'writer.lock'); claim = lock + '.reclaim';
  });
  afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });
  it('preserves live and ownerless locks regardless of age', async () => {
    for (const content of [JSON.stringify({ token: 'live', pid: process.pid, host: os.hostname() }), '{']) {
      await fs.writeFile(lock, content);
      const old = new Date(0); await fs.utimes(lock, old, old);
      await reclaimDeadWriterLock(lock, claim);
      assert.equal(await fs.readFile(lock, 'utf8'), content);
    }
  });
  it('reclaims a verified dead owner but preserves an existing claim', async () => {
    const content = JSON.stringify({ token: 'dead', pid: 2147483647, host: os.hostname() });
    await fs.writeFile(lock, content); await fs.mkdir(claim);
    await reclaimDeadWriterLock(lock, claim);
    assert.equal(await fs.readFile(lock, 'utf8'), content);
    await fs.rmdir(claim); await reclaimDeadWriterLock(lock, claim);
    await assert.rejects(fs.stat(lock), { code: 'ENOENT' });
  });
});
