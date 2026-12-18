import * as fs from 'fs/promises';
import { constants as fsConstants } from 'fs';
import * as path from 'path';
import { createHistoricalPathVisibility } from './historicalPathAccess';
import { visibleHistoricalEventIds } from './historicalVisibility';
import { HistoryEvent } from './model';
import { RiskContentScanCancelledError, scanRiskEventContent } from './riskContent';
import { HistoryStore } from './store';

export const HISTORICAL_PRIVACY_LIMITS = {
 sessions: 100, events: 2000, blobs: 500, bytes: 32 * 1024 * 1024,
} as const;

export interface HistoricalPrivacyCounts {
 sessions: number;
 events: number;
 blobs: number;
 /** Bytes read or conservatively charged after a failed bounded read. */
 bytes: number;
 matchingEvents: number;
 incomplete: boolean;
}

export interface HistoricalPrivacyOptions {
 patterns: string[];
 rootPrefixes: string[];
 /** Set only by a caller that has verified exactly one workspace root. */
 singleRoot?: boolean;
 isCancelled?: () => boolean;
 onProgress?: (counts: HistoricalPrivacyCounts) => void;
}

const MAX_EVENT_LINE = 64 * 1024;
const MAX_DIRECTORY_ENTRIES = 100_000;
const EVENT_KINDS = new Set(['create','modify','delete','rename','save','checkpoint','session-start','session-end',
 'workspace-baseline','git-commit','git-checkout','git-head','snapshot']);
const FILE_KINDS = new Set(['create','modify','delete','rename','save']);
const validFilePath = (name:unknown):name is string => typeof name === 'string' && name.length > 0 && name.length <= 4096 &&
 !name.startsWith('/') && !name.includes('\\') && !name.includes(':') && !/[\u0000-\u001f\u2028\u2029]/.test(name) &&
 name.split('/').every(part=>!!part&&part!=='.'&&part!=='..');

function check(options: HistoricalPrivacyOptions): void {
 if (options.isCancelled?.()) throw new RiskContentScanCancelledError();
}

async function readSessionIdentity(store: HistoryStore, id: string, budget: number):
 Promise<{valid: boolean; bytes: number}> {
 const maximum = Math.min(64 * 1024, budget);
 if (maximum < 1) return {valid: false, bytes: 0};
 let handle: fs.FileHandle | undefined;
 try {
  const file = path.join(store.storageDirectory, `session-${id}.json`);
  const before = await fs.lstat(file);
  if (!before.isFile() || before.isSymbolicLink() || before.size > maximum) throw new Error('Invalid session');
  handle = await fs.open(file, fsConstants.O_RDONLY | (process.platform !== 'win32' ? fsConstants.O_NOFOLLOW ?? 0 : 0));
  const stat = await handle.stat();
  if (!stat.isFile() || stat.dev !== before.dev || stat.ino !== before.ino || stat.size > maximum) throw new Error('Invalid session');
  const data = Buffer.alloc(stat.size);
  let offset = 0;
  while (offset < data.length) {
   const read = await handle.read(data, offset, data.length - offset, offset);
   if (!read.bytesRead) throw new Error('Invalid session');
   offset += read.bytesRead;
  }
  const session = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(data)) as {id?: unknown; workspaceId?: unknown; startedAt?: unknown};
  return {valid: !!session && session.id === id && session.workspaceId === store.workspaceId &&
   typeof session.startedAt === 'number' && Number.isFinite(session.startedAt) && session.startedAt >= 0, bytes: data.length};
 } catch { return {valid: false, bytes: maximum}; }
 finally { await handle?.close().catch(() => undefined); }
}

/**
 * Read an original event prefix without rebuilding an absent index or opening
 * any content. A partial or malformed prefix cannot establish provenance.
 */
