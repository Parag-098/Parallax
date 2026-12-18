import { reclaimDeadWriterLock } from './reclaimWriterLock';
import { publishDurableSidecar } from './durableSidecar';
import { assertHistoryActivityWritable } from './historyLinkedActivityWriter';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as os from 'os';
import { constants as fsConstants } from 'fs';
import { randomUUID } from 'crypto';

export interface TerminalActivityStarted {
  schemaVersion: 1; kind: 'started'; runId: string; workspaceId: string; sessionId: string; startedAt: number;
}
export interface TerminalActivityCompleted {
  schemaVersion: 1; kind: 'completed'; runId: string; workspaceId: string; endedAt: number; exitCode?: number;
}
export type TerminalActivityEntry = TerminalActivityStarted | TerminalActivityCompleted;
export interface TerminalActivitySummary {
  runId: string; workspaceId: string; sessionId: string; startedAt: number; endedAt?: number;
  outcome: 'passed' | 'failed' | 'unknown' | 'incomplete'; exitCode?: number;
}
export interface TerminalActivityStoreLimits { maxEntries?: number; maxBytes?: number; }
const HASH = /^[a-f0-9]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SESSION = /^[\w-]{1,128}$/;
const DEFAULT_MAX_ENTRIES = 1000, DEFAULT_MAX_BYTES = 4 * 1024 * 1024, MAX_ENTRY_BYTES = 1024;
const MAX_DATE_TIMESTAMP = 8_640_000_000_000_000;
function isTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= MAX_DATE_TIMESTAMP;
}
function delay(ms: number): Promise<void> { return new Promise(resolve => setTimeout(resolve, ms)); }

/** Accept only metadata observed at the shell execution boundary. */
export function validateTerminalActivityEntry(value: unknown): asserts value is TerminalActivityEntry {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid terminal activity record');
  const entry = value as Record<string, unknown>;
  const keys = entry.kind === 'started'
    ? ['schemaVersion', 'kind', 'runId', 'workspaceId', 'sessionId', 'startedAt']
    : ['schemaVersion', 'kind', 'runId', 'workspaceId', 'endedAt', 'exitCode'];
  if (Object.keys(entry).some(key => !keys.includes(key)) || entry.schemaVersion !== 1 ||
      typeof entry.runId !== 'string' || !UUID.test(entry.runId) ||
      typeof entry.workspaceId !== 'string' || !HASH.test(entry.workspaceId)) throw new Error('Invalid terminal activity identity');
  if (entry.kind === 'started') {
    if (typeof entry.sessionId !== 'string' || !SESSION.test(entry.sessionId) || !isTimestamp(entry.startedAt)) throw new Error('Invalid terminal start');
  } else if (entry.kind !== 'completed' || !isTimestamp(entry.endedAt) ||
    entry.exitCode !== undefined && (!Number.isSafeInteger(entry.exitCode) || Number(entry.exitCode) < -2147483648 || Number(entry.exitCode) > 4294967295)) {
    throw new Error('Invalid terminal completion');
  }
}

export function summarizeTerminalActivity(entries: readonly TerminalActivityEntry[]): TerminalActivitySummary[] {
  const starts = new Map<string, TerminalActivityStarted>(), ends = new Map<string, TerminalActivityCompleted>();
  for (const entry of entries) {
    validateTerminalActivityEntry(entry);
    if (entry.kind === 'started') {
      if (starts.has(entry.runId)) throw new Error('Duplicate terminal start');
      starts.set(entry.runId, entry);
    } else {
      if (ends.has(entry.runId)) throw new Error('Duplicate terminal completion');
      ends.set(entry.runId, entry);
    }
  }
  for (const end of ends.values()) {
    const start = starts.get(end.runId);
    if (!start || start.workspaceId !== end.workspaceId || end.endedAt < start.startedAt) throw new Error('Unmatched terminal completion');
  }
  return [...starts.values()].map((start): TerminalActivitySummary => {
    const end = ends.get(start.runId);
    return { runId: start.runId, workspaceId: start.workspaceId, sessionId: start.sessionId, startedAt: start.startedAt,
      ...(end ? { endedAt: end.endedAt } : {}), ...(end?.exitCode !== undefined ? { exitCode: end.exitCode } : {}),
      outcome: !end ? 'incomplete' : end.exitCode === undefined ? 'unknown' : end.exitCode === 0 ? 'passed' : 'failed' };
  }).sort((a, b) => b.startedAt - a.startedAt || a.runId.localeCompare(b.runId));
}

export class TerminalActivityStore {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly file: string;
  private readonly lockFile: string;
  private readonly reclaimDir: string;
  private readonly maxEntries: number;
  private readonly maxBytes: number;

  static forHistory(historyRoot:string,workspaceId:string,limits:TerminalActivityStoreLimits={}):TerminalActivityStore {
    if(!path.isAbsolute(historyRoot))throw new Error('Invalid terminal history location');
    const root=path.resolve(historyRoot);return new TerminalActivityStore(path.join(root,'black-box'),workspaceId,limits,root);
  }

  constructor(private readonly root: string, readonly workspaceId: string, limits: TerminalActivityStoreLimits = {},
    private readonly historyRoot?:string) {
    if (!HASH.test(workspaceId)) throw new Error('Invalid terminal activity workspace identity');
    this.file = path.join(root, 'terminal-events-v1.jsonl');
    this.lockFile = `${this.file}.lock`;
    this.reclaimDir = `${this.lockFile}.reclaim`;
    this.maxEntries = limits.maxEntries ?? DEFAULT_MAX_ENTRIES;
    this.maxBytes = limits.maxBytes ?? DEFAULT_MAX_BYTES;
    if (!Number.isSafeInteger(this.maxEntries) || this.maxEntries < 2 || !Number.isSafeInteger(this.maxBytes) || this.maxBytes < 1024) throw new Error('Invalid terminal activity storage limits');
  }

