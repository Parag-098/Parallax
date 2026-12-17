import { publishDurableSidecar } from './durableSidecar';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as os from 'os';
import { constants as fsConstants } from 'fs';
import { createHash, randomUUID } from 'crypto';

export type AgentActivityObservation = AgentTurnStarted | AgentTurnEnded;
export interface AgentTurnStarted {
  schemaVersion: 1;
  adapter: 'codex';
  adapterVersion: 1;
  kind: 'turn-started';
  observationId: string;
  workspaceId: string;
  providerSessionKey: string;
  turnKey: string;
  observedAt: number;
}
export interface AgentTurnEnded {
  schemaVersion: 1;
  adapter: 'codex';
  adapterVersion: 1;
  kind: 'turn-ended';
  observationId: string;
  workspaceId: string;
  providerSessionKey: string;
  turnKey: string;
  observedAt: number;
  endKind: 'stopped' | 'interrupted';
}

export type AgentTurnState = 'open' | 'stopped' | 'interrupted' | 'incomplete';
export interface AgentTurnSummary {
  providerSessionKey: string;
  turnKey: string;
  startedAt: number;
  endedAt?: number;
  durationMs?: number;
  state: AgentTurnState;
}

interface AgentActivityLockOwner { token?: string; pid?: number; host?: string; }
interface AgentActivityLockSnapshot { owner?: AgentActivityLockOwner; dev: number; ino: number; size: number; mtimeMs: number; ctimeMs: number; }

export const MAX_AGENT_HOOK_INPUT_BYTES = 32 * 1024;
export const MAX_AGENT_ACTIVITY_ENTRIES = 2000;
export const MAX_AGENT_ACTIVITY_BYTES = 4 * 1024 * 1024;
export const MAX_AGENT_ACTIVITY_TIMELINE_TURNS = 100;
const MAX_ENTRY_BYTES = 4096;
const MAX_DATE_TIMESTAMP = 8_640_000_000_000_000;
const HASH = /^[a-f0-9]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Convert only documented Codex lifecycle fields to a minimal local observation. */
export function parseCodexHookEvent(value: unknown, workspaceId: string, observedAt = Date.now()): AgentActivityObservation {
  if (!HASH.test(workspaceId) || !isTimestamp(observedAt) || !value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Invalid Codex hook input');
  }
  const input = value as Record<string, unknown>;
  const hookEvent = input.hook_event_name;
  if (hookEvent !== 'UserPromptSubmit' && hookEvent !== 'Stop' && hookEvent !== 'Interrupt') throw new Error('Unsupported Codex hook event');
  if (typeof input.session_id !== 'string' || input.session_id.length < 1 || input.session_id.length > 256 ||
      typeof input.turn_id !== 'string' || input.turn_id.length < 1 || input.turn_id.length > 256) {
    throw new Error('Invalid Codex session or turn identifier');
  }
  const providerSessionKey = digest('codex-session-v1\0', workspaceId, input.session_id);
  const turnKey = digest('codex-turn-v1\0', workspaceId, input.session_id, input.turn_id);
  const common = { schemaVersion: 1 as const, adapter: 'codex' as const, adapterVersion: 1 as const, observationId: randomUUID(), workspaceId, providerSessionKey, turnKey, observedAt };
  if (hookEvent === 'UserPromptSubmit') return { ...common, kind: 'turn-started' };
  return { ...common, kind: 'turn-ended', endKind: hookEvent === 'Interrupt' ? 'interrupted' : 'stopped' };
}

export function validateAgentActivityObservation(value: unknown): asserts value is AgentActivityObservation {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid agent activity record');
  const row = value as Record<string, unknown>;
  const keys = ['schemaVersion', 'adapter', 'adapterVersion', 'kind', 'observationId', 'workspaceId', 'providerSessionKey', 'turnKey', 'observedAt'];
  if (row.kind === 'turn-ended') keys.push('endKind');
  if (Object.keys(row).length !== keys.length || Object.keys(row).some(key => !keys.includes(key)) || row.schemaVersion !== 1 || row.adapter !== 'codex' || row.adapterVersion !== 1 ||
      typeof row.observationId !== 'string' || !UUID.test(row.observationId) || typeof row.workspaceId !== 'string' || !HASH.test(row.workspaceId) ||
      typeof row.providerSessionKey !== 'string' || !HASH.test(row.providerSessionKey) || typeof row.turnKey !== 'string' || !HASH.test(row.turnKey) ||
      !isTimestamp(row.observedAt) || (row.kind !== 'turn-started' && row.kind !== 'turn-ended') ||
      (row.kind === 'turn-ended' && row.endKind !== 'stopped' && row.endKind !== 'interrupted')) {
    throw new Error('Invalid agent activity identity or bounds');
  }
}

