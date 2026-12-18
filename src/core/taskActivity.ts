import { reclaimDeadWriterLock } from './reclaimWriterLock';
import { publishDurableSidecar } from './durableSidecar';
import { assertHistoryActivityWritable } from './historyLinkedActivityWriter';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as os from 'os';
import { constants as fsConstants } from 'fs';
import { randomUUID } from 'crypto';

export const TASK_CATEGORIES = ['npm', 'gulp', 'grunt', 'jake', 'typescript', 'shell', 'process', 'other'] as const;
export type TaskCategory = typeof TASK_CATEGORIES[number];
export type TaskOutcome = 'passed' | 'failed' | 'cancelled' | 'unknown';

export interface TaskActivityStarted {
  schemaVersion: 1;
  kind: 'started';
  runId: string;
  workspaceId: string;
  sessionId?: string;
  taskCategory: TaskCategory;
  startedAt: number;
}

export interface TaskActivityCompleted {
  schemaVersion: 1;
  kind: 'completed';
  runId: string;
  workspaceId: string;
  endedAt: number;
  durationMs: number;
  outcome: TaskOutcome;
  exitCode?: number;
}

export type TaskActivityEntry = TaskActivityStarted | TaskActivityCompleted;

export interface TaskActivitySummary {
  runId: string;
  workspaceId: string;
  sessionId?: string;
  taskCategory: TaskCategory;
  startedAt: number;
  endedAt?: number;
  durationMs?: number;
  outcome: TaskOutcome | 'incomplete';
  exitCode?: number;
}

export interface TaskActivityStoreLimits {
  maxEntries?: number;
  maxBytes?: number;
}

const HASH = /^[a-f0-9]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CATEGORY_SET = new Set<string>(TASK_CATEGORIES);
const OUTCOME_SET = new Set<TaskOutcome>(['passed', 'failed', 'cancelled', 'unknown']);
const DEFAULT_MAX_ENTRIES = 1000;
const DEFAULT_MAX_BYTES = 4 * 1024 * 1024;
const MAX_ENTRY_BYTES = 4096;
const MAX_DATE_TIMESTAMP = 8_640_000_000_000_000;
export const MAX_TASK_ACTIVITY_TIMELINE_RUNS=100;

/** Reduce external task type strings to a fixed non-sensitive category vocabulary. */
export function normalizeTaskCategory(value: unknown): TaskCategory {
  if (typeof value !== 'string') return 'other';
  const normalized = value.toLowerCase();
  return CATEGORY_SET.has(normalized) ? normalized as TaskCategory : 'other';
}

/** Classify only outcomes directly established by VS Code's process-end event. */
export function taskOutcomeFromExitCode(exitCode: number | undefined): TaskOutcome {
  if (exitCode === undefined) return 'cancelled';
  return exitCode === 0 ? 'passed' : 'failed';
}

export function summarizeTaskActivity(entries: readonly TaskActivityEntry[]): TaskActivitySummary[] {
  const starts = new Map<string, TaskActivityStarted>();
  const startPositions = new Map<string, number>();
  const completions = new Map<string, TaskActivityCompleted>();
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index]!;
    validateTaskActivityEntry(entry);
    if (entry.kind === 'started') {
      if (starts.has(entry.runId)) throw new Error('Duplicate task activity start');
      starts.set(entry.runId, entry);
      startPositions.set(entry.runId, index);
    } else {
      if (completions.has(entry.runId)) throw new Error('Duplicate task activity completion');
      const startPosition = startPositions.get(entry.runId);
      if (startPosition === undefined || index <= startPosition) throw new Error('Task activity completion precedes its start');
      completions.set(entry.runId, entry);
    }
  }
  for (const completion of completions.values()) {
    const start = starts.get(completion.runId);
    if (!start) throw new Error('Task activity completion has no matching start');
    if (start.workspaceId !== completion.workspaceId || completion.endedAt < start.startedAt || completion.durationMs !== completion.endedAt - start.startedAt) {
      throw new Error('Task activity records do not match');
    }
  }
  return [...starts.values()].map(start => {
    const completion = completions.get(start.runId);
    return {
      runId: start.runId,
      workspaceId: start.workspaceId,
      ...(start.sessionId ? { sessionId: start.sessionId } : {}),
      taskCategory: start.taskCategory,
      startedAt: start.startedAt,
      ...(completion ? {
        endedAt: completion.endedAt,
        durationMs: completion.durationMs,
        outcome: completion.outcome,
        ...(completion.exitCode !== undefined ? { exitCode: completion.exitCode } : {}),
      } : { outcome: 'incomplete' as const }),
    };
  }).sort((a, b) => b.startedAt - a.startedAt);
}

