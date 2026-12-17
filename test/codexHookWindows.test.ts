import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { createHash } from 'crypto';
import { codexHookSetupSnippet } from '../src/core/codexHookSetup';

describe('Codex Windows hook wrapper', () => {
 it('streams bounded UTF-8 JSON and rejects oversized or malformed input', async function () {
  if (process.platform !== 'win32') { this.skip(); return; }
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-wrapper-'));
  try {
   const output = path.join(root, 'out');
   await fs.mkdir(output);
   await fs.writeFile(path.join(output, 'agentHook.js'),
    "const chunks=[];process.stdin.on('data',c=>chunks.push(c));process.stdin.on('end',()=>{const b=Buffer.concat(chunks);process.stdout.write(JSON.stringify({bytes:b.length,hash:require('crypto').createHash('sha256').update(b).digest('hex')}));});");
   const snippet = JSON.parse(codexHookSetupSnippet(root, path.join(root, 'codex-hook-config-v1.json'))) as {
    hooks: Record<string, {hooks: {commandWindows: string}[]}[]>;
   };
   const command = snippet.hooks.UserPromptSubmit![0]!.hooks[0]!.commandWindows;
   assert.ok(!command.includes('$input -join'));
   const run = (input: string, forceUtf8Preamble = false): string => {
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', (forceUtf8Preamble ? '[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($true); ' : '') + command],
     {input: Buffer.from(input, 'utf8'), encoding:'utf8', timeout: 8000, maxBuffer: 1024 * 1024});
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    return result.stdout;
   };
   const input = JSON.stringify({value:String.fromCharCode(0xe9, 92, 34) + ' { [ ] }', nested:{array:[1,2]}});
   const result = JSON.parse(run(input)) as {bytes:number;hash:string};
   assert.equal(result.bytes, Buffer.byteLength(input));
   assert.equal(result.hash, createHash('sha256').update(input).digest('hex'));
   assert.equal(JSON.parse(run(input, true)).hash, result.hash, 'the child receives no encoding preamble');
   assert.equal(run(JSON.stringify({value:'x'.repeat(32769)})).trim(), '{}');
   assert.equal(run('{} trailing').trim(), '{}');
   assert.equal(run('{invalid').trim(), '{}');
  } finally { await fs.rm(root, {recursive:true,force:true}); }
 });
});