/** Join only exact provider session/turn keys. Reordered ends become incomplete, never negative-duration turns. */
export function summarizeAgentActivity(entries: readonly AgentActivityObservation[]): AgentTurnSummary[] {
  const starts = new Map<string, AgentTurnStarted>();
  const ends = new Map<string, AgentTurnEnded>();
  for (const entry of entries) {
    validateAgentActivityObservation(entry);
    const key = `${entry.providerSessionKey}:${entry.turnKey}`;
    if (entry.kind === 'turn-started') {
      if (starts.has(key)) throw new Error('Duplicate agent turn start');
      starts.set(key, entry);
    } else {
      if (ends.has(key)) throw new Error('Duplicate agent turn end');
      ends.set(key, entry);
    }
  }
  return [...starts.entries()].map(([key, start]) => {
    const end = ends.get(key);
    if (!end) return { providerSessionKey: start.providerSessionKey, turnKey: start.turnKey, startedAt: start.observedAt, state: 'open' as const };
    if (end.observedAt < start.observedAt) return { providerSessionKey: start.providerSessionKey, turnKey: start.turnKey, startedAt: start.observedAt, state: 'incomplete' as const };
    return {
      providerSessionKey: start.providerSessionKey,
      turnKey: start.turnKey,
      startedAt: start.observedAt,
      endedAt: end.observedAt,
      durationMs: end.observedAt - start.observedAt,
      state: end.endKind,
    };
  }).sort((a, b) => b.startedAt - a.startedAt || a.turnKey.localeCompare(b.turnKey));
}

export function agentActivityForWorkspace(turns: readonly AgentTurnSummary[]): { turns: AgentTurnSummary[]; truncated: boolean } {
  return { turns: turns.slice(0, MAX_AGENT_ACTIVITY_TIMELINE_TURNS), truncated: turns.length > MAX_AGENT_ACTIVITY_TIMELINE_TURNS };
}

export class AgentActivityStore {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly file: string;
  private readonly lockFile: string;
  private readonly reclaimDir: string;
  private readonly reclaimOwnerFile: string;
  private readonly maxEntries: number;
  private readonly maxBytes: number;

  constructor(private readonly root: string, readonly workspaceId: string, limits: { maxEntries?: number; maxBytes?: number } = {}) {
    if (!HASH.test(workspaceId)) throw new Error('Invalid agent activity workspace identity');
    this.file = path.join(root, 'agent-observations-v1.jsonl');
    this.lockFile = `${this.file}.lock`;
    this.reclaimDir = `${this.lockFile}.reclaim`;
    this.reclaimOwnerFile = path.join(this.reclaimDir, 'owner.json');
    this.maxEntries = limits.maxEntries ?? MAX_AGENT_ACTIVITY_ENTRIES;
    this.maxBytes = limits.maxBytes ?? MAX_AGENT_ACTIVITY_BYTES;
    if (!Number.isSafeInteger(this.maxEntries) || this.maxEntries < 2 || !Number.isSafeInteger(this.maxBytes) || this.maxBytes < 1024) throw new Error('Invalid agent activity storage limits');
  }