async function readPrefix(store: HistoryStore, id: string, limit: number, budget: number,
 options: HistoricalPrivacyOptions): Promise<{events: HistoryEvent[]; bytes: number; complete: boolean; valid: boolean}> {
 const events: HistoryEvent[] = [], ids = new Set<string>();
 let bytes = 0, carry = Buffer.alloc(0);
 const file = path.join(store.storageDirectory, `events-${id}.jsonl`);
 const before = await fs.lstat(file);
 if (!before.isFile() || before.isSymbolicLink()) throw new Error('Invalid event source');
 const flags = fsConstants.O_RDONLY | (process.platform !== 'win32' ? fsConstants.O_NOFOLLOW ?? 0 : 0);
 const handle = await fs.open(file, flags);
 try {
  const stat = await handle.stat();
  if (!stat.isFile() || stat.dev !== before.dev || stat.ino !== before.ino) throw new Error('Invalid event source');
  const stable = async () => {
   const after=await handle.stat(),located=await fs.lstat(file);
   return located.isFile()&&!located.isSymbolicLink()&&after.dev===stat.dev&&after.ino===stat.ino&&
    located.dev===stat.dev&&located.ino===stat.ino&&after.size===stat.size&&after.mtimeMs===stat.mtimeMs&&after.ctimeMs===stat.ctimeMs;
  };
  while (bytes < stat.size && bytes < budget && events.length < limit) {
   check(options);
   const chunk = Buffer.alloc(Math.min(16 * 1024, stat.size - bytes, budget - bytes));
   const read = await handle.read(chunk, 0, chunk.length, bytes);
   if (!read.bytesRead) return {events, bytes, complete: false, valid: false};
   bytes += read.bytesRead;
   const data = Buffer.concat([carry, chunk.subarray(0, read.bytesRead)]);
   let start = 0;
   for (let i = 0; i < data.length && events.length < limit; i++) {
    if (data[i] !== 10) continue;
    const line = data.subarray(start, i);
    if (!line.length || line.length > MAX_EVENT_LINE) return {events, bytes, complete: false, valid: false};
    let event: HistoryEvent;
    try { event = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(line)) as HistoryEvent; }
    catch { return {events, bytes, complete: false, valid: false}; }
    if (!event || event.schemaVersion !== 1 || event.workspaceId !== store.workspaceId || event.sessionId !== id ||
     typeof event.id !== 'string' || !event.id || event.id.length > 128 || ids.has(event.id) || event.sequence !== events.length + 1 ||
     !EVENT_KINDS.has(event.kind) || !Number.isFinite(event.timestamp) ||
     event.path !== undefined && typeof event.path !== 'string' ||
     event.oldPath !== undefined && typeof event.oldPath !== 'string' ||
     FILE_KINDS.has(event.kind) && (!validFilePath(event.path) ||
      (event.kind==='rename' ? !validFilePath(event.oldPath) : event.oldPath!==undefined)) ||
     event.contentHash !== undefined && (typeof event.contentHash !== 'string' || !/^[a-f0-9]{64}$/.test(event.contentHash)) ||
     event.previousHash !== undefined && (typeof event.previousHash !== 'string' || !/^[a-f0-9]{64}$/.test(event.previousHash))) {
     return {events, bytes, complete: false, valid: false};
    }
    events.push(event); ids.add(event.id);
    start = i + 1;
   }
   if (events.length === limit) {
    const complete = bytes === stat.size && start === data.length;
    const unchanged=await stable();
    return {events, bytes, complete: complete&&unchanged, valid: unchanged};
   }
   carry = Buffer.from(data.subarray(start));
   if (carry.length > MAX_EVENT_LINE) return {events, bytes, complete: false, valid: false};
  }
  const unchanged=await stable();
  return {events, bytes, complete: bytes === stat.size && carry.length === 0 && unchanged, valid: carry.length === 0 && unchanged};
 } catch {
  check(options);
  return {events, bytes: Math.min(budget, bytes + 16 * 1024), complete: false, valid: false};
 } finally { await handle.close(); }
}

/**
 * Explicit, local, read-only audit of visible event-linked text. Baseline-only
 * content is outside this audit. Previous references are read only when the
 * original history establishes the same visible path and hash.
 * No paths, hashes, identifiers or source text leave this function.
 */
