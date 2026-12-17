import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { readRestoreCurrentFile } from '../src/core/restore';

describe('restore preview file access', () => {
  it('refuses a symlink target and an outside directory before reading', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-preview-root-'));
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-preview-outside-'));
    try {
      await fs.writeFile(path.join(outside, 'private.txt'), 'outside');
      const directoryLink = path.join(root, 'linked');
      try { await fs.symlink(outside, directoryLink, process.platform === 'win32' ? 'junction' : 'dir'); }
      catch { return; }
      await assert.rejects(() => readRestoreCurrentFile(root, 'linked/private.txt'), /outside|symlink|reparse/i);
      const fileLink = path.join(root, 'alias.txt');
      try { await fs.symlink(path.join(outside, 'private.txt'), fileLink, 'file'); }
      catch { return; }
      await assert.rejects(() => readRestoreCurrentFile(root, 'alias.txt'), /outside|symlink|reparse/i);
      assert.equal(await readRestoreCurrentFile(root, 'missing.txt'), undefined);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
      await fs.rm(outside, { recursive: true, force: true });
    }
  });
});
