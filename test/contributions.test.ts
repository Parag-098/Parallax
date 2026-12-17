import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as path from 'path';

describe('VS Code contributions', () => {
 it('declares the history view as a webview for its registered provider', async () => {
  const manifest = JSON.parse(await fs.readFile(path.join(process.cwd(), 'package.json'), 'utf8')) as {
   contributes: { views: Record<string, { id: string; type?: string }[]> };
  };
  const view = manifest.contributes.views.parallax?.find(entry => entry.id === 'parallax.timeline');
  assert.ok(view);
  assert.strictEqual(view.type, 'webview');
 });
});