/** Bound the display-only join to task observations explicitly linked to one history session. */
export function taskActivityForSession(runs:readonly TaskActivitySummary[],sessionId:string):{runs:TaskActivitySummary[];truncated:boolean}{
 if(typeof sessionId!=='string'||!sessionId)return{runs:[],truncated:false};
 const linked=runs.filter(run=>run.sessionId===sessionId).slice().sort((a,b)=>b.startedAt-a.startedAt||a.runId.localeCompare(b.runId));
 return{runs:linked.slice(0,MAX_TASK_ACTIVITY_TIMELINE_RUNS),truncated:linked.length>MAX_TASK_ACTIVITY_TIMELINE_RUNS};
}

export function validateTaskActivityEntry(value: unknown): asserts value is TaskActivityEntry {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid task activity record');
  const record = value as Record<string, unknown>;
  if (record.schemaVersion !== 1 || typeof record.runId !== 'string' || !UUID.test(record.runId) || typeof record.workspaceId !== 'string' || !HASH.test(record.workspaceId)) {
    throw new Error('Invalid task activity identity');
  }
  if (record.kind === 'started') {
    if (!hasOnlyKeys(record, ['schemaVersion', 'kind', 'runId', 'workspaceId', 'sessionId', 'taskCategory', 'startedAt'])) throw new Error('Unknown task activity start field');
    if (record.sessionId !== undefined && (typeof record.sessionId !== 'string' || !UUID.test(record.sessionId)) || typeof record.taskCategory !== 'string' || !CATEGORY_SET.has(record.taskCategory) || !isTimestamp(record.startedAt)) {
      throw new Error('Invalid task activity start record');
    }
  } else if (record.kind === 'completed') {
    if (!hasOnlyKeys(record, ['schemaVersion', 'kind', 'runId', 'workspaceId', 'endedAt', 'durationMs', 'outcome', 'exitCode'])) throw new Error('Unknown task activity completion field');
    if (!isTimestamp(record.endedAt) || !Number.isSafeInteger(record.durationMs) || (record.durationMs as number) < 0 || typeof record.outcome !== 'string' || !OUTCOME_SET.has(record.outcome as TaskOutcome)) {
      throw new Error('Invalid task activity completion record');
    }
    if (record.exitCode !== undefined && (!Number.isSafeInteger(record.exitCode) || (record.exitCode as number) < -2147483648 || (record.exitCode as number) > 4294967295)) {
      throw new Error('Invalid task activity exit code');
    }
    if (record.outcome === 'passed' && record.exitCode !== 0 || record.outcome === 'failed' && (record.exitCode === undefined || record.exitCode === 0) || (record.outcome === 'cancelled' || record.outcome === 'unknown') && record.exitCode !== undefined) {
      throw new Error('Task outcome does not match its exit code');
    }
  } else {
    throw new Error('Unknown task activity record kind');
  }
}

export class TaskActivityStore {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly file: string;
  private readonly lockFile: string;
  private readonly reclaimDir: string;
  private readonly maxEntries: number;
  private readonly maxBytes: number;

  static forHistory(historyRoot:string,workspaceId:string,limits:TaskActivityStoreLimits={}):TaskActivityStore {
    if(!path.isAbsolute(historyRoot))throw new Error('Invalid task history location');
    const root=path.resolve(historyRoot);return new TaskActivityStore(path.join(root,'black-box'),workspaceId,limits,root);
  }

