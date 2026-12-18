import { reclaimDeadWriterLock } from './reclaimWriterLock';
import { publishDurableSidecar } from './durableSidecar';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as os from 'os';
import { constants as fsConstants } from 'fs';
import { randomUUID } from 'crypto';
import { sameStableStorageIdentity } from './storageIdentity';
import { assertHistoryImportComplete } from './store';

export interface DiagnosticSeverityCounts {
  error: number;
  warning: number;
  information: number;
  hint: number;
}

export interface DiagnosticObservation {
  schemaVersion: 1;
  kind: 'observation';
  observationId: string;
  workspaceId: string;
  sessionId: string;
  observedAt: number;
  sampledUris: number;
  diagnostics: DiagnosticSeverityCounts;
  truncated: boolean;
}

export interface DiagnosticActivityStoreLimits {
  maxEntries?: number;
  maxBytes?: number;
}

export const MAX_DIAGNOSTIC_OBSERVATION_URIS = 50;
export const MAX_DIAGNOSTIC_URI_CANDIDATES_INSPECTED = 200;
export const MAX_DIAGNOSTICS_PER_URI = 200;
export const MAX_DIAGNOSTICS_PER_OBSERVATION = 5000;
export const MAX_DIAGNOSTIC_TIMELINE_OBSERVATIONS = 100;

export function boundDiagnosticUriCandidates<T>(uris:readonly T[],remainingBudget=MAX_DIAGNOSTIC_URI_CANDIDATES_INSPECTED):{uris:T[];truncated:boolean}{
  if(!Number.isSafeInteger(remainingBudget)||remainingBudget<0||remainingBudget>MAX_DIAGNOSTIC_URI_CANDIDATES_INSPECTED)throw new Error('Invalid diagnostic URI candidate budget');
  return{uris:uris.slice(0,remainingBudget),truncated:uris.length>remainingBudget};
}

export class DiagnosticUriCandidateWindow<T>{
  private inspected=0;
  private readonly selected=new Map<string,T>();
  private truncated=false;

  consider(uris:readonly T[],keyOf:(uri:T)=>string,isEligible:(uri:T)=>boolean):void{
    const batch=boundDiagnosticUriCandidates(uris,MAX_DIAGNOSTIC_URI_CANDIDATES_INSPECTED-this.inspected);this.truncated=this.truncated||batch.truncated;
    for(const uri of batch.uris){this.inspected++;if(!isEligible(uri))continue;const key=keyOf(uri);if(this.selected.has(key))continue;if(this.selected.size>=MAX_DIAGNOSTIC_OBSERVATION_URIS){this.truncated=true;break;}this.selected.set(key,uri);}
  }

  take():{uris:T[];truncated:boolean}{const result={uris:[...this.selected.values()],truncated:this.truncated};this.clear();return result;}
  clear():void{this.inspected=0;this.selected.clear();this.truncated=false;}
}

const DEFAULT_MAX_ENTRIES = 1000;
const DEFAULT_MAX_BYTES = 4 * 1024 * 1024;
const MAX_RECORD_BYTES = 1024;
const MAX_DATE_TIMESTAMP = 8_640_000_000_000_000;
const HASH = /^[a-f0-9]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_KEYS = ['schemaVersion', 'kind', 'observationId', 'workspaceId', 'sessionId', 'observedAt', 'sampledUris', 'diagnostics', 'truncated'] as const;
const COUNT_KEYS = ['error', 'warning', 'information', 'hint'] as const;

export function validateDiagnosticObservation(value: unknown): asserts value is DiagnosticObservation {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid diagnostic activity record');
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some(key => !ALLOWED_KEYS.includes(key as typeof ALLOWED_KEYS[number])) || record.schemaVersion !== 1 || record.kind !== 'observation' || typeof record.observationId !== 'string' || !UUID.test(record.observationId) || typeof record.workspaceId !== 'string' || !HASH.test(record.workspaceId) || typeof record.sessionId !== 'string' || !UUID.test(record.sessionId) || !isTimestamp(record.observedAt) || !Number.isSafeInteger(record.sampledUris) || Number(record.sampledUris) < 1 || Number(record.sampledUris) > MAX_DIAGNOSTIC_OBSERVATION_URIS || typeof record.truncated !== 'boolean') {
    throw new Error('Invalid diagnostic activity identity or bounds');
  }
  if (!record.diagnostics || typeof record.diagnostics !== 'object' || Array.isArray(record.diagnostics)) throw new Error('Invalid diagnostic severity counts');
  const counts = record.diagnostics as Record<string, unknown>;
  if (Object.keys(counts).length !== COUNT_KEYS.length || Object.keys(counts).some(key => !COUNT_KEYS.includes(key as typeof COUNT_KEYS[number]))) throw new Error('Invalid diagnostic severity counts');
  let total = 0;
  for (const key of COUNT_KEYS) {
    const count = counts[key];
    if (!Number.isSafeInteger(count) || Number(count) < 0 || Number(count) > MAX_DIAGNOSTICS_PER_OBSERVATION) throw new Error('Invalid diagnostic severity count');
    total += Number(count);
  }
  if (total > MAX_DIAGNOSTICS_PER_OBSERVATION || total > Number(record.sampledUris) * MAX_DIAGNOSTICS_PER_URI) throw new Error('Diagnostic observation exceeds its count bound');
}

