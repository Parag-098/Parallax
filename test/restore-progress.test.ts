import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { hashContent } from '../src/core/content';
import { RestoreCancelledError, restoreWorkspaceGroups } from '../src/core/restore';

describe('Workspace restore progress', () => {
  it('reports global progress across roots and compensates when cancelled', async () => {
    const roots = await Promise.all([0, 1, 2].map(() => fs.mkdtemp(path.join(os.tmpdir(), 'parallax-progress-'))));
    try {
      for (const root of roots) await fs.writeFile(path.join(root, 'file.txt'), 'before');
      const groups = roots.map(root => ({ rootPath: root,
        entries: [{ path: 'file.txt', expectedCurrentHash: hashContent('before'), historicalContent: 'after' }],
        beforeContents: ['before'] }));
      const progress: [number, number][] = [];
      let cancelled = false;
      await assert.rejects(() => restoreWorkspaceGroups(groups, {
        isCancelled: () => cancelled,
        onProgress: (completed, total) => { progress.push([completed, total]); if (completed === 2) cancelled = true; }
      }), RestoreCancelledError);
      assert.deepStrictEqual(progress, [[1, 3], [2, 3]]);
      for (const root of roots) assert.strictEqual(await fs.readFile(path.join(root, 'file.txt'), 'utf8'), 'before');
    } finally {
      for (const root of roots) await fs.rm(root, { recursive: true, force: true });
    }
  });
});