export async function auditHistoricalPrivacy(store: HistoryStore, options: HistoricalPrivacyOptions): Promise<HistoricalPrivacyCounts> {
 const counts: HistoricalPrivacyCounts = {sessions: 0, events: 0, blobs: 0, bytes: 0, matchingEvents: 0, incomplete: false};
 const reader = new HistoryStore(store.storageDirectory, store.workspaceId, true);
 const provenanceReader = Object.create(reader) as HistoryStore;
 const readSnapshot = reader.getSnapshotAt.bind(reader);
 provenanceReader.getSnapshotAt = async (id, sequence, maxBytes, maxFiles) => {
  check(options);
  const allowance = Math.min(maxBytes, HISTORICAL_PRIVACY_LIMITS.bytes - counts.bytes);
  if (allowance < 1) throw new Error('Audit budget exhausted');
  try {
   const result = await readSnapshot(id, sequence, allowance, maxFiles);
   counts.bytes += result?.byteLength ?? 0;
   return result;
  } catch (error) {
   counts.bytes += allowance;
   throw error;
  }
 };
 const windows = createHistoricalPathVisibility(options.patterns, options.rootPrefixes, 'win32');
 const mac = createHistoricalPathVisibility(options.patterns, options.rootPrefixes, 'darwin');
 const visible = (name: string): boolean => windows(name) && mac(name) &&
  (options.rootPrefixes.length > 0 || options.singleRoot === true || !/^@[a-f0-9]{12}\//i.test(name));
 const candidates: HistoryEvent[] = [];
 const ids = new Set<string>();
 let entries = 0;
 check(options);
 const directory = await fs.opendir(reader.storageDirectory);
 try {
  for await (const entry of directory) {
   check(options);
   if (++entries > MAX_DIRECTORY_ENTRIES) { counts.incomplete = true; break; }
   const match = /^session-([\w-]{1,128})\.json$/.exec(entry.name);
   if (!match) continue;
   if (counts.sessions >= HISTORICAL_PRIVACY_LIMITS.sessions || counts.events >= HISTORICAL_PRIVACY_LIMITS.events ||
    counts.bytes >= HISTORICAL_PRIVACY_LIMITS.bytes) { counts.incomplete = true; break; }
   counts.sessions++;
   try {
    if (!entry.isFile()) { counts.incomplete = true; continue; }
    const identity = await readSessionIdentity(reader, match[1]!, HISTORICAL_PRIVACY_LIMITS.bytes - counts.bytes);
    counts.bytes += identity.bytes;
    if (!identity.valid) { counts.incomplete = true; continue; }
    const prefix = await readPrefix(reader, match[1]!, HISTORICAL_PRIVACY_LIMITS.events - counts.events,
     HISTORICAL_PRIVACY_LIMITS.bytes - counts.bytes, options);
    counts.events += prefix.events.length;
    counts.bytes += prefix.bytes;
    if (!prefix.complete) counts.incomplete = true;
    if (!prefix.valid || prefix.events[0]?.kind !== 'session-start' || prefix.events[1]?.kind !== 'workspace-baseline') {
     counts.incomplete = true; continue;
    }
    if (prefix.events.some(event => (event.kind === 'create' || event.kind === 'modify' || event.kind === 'save') &&
     typeof event.path === 'string' && visible(event.path) && !event.contentHash)) counts.incomplete = true;
    const eligible = prefix.events.filter(event =>
     (event.kind === 'create' || event.kind === 'modify' || event.kind === 'save') &&
     typeof event.path === 'string' && visible(event.path) && !!(event.contentHash || event.previousHash));
    if (!eligible.length) continue;
    const verifiedPrevious = new Map<string,string>();
    const verified = await visibleHistoricalEventIds(provenanceReader, match[1]!, eligible,
     options.patterns, options.rootPrefixes, () => !!options.isCancelled?.(), prefix.events, verifiedPrevious, undefined, undefined, visible);
    for (const event of eligible) {
     if (!verified.has(event.id) || ids.has(event.id)) { counts.incomplete = true; continue; }
     ids.add(event.id);
     if (event.contentHash) candidates.push(event);
     if (event.previousHash) {
      if (verifiedPrevious.get(event.id) === event.previousHash)
       candidates.push({...event, contentHash: event.previousHash});
      else counts.incomplete = true;
     }
    }
   } catch {
    check(options);
    counts.incomplete = true;
   }
   options.onProgress?.({...counts});
  }
 } finally { await directory.close().catch(() => undefined); }
 check(options);
 if (candidates.length && counts.bytes < HISTORICAL_PRIVACY_LIMITS.bytes) {
  const remaining = HISTORICAL_PRIVACY_LIMITS.bytes - counts.bytes;
  const scanned = await scanRiskEventContent(candidates, {
   isPathExcluded: name => !visible(name),
   readBlob: (hash, maxBytes) => reader.getContentBounded(hash, maxBytes),
   isCancelled: options.isCancelled,
   onReadError: 'incomplete',
   limits: {maxBlobs: HISTORICAL_PRIVACY_LIMITS.blobs, maxTotalBytes: remaining},
   onProgress: state => options.onProgress?.({...counts, blobs: state.blobsRead, bytes: counts.bytes + state.bytesRead}),
  });
  counts.blobs = scanned.blobsRead;
  counts.bytes += scanned.bytesRead;
  counts.matchingEvents = scanned.matchingEventIds.size;
  counts.incomplete ||= scanned.incomplete;
 } else if (candidates.length) counts.incomplete = true;
 check(options);
 return counts;
}