  private serialize<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task, task);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private async readLockSnapshot(): Promise<AgentActivityLockSnapshot | undefined> {
    let handle;
    try { handle = await fs.open(this.lockFile, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
    try {
      const before = await handle.stat();
      if (!before.isFile() || before.size > 1024) return undefined;
      let owner: AgentActivityLockOwner | undefined;
      try { owner = JSON.parse(await handle.readFile('utf8')) as AgentActivityLockOwner; } catch { owner = undefined; }
      const after = await handle.stat();
      if (!sameAgentLockPath(before, after)) return undefined;
      return { owner, dev: after.dev, ino: after.ino, size: after.size, mtimeMs: after.mtimeMs, ctimeMs: after.ctimeMs };
    } finally { await handle.close(); }
  }

  private async reclaimStaleLock(): Promise<void> {
    try { await fs.mkdir(this.reclaimDir); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      // Node has no cross-platform compare-and-swap removal for a path. Never
      // delete an existing claim by pathname: it may have been replaced after
      // inspection. A crash here can block this sidecar, but cannot overlap
      // writers or silently replace a newer history file.
      return;
    }
    const claimToken = randomUUID();
    const claimOwner: AgentActivityLockOwner = { token: claimToken, pid: process.pid, host: os.hostname() };
    try { await fs.writeFile(this.reclaimOwnerFile, JSON.stringify(claimOwner), { encoding: 'utf8', flag: 'wx', mode: 0o600 }); }
    catch (error) { await fs.unlink(this.reclaimOwnerFile).catch(() => undefined); await fs.rmdir(this.reclaimDir).catch(() => undefined); throw error; }
    const ownedClaimStat = await fs.lstat(this.reclaimDir);
    try {
      const snapshot = await this.readLockSnapshot();
      if (!snapshot) return;
      let stale = false;
      if (snapshot.owner?.host === os.hostname() && Number.isSafeInteger(snapshot.owner.pid)) {
        try { process.kill(snapshot.owner.pid!, 0); } catch (error) { stale = (error as NodeJS.ErrnoException).code === 'ESRCH'; }
      } // Ownerless locks may belong to a suspended creator. Never reclaim them automatically.
      if (!stale) return;

      // Serialize stale-lock recovery, then recheck the exact file identity so
      // an old owner snapshot cannot unlink a replacement writer's live lock.
      const current = await this.readLockSnapshot();
      const pathStat = await fs.lstat(this.lockFile).catch(() => undefined);
      if (await this.ownsReclaimClaim(claimToken, ownedClaimStat) && sameAgentLockSnapshot(snapshot, current) && sameAgentLockPath(snapshot, pathStat)) {
        await fs.unlink(this.lockFile).catch(() => undefined);
      }
    } finally {
      if (await this.ownsReclaimClaim(claimToken, ownedClaimStat)) {
        await fs.unlink(this.reclaimOwnerFile).catch(() => undefined);
        const currentClaimStat = await fs.lstat(this.reclaimDir).catch(() => undefined);
        if (sameAgentLockIdentity(ownedClaimStat, currentClaimStat)) await fs.rmdir(this.reclaimDir).catch(() => undefined);
      }
    }
  }

  private async ownsReclaimClaim(token: string, claimStat: { dev: number; ino: number; size: number; mtimeMs: number; ctimeMs: number }): Promise<boolean> {
    let handle;
    try { handle = await fs.open(this.reclaimOwnerFile, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0)); }
    catch { return false; }
    let owner: AgentActivityLockOwner | undefined;
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > 1024) return false;
      owner = JSON.parse(await handle.readFile('utf8')) as AgentActivityLockOwner;
    } catch { return false; }
    finally { await handle.close(); }
    const current = await fs.lstat(this.reclaimDir).catch(() => undefined);
    return owner?.token === token && owner.pid === process.pid && owner.host === os.hostname() && sameAgentLockPath(claimStat, current);
  }

  /** Release only our own lock, retrying transient Windows sharing violations. */
  private async releaseOwnedLock(token: string): Promise<void> {
    for (let attempt = 0; attempt < 25; attempt++) {
      try {
        const snapshot = await this.readLockSnapshot();
        const current = await fs.lstat(this.lockFile).catch(error => {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
          throw error;
        });
        if (!snapshot || snapshot.owner?.token !== token || !sameAgentLockPath(snapshot, current))
          throw new Error('Agent activity lock ownership changed before release');
        await fs.unlink(this.lockFile);
        return;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (process.platform !== 'win32' || (code !== 'EPERM' && code !== 'EACCES') || attempt === 24)
          throw new Error('Could not release agent activity lock; history may already have been saved', { cause: error });
        await delay(10);
      }
    }
  }

  private async withFileLock<T>(task: () => Promise<T>): Promise<T> {
    const token = randomUUID();
    await fs.mkdir(this.root, { recursive: true });
    let acquired = false;
    for (let attempt = 0; attempt < 200; attempt++) {
      let handle;
      try {
        handle = await fs.open(this.lockFile, 'wx', 0o600);
        try { await handle.writeFile(JSON.stringify({ token, pid: process.pid, host: os.hostname() })); }
        catch (error) { await handle.close(); await fs.unlink(this.lockFile).catch(() => undefined); throw error; }
        await handle.close(); acquired = true; break;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        // Windows may deny creation briefly while a previous owner unlinks the lock.
        if (process.platform === 'win32' && (code === 'EPERM' || code === 'EACCES')) {
          await delay(10);
          continue;
        }
        if (code !== 'EEXIST') throw error;
        // Avoid creating reclaim claims while a live writer owns the lock.
        // On Windows, concurrent opens can also delay that writer's unlink.
        let snapshot: AgentActivityLockSnapshot | undefined;
        try { snapshot = await this.readLockSnapshot(); }
        catch (readError) {
          const readCode = (readError as NodeJS.ErrnoException).code;
          if (process.platform !== 'win32' || (readCode !== 'EPERM' && readCode !== 'EACCES')) throw readError;
        }
        let stale = false;
        if (snapshot?.owner?.host === os.hostname() && Number.isSafeInteger(snapshot.owner.pid)) {
          try { process.kill(snapshot.owner.pid!, 0); }
          catch (killError) { stale = (killError as NodeJS.ErrnoException).code === 'ESRCH'; }
        }
        if (stale) await this.reclaimStaleLock();
        await delay(10);
      }
    }
    if (!acquired) throw new Error('Agent activity history is busy');
    try { return await task(); }
    finally { await this.releaseOwnedLock(token); }
  }

  private async readRaw(): Promise<string> {
    let handle;
    try { handle = await fs.open(this.file, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''; throw error; }
    try {
      const before = await handle.stat();
      if (!before.isFile() || before.size > this.maxBytes) throw new Error('Agent activity history exceeds its storage limit');
      const bytes = Buffer.alloc(before.size); let offset = 0;
      while (offset < bytes.length) { const read = await handle.read(bytes, offset, bytes.length - offset, offset); if (!read.bytesRead) throw new Error('Agent activity history changed while read'); offset += read.bytesRead; }
      const after = await handle.stat();
      if (after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs) throw new Error('Agent activity history changed while read');
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } finally { await handle.close(); }
  }

  private parseEntries(raw: string): AgentActivityObservation[] {
    if (!raw) return [];
    const lines = raw.split('\n'); if (lines.at(-1) === '') lines.pop();
    if (lines.length > this.maxEntries) throw new Error('Agent activity history exceeds its record limit');
    const entries = lines.map(line => {
      if (!line || Buffer.byteLength(line, 'utf8') > MAX_ENTRY_BYTES) throw new Error('Invalid agent activity record size');
      const value = JSON.parse(line) as unknown; validateAgentActivityObservation(value);
      if (value.workspaceId !== this.workspaceId) throw new Error('Agent activity contains another workspace identity');
      return value;
    });
    summarizeAgentActivity(entries);
    return entries;
  }

  async append(entry: AgentActivityObservation, authorized?: () => Promise<boolean>): Promise<void> {
    validateAgentActivityObservation(entry);
    if (entry.workspaceId !== this.workspaceId) throw new Error('Agent activity belongs to another workspace');
    const serialized = JSON.stringify(entry);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_ENTRY_BYTES) throw new Error('Agent activity record exceeds its size limit');
    await this.serialize(() => this.withFileLock(async () => {
      const entries = this.parseEntries(await this.readRaw());
      const duplicate = entries.some(row => row.providerSessionKey === entry.providerSessionKey && row.turnKey === entry.turnKey && row.kind === entry.kind);
      if (duplicate) return;
      entries.push(entry);
      summarizeAgentActivity(entries);
      const groupKey = (row: AgentActivityObservation): string => `${row.providerSessionKey}:${row.turnKey}`;
      const render = (rows: readonly AgentActivityObservation[]): string => rows.length ? `${rows.map(row => JSON.stringify(row)).join('\n')}\n` : '';
      while (entries.length > this.maxEntries || Buffer.byteLength(render(entries), 'utf8') > this.maxBytes) {
        const groups = new Map<string, number>();
        for (const row of entries) groups.set(groupKey(row), Math.min(groups.get(groupKey(row)) ?? row.observedAt, row.observedAt));
        const oldest = [...groups.entries()].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))[0]?.[0];
        if (!oldest) break;
        for (let index = entries.length - 1; index >= 0; index--) if (groupKey(entries[index]!) === oldest) entries.splice(index, 1);
      }
      await publishDurableSidecar(this.file, render(entries), authorized);
    }));
  }

  async entries(): Promise<AgentActivityObservation[]> {
    const raw = await this.readRaw();
    if (Buffer.byteLength(raw, 'utf8') > this.maxBytes) throw new Error('Agent activity history exceeds its storage limit');
    return this.parseEntries(raw);
  }

  async turns(): Promise<AgentTurnSummary[]> { return summarizeAgentActivity(await this.entries()); }
}

