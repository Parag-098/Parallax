import { strict as assert } from 'assert';
import fs = require('fs/promises');
import * as os from 'os';
import * as path from 'path';
import { readBoundedWorkspaceFile, workspaceFileMetadata, WorkspaceFileError } from '../src/core/boundedWorkspaceFile';
import { inventoryWorkspace } from '../src/core/inventory';

describe('identity-bound workspace reads', () => {
  let base: string, root: string, outside: string, directory: string;
  beforeEach(async () => {
    base = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-bound-read-'));
    root = path.join(base, 'root');
    outside = path.join(base, 'outside');
    directory = path.join(root, 'nested');
    await fs.mkdir(directory, { recursive: true });
    await fs.mkdir(outside);
    await fs.writeFile(path.join(directory, 'file.ts'), 'inside');
    await fs.writeFile(path.join(outside, 'file.ts'), 'secret');
  });
  afterEach(async () => { await fs.rm(base, { recursive: true, force: true }); });

  it('bounds reads and rejects changes since metadata capture', async () => {
    const metadata = await workspaceFileMetadata(root, 'nested/file.ts');
    assert.equal((await readBoundedWorkspaceFile(root, 'nested/file.ts', 6, metadata)).toString(), 'inside');
    await assert.rejects(readBoundedWorkspaceFile(root, 'nested/file.ts', 5),
      (error: unknown) => error instanceof WorkspaceFileError && error.code === 'SIZE_LIMIT');
    await fs.writeFile(path.join(directory, 'file.ts'), 'changed');
    await assert.rejects(readBoundedWorkspaceFile(root, 'nested/file.ts', 100, metadata),
      (error: unknown) => error instanceof WorkspaceFileError && error.code === 'FILE_CHANGED');
    await assert.rejects(readBoundedWorkspaceFile(root, '../outside/file.ts', 100),
      (error: unknown) => error instanceof WorkspaceFileError && error.code === 'UNSAFE_PATH');
  });

  async function swapAncestorAtOpen(work: () => Promise<void>): Promise<boolean> {
    // Probe junction support before installing the deterministic open hook.
    const probe = path.join(base, 'probe');
    try { await fs.symlink(outside, probe, process.platform === 'win32' ? 'junction' : 'dir'); }
    catch (error) {
      if (['EPERM', 'EACCES', 'ENOTSUP'].includes((error as NodeJS.ErrnoException).code ?? '')) return false;
      throw error;
    }
    if (process.platform === 'win32') await fs.rmdir(probe); else await fs.unlink(probe);
    const originalOpen = fs.open;
    const descriptor = Object.getOwnPropertyDescriptor(fs, 'open')!;
    const originalDirectory = path.join(root, 'original');
    const target = path.join(directory, 'file.ts');
    let intercepted = false;
    Object.defineProperty(fs, 'open', { ...descriptor, value: async (...args: Parameters<typeof fs.open>) => {
      if (String(args[0]) !== target || intercepted) return originalOpen(...args);
      intercepted = true;
      await fs.rename(directory, originalDirectory);
      try {
        await fs.symlink(outside, directory, process.platform === 'win32' ? 'junction' : 'dir');
        try { return await originalOpen(...args); }
        finally { if (process.platform === 'win32') await fs.rmdir(directory); else await fs.unlink(directory); }
      } finally { await fs.rename(originalDirectory, directory); }
    }});
    try { await work(); assert.equal(intercepted, true); }
    finally { Object.defineProperty(fs, 'open', descriptor); }
    return true;
  }

  it('rejects an ancestor swap and restoration during inventory open', async () => {
    await swapAncestorAtOpen(async () => {
      const result = await inventoryWorkspace(root, []);
      assert.equal(result.complete, false);
      assert.equal(result.contents['nested/file.ts'], undefined);
      assert.equal(result.files['nested/file.ts'], undefined);
    });
  });

  it('binds Linux descriptor paths even when the outside file is a hard link', async function () {
    if (process.platform !== 'linux') this.skip();
    await fs.unlink(path.join(outside, 'file.ts'));
    await fs.link(path.join(directory, 'file.ts'), path.join(outside, 'file.ts'));
    await swapAncestorAtOpen(async () => {
      await assert.rejects(readBoundedWorkspaceFile(root, 'nested/file.ts', 100),
        (error: unknown) => error instanceof WorkspaceFileError && error.code === 'UNSAFE_PATH');
    });
  });
});