export function diagnosticActivityForSession(observations: readonly DiagnosticObservation[], sessionId: string): { observations: DiagnosticObservation[]; truncated: boolean } {
  if (typeof sessionId !== 'string' || !UUID.test(sessionId)) return { observations: [], truncated: false };
  const linked = observations.filter(item => item.sessionId === sessionId).slice().sort((a, b) => b.observedAt - a.observedAt || a.observationId.localeCompare(b.observationId));
  return { observations: linked.slice(0, MAX_DIAGNOSTIC_TIMELINE_OBSERVATIONS), truncated: linked.length > MAX_DIAGNOSTIC_TIMELINE_OBSERVATIONS };
}

export class DiagnosticActivityStore {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly file: string;
  private readonly lockFile: string;
  private readonly reclaimDir: string;
  private readonly maxEntries: number;
  private readonly maxBytes: number;

  static forHistory(historyRoot:string,workspaceId:string,limits:DiagnosticActivityStoreLimits={}):DiagnosticActivityStore {
    if(!path.isAbsolute(historyRoot))throw new Error('Invalid diagnostic history location');
    const resolved=path.resolve(historyRoot);
    return new DiagnosticActivityStore(path.join(resolved,'black-box'),workspaceId,limits,resolved);
  }

  constructor(private readonly root: string, readonly workspaceId: string, limits: DiagnosticActivityStoreLimits = {},
    private readonly historyRoot?:string) {
    if (!HASH.test(workspaceId)) throw new Error('Invalid diagnostic activity workspace identity');
    this.file = path.join(root, 'diagnostic-observations-v1.jsonl');
    this.lockFile = `${this.file}.lock`;
    this.reclaimDir = `${this.lockFile}.reclaim`;
    this.maxEntries = limits.maxEntries ?? DEFAULT_MAX_ENTRIES;
    this.maxBytes = limits.maxBytes ?? DEFAULT_MAX_BYTES;
    if (!Number.isSafeInteger(this.maxEntries) || this.maxEntries < 1 || !Number.isSafeInteger(this.maxBytes) || this.maxBytes < 1024) throw new Error('Invalid diagnostic activity storage limits');
  }

