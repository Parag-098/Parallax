import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { createOwnedTempDirectory, cleanupOwnedTempDirectory, finishOwnedTempCleanup } from './integration/ownedTempCleanup';

describe('acceptance temporary directory cleanup', () => {
  it('refuses a changed directory identity and removes the owned directory', async () => {
    const { root, identity } = await createOwnedTempDirectory(path.join(os.tmpdir(), 'parallax-cleanup-test-'));
    try {
      await assert.rejects(cleanupOwnedTempDirectory(root, { dev: identity.dev, ino: identity.ino + 1n }),
        /directory changed/);
      assert.ok((await fs.lstat(root)).isDirectory());
    } finally {
      await cleanupOwnedTempDirectory(root, identity);
    }
    await assert.rejects(fs.lstat(root), { code: 'ENOENT' });
  });

  it('propagates cleanup failures with bounded retries', async () => {
    const { root, identity } = await createOwnedTempDirectory(path.join(os.tmpdir(), 'parallax-cleanup-test-'));
    const failure = Object.assign(new Error('busy'), { code: 'EBUSY' });
    try {
      await assert.rejects(cleanupOwnedTempDirectory(root, identity, async (target, options) => {
        assert.strictEqual(target, root);
        assert.strictEqual(options.maxRetries, 1);
        throw failure;
      }), error => error === failure);
    } finally {
      await cleanupOwnedTempDirectory(root, identity);
    }
  });

  it('preserves both host and cleanup failures', async () => {
    const host = new Error('host failed'), cleanup = new Error('cleanup failed');
    await assert.rejects(finishOwnedTempCleanup(async () => { throw cleanup; }, { error: host }), error => {
      assert.ok(error instanceof AggregateError);
      assert.deepStrictEqual(error.errors, [host, cleanup]);
      return true;
    });
  });
});
