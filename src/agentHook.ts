import * as fs from 'fs/promises';
import * as path from 'path';
import { constants as fsConstants } from 'fs';
import { createHash } from 'crypto';
import { Readable } from 'stream';
import { AgentActivityStore, MAX_AGENT_HOOK_INPUT_BYTES, parseCodexHookEvent } from './core/agentActivity';
import { CodexToolActivityStore, parseCodexToolObservation } from './core/codexToolActivity';

const HASH = /^[a-f0-9]{64}$/;
const MAX_CONFIG_BYTES = 4096;
const MAX_CONTROL_BYTES = 1024;
const MAX_CONTROL_AGE_MS = 20_000;

interface CodexHookConfig { schemaVersion: 1; adapter: 'codex'; workspaceId: string; rootPathHash: string; }
interface AgentHookControl { schemaVersion: 1; workspaceId: string; enabled: true; updatedAt: number; }

/** Entry point for Codex command hooks. All failures are neutral to Codex and produce no persisted raw input. */
export async function runCodexAgentHook(argv: readonly string[], stdin: NodeJS.ReadableStream, stdout: NodeJS.WritableStream): Promise<void> {
  try {
    const configPath = parseConfigArgument(argv);
    if (configPath) {
      const config = await readCodexHookConfig(configPath);
      if (config) {
        const bytes = await readBoundedStdin(stdin, MAX_AGENT_HOOK_INPUT_BYTES);
        if (bytes) {
          const input = JSON.parse(bytes.toString('utf8')) as unknown;
          if (await hookRootMatches(config.rootPathHash, input)) {
            const isTool = !!input && typeof input === 'object' && (input as Record<string,unknown>).hook_event_name === 'PostToolUse';
            // Recording can be disabled or the workspace configuration replaced while stdin is pending.
            const authorized = async (): Promise<boolean> => {
              const current = await readCodexHookConfig(configPath);
              return !!current && current.workspaceId === config.workspaceId && current.rootPathHash === config.rootPathHash &&
                !!await readEnabledControl(path.dirname(configPath), current.workspaceId) &&
                (!isTool || !!await readToolEnabledControl(path.dirname(configPath), current.workspaceId));
            };
            if (await authorized()) {
              if (isTool) await new CodexToolActivityStore(path.dirname(configPath), config.workspaceId)
                .append(parseCodexToolObservation(input, config.workspaceId), authorized);
              else await new AgentActivityStore(path.dirname(configPath), config.workspaceId)
                .append(parseCodexHookEvent(input, config.workspaceId), authorized);
            }
          }
        }
      } else {
        await readBoundedStdin(stdin, MAX_AGENT_HOOK_INPUT_BYTES);
      }
    } else {
      await readBoundedStdin(stdin, MAX_AGENT_HOOK_INPUT_BYTES);
    }
  } catch {
    // Hook failure must not alter permission decisions, tool input, or model context.
  }
  stdout.write('{}\n');
}

function parseConfigArgument(argv: readonly string[]): string | undefined {
  if (argv.length !== 2 || argv[0] !== '--config' || typeof argv[1] !== 'string' || !argv[1] || argv[1].length > 4096) return undefined;
  return path.resolve(argv[1]);
}

async function readCodexHookConfig(file: string): Promise<CodexHookConfig | undefined> {
  if (path.basename(file) !== 'codex-hook-config-v1.json') return undefined;
  const value = await readBoundedJson(file, MAX_CONFIG_BYTES);
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  if (Object.keys(row).length !== 4 || Object.keys(row).some(key => !['schemaVersion', 'adapter', 'workspaceId', 'rootPathHash'].includes(key)) ||
      row.schemaVersion !== 1 || row.adapter !== 'codex' || typeof row.workspaceId !== 'string' || !HASH.test(row.workspaceId) ||
      typeof row.rootPathHash !== 'string' || !HASH.test(row.rootPathHash)) return undefined;
  return row as unknown as CodexHookConfig;
}