function digest(...parts: string[]): string { const hash = createHash('sha256'); for (const part of parts) hash.update(part, 'utf8').update('\0'); return hash.digest('hex'); }
function isTimestamp(value: unknown): value is number { return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= MAX_DATE_TIMESTAMP; }
function sameAgentLockPath(left: { dev: number; ino: number; size: number; mtimeMs: number; ctimeMs: number } | undefined, right: { dev: number; ino: number; size: number; mtimeMs: number; ctimeMs: number } | undefined): boolean {
  return !!left && !!right && left.dev === right.dev && left.ino === right.ino && left.size === right.size && left.mtimeMs === right.mtimeMs && left.ctimeMs === right.ctimeMs;
}
function sameAgentLockIdentity(left: { dev: number; ino: number } | undefined, right: { dev: number; ino: number } | undefined): boolean {
  return !!left && !!right && left.dev === right.dev && left.ino === right.ino;
}
function sameAgentLockSnapshot(left: AgentActivityLockSnapshot, right: AgentActivityLockSnapshot | undefined): boolean {
  return !!right && sameAgentLockPath(left, right) && left.owner?.token === right.owner?.token && left.owner?.pid === right.owner?.pid && left.owner?.host === right.owner?.host;
}
function delay(ms: number): Promise<void> { return new Promise(resolve => setTimeout(resolve, ms)); }