  private serialize<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task, task);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private async withFileLock<T>(task: () => Promise<T>): Promise<T> {
    const token = randomUUID();
    await fs.mkdir(this.root, { recursive: true });
    let acquired = false;
    for (let attempt = 0; attempt < 80; attempt++) {
      let handle;
      try {
        handle = await fs.open(this.lockFile, 'wx', 0o600);
        try {
          await handle.writeFile(JSON.stringify({ token, pid: process.pid, host: os.hostname(), heartbeat: Date.now() }));
        } catch (error) {
          await handle.close();
          await fs.unlink(this.lockFile).catch(() => undefined);
          throw error;
        }
        await handle.close();
        acquired = true;
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        await this.reclaimStaleLock();
        await delay(50);
      }
    }
    if (!acquired) throw new Error('Terminal activity history is being updated by another Parallax window');
    try {
      return await task();
    } finally {
      const owner = await this.readLockOwner().catch(() => undefined);
      if (owner?.token === token) await fs.unlink(this.lockFile).catch(() => undefined);
    }
  }

  private async reclaimStaleLock(): Promise<void> {
    await reclaimDeadWriterLock(this.lockFile, this.reclaimDir);
  }

  private async readLockOwner(): Promise<{ token?: string; pid?: number; host?: string } | undefined> {
    const handle = await fs.open(this.lockFile, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > 1024) return undefined;
      return JSON.parse(await handle.readFile('utf8')) as { token?: string; pid?: number; host?: string };
    } finally {
      await handle.close();
    }
  }

  private async readRaw(): Promise<string> {
    let handle;
    try {
      handle = await fs.open(this.file, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
      throw error;
    }
    try {
      const before = await handle.stat();
      if (!before.isFile() || before.size > this.maxBytes) throw new Error('Terminal activity history exceeds its storage limit');
      const bytes = Buffer.alloc(before.size);
      let offset = 0;
      while (offset < bytes.length) {
        const read = await handle.read(bytes, offset, bytes.length - offset, offset);
        if (read.bytesRead === 0) throw new Error('Terminal activity history changed while it was read');
        offset += read.bytesRead;
      }
      const after = await handle.stat();
      if (after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs) throw new Error('Terminal activity history changed while it was read');
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } finally {
      await handle.close();
    }
  }

  private parseEntries(raw: string): TerminalActivityEntry[] {
    if (!raw) return [];
    const lines = raw.split('\n');
    if (lines.at(-1) === '') lines.pop();
    if (lines.length > this.maxEntries) throw new Error('Terminal activity history exceeds its record limit');
    const entries = lines.map(line => {
      if (!line || Buffer.byteLength(line, 'utf8') > MAX_ENTRY_BYTES) throw new Error('Invalid terminal activity record size');
      const value = JSON.parse(line) as unknown;
      validateTerminalActivityEntry(value);
      if (value.workspaceId !== this.workspaceId) throw new Error('Terminal activity history contains another workspace identity');
      return value;
    });
    summarizeTerminalActivity(entries);
    return entries;
  }

  async append(entry: TerminalActivityEntry): Promise<void> {
    validateTerminalActivityEntry(entry);
    if (entry.workspaceId !== this.workspaceId) throw new Error('Terminal activity belongs to another workspace');
    const serialized = JSON.stringify(entry);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_ENTRY_BYTES) throw new Error('Terminal activity record exceeds its size limit');
    await this.serialize(() => this.withFileLock(async () => {
      await assertHistoryActivityWritable(this.historyRoot,this.workspaceId);
      const raw = await this.readRaw();
      const entries = this.parseEntries(raw);
      const start=entry.kind==='started'?entry:entries.find((row):row is TerminalActivityStarted=>row.kind==='started'&&row.runId===entry.runId);
      const authorized=async()=>{await assertHistoryActivityWritable(this.historyRoot,this.workspaceId,start?.sessionId);return true;};
      await authorized();
      entries.push(entry);
      summarizeTerminalActivity(entries);
      const contentFor = (rows: readonly TerminalActivityEntry[]): string => rows.length ? `${rows.map(row => JSON.stringify(row)).join('\n')}\n` : '';
      while (entries.length > this.maxEntries || Buffer.byteLength(contentFor(entries), 'utf8') > this.maxBytes) {
        const oldestRun = entries[0]?.runId;
        if (!oldestRun) break;
        for (let index = entries.length - 1; index >= 0; index--) if (entries[index]!.runId === oldestRun) entries.splice(index, 1);
      }
      if (!entries.some(row => row.runId === entry.runId)) throw new Error('Terminal activity limits cannot retain this run');
      summarizeTerminalActivity(entries);
      const content = contentFor(entries);
      await publishDurableSidecar(this.file, content, this.historyRoot?authorized:undefined);
    }));
  }

  async entries(): Promise<TerminalActivityEntry[]> {
    const raw = await this.readRaw();
    if (Buffer.byteLength(raw, 'utf8') > this.maxBytes) throw new Error('Terminal activity history exceeds its storage limit');
    return this.parseEntries(raw);
  }

  async runs(): Promise<TerminalActivitySummary[]> {
    return summarizeTerminalActivity(await this.entries());
  }
}