  constructor(private readonly root: string, readonly workspaceId: string, limits: TaskActivityStoreLimits = {},
    private readonly historyRoot?:string) {
    if (!HASH.test(workspaceId)) throw new Error('Invalid task activity workspace identity');
    this.file = path.join(root, 'task-events-v1.jsonl');
    this.lockFile = `${this.file}.lock`;
    this.reclaimDir = `${this.lockFile}.reclaim`;
    this.maxEntries = limits.maxEntries ?? DEFAULT_MAX_ENTRIES;
    this.maxBytes = limits.maxBytes ?? DEFAULT_MAX_BYTES;
    if (!Number.isSafeInteger(this.maxEntries) || this.maxEntries < 2 || !Number.isSafeInteger(this.maxBytes) || this.maxBytes < 1024) throw new Error('Invalid task activity storage limits');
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
    if (!acquired) throw new Error('Task activity history is being updated by another Parallax window');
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
      if (!before.isFile() || before.size > this.maxBytes) throw new Error('Task activity history exceeds its storage limit');
      const bytes = Buffer.alloc(before.size);
      let offset = 0;
      while (offset < bytes.length) {
        const read = await handle.read(bytes, offset, bytes.length - offset, offset);
        if (read.bytesRead === 0) throw new Error('Task activity history changed while it was read');
        offset += read.bytesRead;
      }
      const after = await handle.stat();
      if (after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs) throw new Error('Task activity history changed while it was read');
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } finally {
      await handle.close();
    }
  }

  private parseEntries(raw: string): TaskActivityEntry[] {
    if (!raw) return [];
    const lines = raw.split('\n');
    if (lines.at(-1) === '') lines.pop();
    if (lines.length > this.maxEntries) throw new Error('Task activity history exceeds its record limit');
    const entries = lines.map(line => {
      if (!line || Buffer.byteLength(line, 'utf8') > MAX_ENTRY_BYTES) throw new Error('Invalid task activity record size');
      const value = JSON.parse(line) as unknown;
      validateTaskActivityEntry(value);
      if (value.workspaceId !== this.workspaceId) throw new Error('Task activity history contains another workspace identity');
      return value;
    });
    summarizeTaskActivity(entries);
    return entries;
  }

  async append(entry: TaskActivityEntry): Promise<void> {
    validateTaskActivityEntry(entry);
    if (entry.workspaceId !== this.workspaceId) throw new Error('Task activity belongs to another workspace');
    const serialized = JSON.stringify(entry);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_ENTRY_BYTES) throw new Error('Task activity record exceeds its size limit');
    await this.serialize(() => this.withFileLock(async () => {
      await assertHistoryActivityWritable(this.historyRoot,this.workspaceId);
      const raw = await this.readRaw();
      const entries = this.parseEntries(raw);
      const start=entry.kind==='started'?entry:entries.find((row):row is TaskActivityStarted=>row.kind==='started'&&row.runId===entry.runId);
      const authorized=async()=>{await assertHistoryActivityWritable(this.historyRoot,this.workspaceId,start?.sessionId);return true;};
      await authorized();
      entries.push(entry);
      summarizeTaskActivity(entries);
      const contentFor = (rows: readonly TaskActivityEntry[]): string => rows.length ? `${rows.map(row => JSON.stringify(row)).join('\n')}\n` : '';
      while (entries.length > this.maxEntries || Buffer.byteLength(contentFor(entries), 'utf8') > this.maxBytes) {
        const oldestRun = entries[0]?.runId;
        if (!oldestRun) break;
        for (let index = entries.length - 1; index >= 0; index--) if (entries[index]!.runId === oldestRun) entries.splice(index, 1);
      }
      if (!entries.some(row => row.runId === entry.runId)) throw new Error('Task activity limits cannot retain this run');
      summarizeTaskActivity(entries);
      const content = contentFor(entries);
      await publishDurableSidecar(this.file, content, this.historyRoot?authorized:undefined);
    }));
  }

  async entries(): Promise<TaskActivityEntry[]> {
    const raw = await this.readRaw();
    if (Buffer.byteLength(raw, 'utf8') > this.maxBytes) throw new Error('Task activity history exceeds its storage limit');
    return this.parseEntries(raw);
  }

  async runs(): Promise<TaskActivitySummary[]> {
    return summarizeTaskActivity(await this.entries());
  }
}

function hasOnlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).every(key => allowed.includes(key));
}

function isTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= MAX_DATE_TIMESTAMP;
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}