  private serialize<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task, task);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private async withFileLock<T>(task: () => Promise<T>): Promise<T> {
    const token = randomUUID();
    await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
    let acquired = false;
    for (let attempt = 0; attempt < 80; attempt++) {
      let handle;
      try {
        handle = await fs.open(this.lockFile, 'wx', 0o600);
        try {
          await handle.writeFile(JSON.stringify({ token, pid: process.pid, host: os.hostname() }));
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
    if (!acquired) throw new Error('Diagnostic activity history is being updated by another Parallax window');
    try {
      if(this.historyRoot){
        try{
          await fs.lstat(path.join(this.historyRoot,'.parallax-history-deletion-pending'));
          throw new Error('History deletion is pending; restore the retained history backup before updating diagnostics');
        }catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
        await assertHistoryImportComplete(this.historyRoot);
      }
      return await task();
    } finally {
      const owner = await this.readLockOwner().catch(() => undefined);
      if (owner?.token === token) await fs.unlink(this.lockFile).catch(() => undefined);
    }
  }

  private async reclaimStaleLock(): Promise<void> {
    await reclaimDeadWriterLock(this.lockFile, this.reclaimDir);
  }

  private async assertHistorySession(sessionId:string):Promise<void>{
    if(!this.historyRoot)return;
    const file=path.join(this.historyRoot,'session-'+sessionId+'.json');
    let located;
    try{located=await fs.lstat(file,{bigint:true});}
    catch(error){
      if((error as NodeJS.ErrnoException).code==='ENOENT')throw new Error('Diagnostic session was deleted; start capture in the current session');
      throw error;
    }
    if(!located.isFile()||located.isSymbolicLink()||located.nlink!==1n||located.size>4096n)throw new Error('Diagnostic session is unavailable');
    const handle=await fs.open(file,fsConstants.O_RDONLY|(process.platform==='win32'?0:(fsConstants.O_NOFOLLOW??0)|(fsConstants.O_NONBLOCK??0)));
    try{
      const info=await handle.stat({bigint:true}),current=await fs.lstat(file,{bigint:true});
      const same=(a:string,b:string)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
      if(!info.isFile()||info.nlink!==1n||info.size>4096n||!current.isFile()||current.isSymbolicLink()||
        !sameStableStorageIdentity(info,located)||!sameStableStorageIdentity(info,current)||!same(await fs.realpath(file),file))
        throw new Error('Diagnostic session is unavailable');
      const bytes=Buffer.alloc(Number(info.size));let offset=0;
      while(offset<bytes.length){const read=await handle.read(bytes,offset,bytes.length-offset,offset);if(!read.bytesRead)throw new Error('Diagnostic session changed');offset+=read.bytesRead;}
      const after=await handle.stat({bigint:true}),value:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
      if(after.size!==info.size||after.mtimeNs!==info.mtimeNs||after.ctimeNs!==info.ctimeNs||!value||typeof value!=='object'||
        (value as {id?:unknown}).id!==sessionId||(value as {workspaceId?:unknown}).workspaceId!==this.workspaceId)
        throw new Error('Diagnostic session is unavailable');
    }finally{await handle.close();}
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
      if (!before.isFile() || before.size > this.maxBytes) throw new Error('Diagnostic activity history exceeds its storage limit');
      const bytes = Buffer.alloc(before.size);
      let offset = 0;
      while (offset < bytes.length) {
        const read = await handle.read(bytes, offset, bytes.length - offset, offset);
        if (read.bytesRead === 0) throw new Error('Diagnostic activity history changed while it was read');
        offset += read.bytesRead;
      }
      const after = await handle.stat();
      if (after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs) throw new Error('Diagnostic activity history changed while it was read');
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } finally {
      await handle.close();
    }
  }

  private parseEntries(raw: string): DiagnosticObservation[] {
    if (!raw) return [];
    const lines = raw.split('\n');
    if (lines.at(-1) === '') lines.pop();
    if (lines.length > this.maxEntries) throw new Error('Diagnostic activity history exceeds its record limit');
    const ids = new Set<string>();
    const entries = lines.map(line => {
      if (!line || Buffer.byteLength(line, 'utf8') > MAX_RECORD_BYTES) throw new Error('Invalid diagnostic activity record size');
      const value = JSON.parse(line) as unknown;
      validateDiagnosticObservation(value);
      if (value.workspaceId !== this.workspaceId || ids.has(value.observationId)) throw new Error('Diagnostic activity history contains a duplicate or another workspace identity');
      ids.add(value.observationId);
      return value;
    });
    return entries;
  }

  async append(observation: DiagnosticObservation): Promise<void> {
    validateDiagnosticObservation(observation);
    if (observation.workspaceId !== this.workspaceId) throw new Error('Diagnostic activity belongs to another workspace');
    const serialized = JSON.stringify(observation);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_RECORD_BYTES) throw new Error('Diagnostic activity record exceeds its size limit');
    await this.serialize(() => this.withFileLock(async () => {
      await this.assertHistorySession(observation.sessionId);
      const entries = this.parseEntries(await this.readRaw());
      if (entries.some(item => item.observationId === observation.observationId)) throw new Error('Duplicate diagnostic activity observation');
      entries.push(observation);
      entries.sort((a, b) => a.observedAt - b.observedAt || a.observationId.localeCompare(b.observationId));
      const contentFor = (rows: readonly DiagnosticObservation[]): string => rows.length ? `${rows.map(row => JSON.stringify(row)).join('\n')}\n` : '';
      while (entries.length > this.maxEntries || Buffer.byteLength(contentFor(entries), 'utf8') > this.maxBytes) entries.shift();
      if (!entries.some(item => item.observationId === observation.observationId)) throw new Error('Diagnostic activity limits cannot retain this observation');
      await publishDurableSidecar(this.file, contentFor(entries));
    }));
  }

  async observations(): Promise<DiagnosticObservation[]> {
    const raw = await this.readRaw();
    if (Buffer.byteLength(raw, 'utf8') > this.maxBytes) throw new Error('Diagnostic activity history exceeds its storage limit');
    return this.parseEntries(raw);
  }
}

function isTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= MAX_DATE_TIMESTAMP;
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}