export async function readEnabledControl(root: string, workspaceId: string): Promise<AgentHookControl | undefined> {
  return readNamedControl(root, workspaceId, 'agent-hook-control-v1.json');
}
async function readToolEnabledControl(root:string,workspaceId:string):Promise<AgentHookControl|undefined>{
  return readNamedControl(root,workspaceId,'codex-tool-control-v1.json');
}
async function readNamedControl(root:string,workspaceId:string,name:string):Promise<AgentHookControl|undefined>{
  const value = await readBoundedJson(path.join(root, name), MAX_CONTROL_BYTES);
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>, now = Date.now();
  if (Object.keys(row).length !== 4 || Object.keys(row).some(key => !['schemaVersion', 'workspaceId', 'enabled', 'updatedAt'].includes(key)) ||
      row.schemaVersion !== 1 || row.workspaceId !== workspaceId || row.enabled !== true || !Number.isSafeInteger(row.updatedAt) ||
      Number(row.updatedAt) > now + 5000 || now - Number(row.updatedAt) > MAX_CONTROL_AGE_MS) return undefined;
  return row as unknown as AgentHookControl;
}

export async function readBoundedJson(file: string, maxBytes: number): Promise<unknown> {
  let handle;
  try { handle = await fs.open(file, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0)); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
  try {
    const before = await handle.stat();
    if (!before.isFile() || before.size > maxBytes) return undefined;
    const bytes = Buffer.alloc(before.size); let offset = 0;
    while (offset < bytes.length) { const result = await handle.read(bytes, offset, bytes.length - offset, offset); if (!result.bytesRead) return undefined; offset += result.bytesRead; }
    const after = await handle.stat();
    if (after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs) return undefined;
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown;
  } finally { await handle.close(); }
}

export async function hookRootMatches(expectedHash: string, input: unknown): Promise<boolean> {
  // `cwd` is used only for exact-root validation; it never enters the sidecar.
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
  const cwd = (input as Record<string, unknown>).cwd;
  if (typeof cwd !== 'string' || !cwd || cwd.length > 4096 || !path.isAbsolute(cwd)) return false;
  const real = await fs.realpath(cwd), stat = await fs.stat(real);
  if (!stat.isDirectory()) return false;
  return createHash('sha256').update(real, 'utf8').digest('hex') === expectedHash;
}

/** Codex can leave the pipe open after writing its JSON object. */
export function readBoundedStdin(stream: NodeJS.ReadableStream, maxBytes: number): Promise<Buffer | undefined> {
  return new Promise(resolve => {
    const chunks: Buffer[] = [];
    let length = 0, depth = 0, started = false, quoted = false, escaped = false, finished = false;
    const timer = setTimeout(() => finish(), 1000);
    function finish(bytes?: Buffer): void {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      stream.removeListener('data', onData);
      stream.removeListener('end', onEnd);
      stream.removeListener('error', onError);
      stream.pause();
      if (stream instanceof Readable) stream.destroy();
      resolve(bytes);
    }
    function onEnd(): void { finish(); }
    function onError(): void { finish(); }
    function onData(chunk: Buffer | string): void {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      length += bytes.length;
      if (length > maxBytes) { finish(); return; }
      chunks.push(bytes);
      for (let i = 0; i < bytes.length; i++) {
        const byte = bytes[i]!;
        if (!started) {
          if (byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d) continue;
          if (byte !== 0x7b) { finish(); return; }
          started = true; depth = 1; continue;
        }
        if (quoted) {
          if (escaped) escaped = false;
          else if (byte === 0x5c) escaped = true;
          else if (byte === 0x22) quoted = false;
        } else if (byte === 0x22) quoted = true;
        else if (byte === 0x7b || byte === 0x5b) depth++;
        else if (byte === 0x7d || byte === 0x5d) {
          depth--;
          if (depth === 0) {
            for (let j = i + 1; j < bytes.length; j++) {
              const tail = bytes[j]!;
              if (tail !== 0x20 && tail !== 0x09 && tail !== 0x0a && tail !== 0x0d) { finish(); return; }
            }
            finish(Buffer.concat(chunks, length)); return;
          }
        }
      }
    }
    stream.on('error', onError);
    stream.on('end', onEnd);
    stream.on('data', onData);
  });
}

if (require.main === module) void runCodexAgentHook(process.argv.slice(2), process.stdin, process.stdout);
