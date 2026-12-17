import * as path from 'path';
import { containsLikelySecret } from './secretDetection';
import { createHistoricalPathVisibility } from './historicalPathAccess';
import { HistoryEvent } from './model';
import { HistoryStore } from './store';
import { MAX_TEMPORAL_SYMBOL_FILE_BYTES, TemporalDeclaration, TemporalSymbolParser, TemporalSymbolSearchCancelledError } from './temporalSymbolParser';

export const TEMPORAL_SYMBOL_EVENT_LIMIT = 2_000;
export const TEMPORAL_SYMBOL_BLOB_LIMIT = 500;
export const TEMPORAL_SYMBOL_TOTAL_BYTES = 32 * 1024 * 1024;
export const TEMPORAL_SYMBOL_RESULT_LIMIT = 200;
export const TEMPORAL_SYMBOL_COMMAND_TIMEOUT_MS = 30_000;
const BASELINE_MANIFEST_BYTES = 4 * 1024 * 1024;
const BASELINE_FILE_LIMIT = 5_000;
const EVENT_PAGE_SIZE = 1_000;

export interface TemporalSymbolSearchResult {
  origin?: 'baseline' | 'event';
  sessionId: string;
  sequence: number;
  timestamp: number;
  path: string;
  contentHash: string;
  kind: TemporalDeclaration['kind'];
  name: string;
  container: string[];
  occurrence: number;
  line: number;
  column: number;
  sameNameCountInVersion: number;
}

export type TemporalSymbolLimit = 'event-window' | 'baseline-manifest' | 'unique-blobs' | 'file-bytes' | 'total-bytes' | 'results' | 'command-time' | 'unsupported-source' | 'unsupported-syntax' | 'syntax-diagnostics' | 'unreadable-content' | 'credential-like' | 'parser-resource-limit' | 'parser-failure';

export interface TemporalSymbolSearchPage {
  results: TemporalSymbolSearchResult[];
  scannedEvents: number;
  blobsRead: number;
  bytesRead: number;
  unsupportedSourceFiles: number;
  unsupportedSyntaxFiles: number;
  syntaxDiagnosticFiles: number;
  unreadableBlobs: number;
  oversizedFiles: number;
  credentialLikeBlobs: number;
  parserFailures: number;
  unsupportedDeclarations: number;
  parserVersion?: string;
  truncated: boolean;
  limitReached: TemporalSymbolLimit[];
}

export interface TemporalSymbolSearchLimits {
  maxEvents?: number;
  maxBlobs?: number;
  maxTotalBytes?: number;
  maxResults?: number;
  maxDurationMs?: number;
}

export interface TemporalSymbolSearchOptions extends TemporalSymbolSearchLimits {
  excludePatterns?: string[];
  multiRootPrefixes?: string[];
  isPathExcluded?: (historyPath: string) => boolean;
  isCancelled?: () => boolean;
  onProgress?: (state: Pick<TemporalSymbolSearchPage, 'scannedEvents' | 'blobsRead' | 'bytesRead'>) => void;
}

interface CandidateBlob {
  declarations: TemporalDeclaration[];
  sameNameCount: number;
}

interface BlobSkip { reason: 'unsupported' | 'diagnostics' | 'unreadable' | 'oversized' | 'credential' | 'parser-limit' | 'parser-failure'; }
type BlobOutcome = CandidateBlob | BlobSkip;

const supportedExtensions = new Set(['.ts', '.tsx', '.js', '.jsx', '.py']);

function bounded(value: number | undefined, fallback: number, minimum: number, maximum: number): number {
  return value === undefined || !Number.isSafeInteger(value) ? fallback : Math.max(minimum, Math.min(maximum, value));
}

function checkCancelled(options: TemporalSymbolSearchOptions): void {
  if (options.isCancelled?.()) throw new TemporalSymbolSearchCancelledError();
}

function validHistoryPath(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 4096 && !value.includes('\\') && !value.startsWith('/') && !value.split('/').some(part => !part || part === '.' || part === '..');
}

function relativePath(value: string, prefixes: readonly string[]): string {
  for (const prefix of prefixes) if (value.startsWith(`@${prefix}/`)) return value.slice(prefix.length + 2);
  return value;
}

function fileEvent(event: HistoryEvent): boolean {
  return event.kind === 'create' || event.kind === 'modify' || event.kind === 'save';
}

async function readRecentEvents(store: HistoryStore, sessionId: string, maximum: number, isCancelled?: () => boolean): Promise<{ events: HistoryEvent[]; reachedLimit: boolean }> {
  const pages: HistoryEvent[][] = [];
  let beforeSequence = Number.MAX_SAFE_INTEGER;
  let remaining = maximum;
  while (remaining > 0) {
    if (isCancelled?.()) throw new TemporalSymbolSearchCancelledError();
    const limit = Math.min(EVENT_PAGE_SIZE, remaining);
    const page = await store.eventPage(sessionId, beforeSequence, limit);
    if (isCancelled?.()) throw new TemporalSymbolSearchCancelledError();
    if (!Array.isArray(page) || page.length > limit) throw new Error('Invalid temporal symbol event page');
    if (!page.length) break;
    for (let index = 0; index < page.length; index++) {
      const sequence = page[index]!.sequence;
      if (!Number.isSafeInteger(sequence) || sequence < 0 || sequence >= beforeSequence || index > 0 && page[index - 1]!.sequence >= sequence) throw new Error('Temporal symbol events are not in strict sequence order');
    }
    pages.push(page);
    remaining -= page.length;
    beforeSequence = page[0]!.sequence;
    if (beforeSequence === 0 || page.length < limit) break;
  }
  const events = pages.reverse().flat();
  for (let index = 0; index < events.length; index++) if (index > 0 && events[index - 1]!.sequence >= events[index]!.sequence) throw new Error('Temporal symbol event pages overlap');
  return { events, reachedLimit: remaining === 0 };
}

function sourceExtension(historyPath: string, prefixes: readonly string[]): string | undefined {
  const relative = relativePath(historyPath, prefixes);
  return path.posix.extname(relative).toLowerCase();
}

function validSession(session: unknown, store: HistoryStore, sessionId: string): boolean {
  if (!session || typeof session !== 'object') return false;
  const candidate = session as { id?: unknown; workspaceId?: unknown; startedAt?: unknown };
  return candidate.id === sessionId && candidate.workspaceId === store.workspaceId && typeof candidate.startedAt === 'number' && Number.isFinite(candidate.startedAt) && candidate.startedAt >= 0;
}

/** Searches bounded, SHA-verified, event-linked declarations for one exact name in a single local session. */
export async function searchHistoricalSymbol(
  store: HistoryStore,
  sessionId: string,
  symbolName: string,
  options: TemporalSymbolSearchOptions = {},
): Promise<TemporalSymbolSearchPage> {
  const name = symbolName.trim();
  if (!/^[$#_\p{ID_Start}][$#\p{ID_Continue}]{0,127}$/u.test(name)) throw new Error('Enter one identifier name up to 128 characters');
  if (!/^[\w-]{1,128}$/.test(sessionId)) throw new Error('Invalid temporal symbol session');

  const startedAt = Date.now();
  const session = await store.getSession(sessionId);
  if (!validSession(session, store, sessionId)) throw new Error('Selected Parallax session is unavailable');
  const maxEvents = bounded(options.maxEvents, TEMPORAL_SYMBOL_EVENT_LIMIT, 1, TEMPORAL_SYMBOL_EVENT_LIMIT);
  const maxBlobs = bounded(options.maxBlobs, TEMPORAL_SYMBOL_BLOB_LIMIT, 1, TEMPORAL_SYMBOL_BLOB_LIMIT);
  const maxTotalBytes = bounded(options.maxTotalBytes, TEMPORAL_SYMBOL_TOTAL_BYTES, 1, TEMPORAL_SYMBOL_TOTAL_BYTES);
  const maxResults = bounded(options.maxResults, TEMPORAL_SYMBOL_RESULT_LIMIT, 1, TEMPORAL_SYMBOL_RESULT_LIMIT);
  const maxDurationMs = bounded(options.maxDurationMs, TEMPORAL_SYMBOL_COMMAND_TIMEOUT_MS, 1, TEMPORAL_SYMBOL_COMMAND_TIMEOUT_MS);
  const prefixes = (options.multiRootPrefixes ?? []).filter(value => /^[0-9a-f]{12}$/i.test(value)).map(value => value.toLowerCase());
  checkCancelled(options);
  const window = await readRecentEvents(store, sessionId, maxEvents, options.isCancelled);
  checkCancelled(options);

  const page: TemporalSymbolSearchPage = {
    results: [], scannedEvents: 0, blobsRead: 0, bytesRead: 0,
    unsupportedSourceFiles: 0, unsupportedSyntaxFiles: 0, syntaxDiagnosticFiles: 0,
    unreadableBlobs: 0, oversizedFiles: 0, credentialLikeBlobs: 0, parserFailures: 0,
    unsupportedDeclarations: 0, truncated: window.reachedLimit, limitReached: window.reachedLimit ? ['event-window'] : [],
  };
  const limits = new Set<TemporalSymbolLimit>(page.limitReached);
  const cache = new Map<string, BlobOutcome>();
  const uniqueHashes = new Set<string>();
  const parser = new TemporalSymbolParser();
  const isVisible=createHistoricalPathVisibility(options.excludePatterns??[],prefixes);
  const currentPathExcluded = (historyPath: string): boolean => !!options.isPathExcluded?.(historyPath) || !isVisible(historyPath);
  let stop = Date.now() - startedAt >= maxDurationMs;
  if (stop) limits.add('command-time');

  try {
    // Only the original baseline establishes the original path of its bytes.
    // Later snapshots may contain renamed files and cannot establish that origin.
    const candidates: { event: HistoryEvent; origin: 'event' | 'baseline' }[] =
      [...window.events].reverse().map(event => ({ event, origin: 'event' }));
    if (!stop) {
      checkCancelled(options);
      const initial = await store.eventPage(sessionId, 3, 3);
      checkCancelled(options);
      const start = initial.find(event => event.sequence === 1 && event.kind === 'session-start' && event.sessionId === sessionId && event.workspaceId === store.workspaceId);
      const baseline = initial.find(event => event.sequence === 2 && event.kind === 'workspace-baseline' && event.sessionId === sessionId && event.workspaceId === store.workspaceId && typeof event.id === 'string' && !!event.id && Number.isFinite(event.timestamp));
      if (start && baseline) {
        try {
          const read = await store.getSnapshotAt(sessionId, 2, BASELINE_MANIFEST_BYTES, BASELINE_FILE_LIMIT);
          checkCancelled(options);
          if (!read) limits.add('baseline-manifest');
          else {
            if (read.snapshot.inventoryComplete !== true) limits.add('baseline-manifest');
            for (const [file, hash] of Object.entries(read.snapshot.files).sort(([left], [right]) => left.localeCompare(right))) {
              checkCancelled(options);
              if (!currentPathExcluded(file)) candidates.push({ event: { ...baseline, path: file, contentHash: hash }, origin: 'baseline' });
            }
          }
        } catch (error) {
          checkCancelled(options);
          limits.add('baseline-manifest');
        }
      } else if (baseline || (window.events[0]?.sequence ?? 0) > 2) {
        limits.add('baseline-manifest');
      }
    }
    for (const { event, origin } of candidates) {
      checkCancelled(options);
      if (Date.now() - startedAt >= maxDurationMs) { limits.add('command-time'); stop = true; break; }
      if (origin === 'event') page.scannedEvents++;
      options.onProgress?.({ scannedEvents: page.scannedEvents, blobsRead: page.blobsRead, bytesRead: page.bytesRead });
      if (event.workspaceId !== store.workspaceId || event.sessionId !== sessionId || !Number.isSafeInteger(event.sequence) || event.sequence < 0 || typeof event.id !== 'string' || !event.id || !Number.isFinite(event.timestamp)) throw new Error('Temporal symbol event does not belong to the selected session');
      if ((origin === 'event' && !fileEvent(event)) || (!event.path && !event.contentHash)) continue;
      if (!validHistoryPath(event.path)) { if (event.contentHash) limits.add('unreadable-content'); continue; }
      if (!event.contentHash) continue;
      if (!/^[a-f0-9]{64}$/.test(event.contentHash)) { limits.add('unreadable-content'); continue; }
      if (currentPathExcluded(event.path)) continue;
      const extension = sourceExtension(event.path, prefixes);
      if (!extension || !supportedExtensions.has(extension)) {
        page.unsupportedSourceFiles++;
        limits.add('unsupported-source');
        continue;
      }

      const key = `${event.contentHash}:${extension}`;
      let blob = cache.get(key);
      if (!blob) {
        if (!uniqueHashes.has(event.contentHash) && uniqueHashes.size >= maxBlobs) { limits.add('unique-blobs'); stop = true; break; }
        if (page.bytesRead >= maxTotalBytes) { limits.add('total-bytes'); stop = true; break; }
        uniqueHashes.add(event.contentHash);
        checkCancelled(options);
        let read: Awaited<ReturnType<HistoryStore['getContentBounded']>> | undefined;
        try { read = await store.getContentBounded(event.contentHash, Math.min(MAX_TEMPORAL_SYMBOL_FILE_BYTES, maxTotalBytes - page.bytesRead)); }
        catch { read = undefined; }
        checkCancelled(options);
        if (Date.now() - startedAt >= maxDurationMs) { limits.add('command-time'); stop = true; break; }
        if (read === undefined) {
          page.unreadableBlobs++;
          limits.add('unreadable-content');
          blob = { reason: 'unreadable' };
          cache.set(key, blob);
        } else if ('tooLarge' in read) {
          if (read.byteLength > MAX_TEMPORAL_SYMBOL_FILE_BYTES) { page.oversizedFiles++; limits.add('file-bytes'); blob = { reason: 'oversized' }; }
          else { limits.add('total-bytes'); stop = true; break; }
          cache.set(key, blob);
        } else {
          page.blobsRead++;
          page.bytesRead += read.byteLength;
          if (containsLikelySecret(read.text)) {
            page.credentialLikeBlobs++;
            limits.add('credential-like');
            blob = { reason: 'credential' };
            cache.set(key, blob);
          } else {
            if (Date.now() - startedAt >= maxDurationMs) { limits.add('command-time'); stop = true; break; }
            const parsed = await parser.parse(read.text, extension, () => !!options.isCancelled?.(), name);
            checkCancelled(options);
            if (Date.now() - startedAt >= maxDurationMs) { limits.add('command-time'); stop = true; break; }
            const version=parsed.status==='ok'||parsed.status==='incomplete'?parsed.parserVersion:undefined;
            if(version)page.parserVersion=page.parserVersion&&page.parserVersion!==version?'multiple parsers':version;
            if (parsed.status === 'unsupported') {
              page.oversizedFiles++;
              limits.add(parsed.reason === 'too-large' ? 'file-bytes' : 'unsupported-source');
              blob = { reason: parsed.reason === 'too-large' ? 'oversized' : 'unsupported' };
            } else if (parsed.status === 'incomplete') {
              if (parsed.reason === 'syntax-diagnostics') { page.syntaxDiagnosticFiles++; limits.add('syntax-diagnostics'); blob = { reason: 'diagnostics' }; }
              else if (parsed.reason === 'timeout' || parsed.reason === 'node-limit' || parsed.reason === 'declaration-limit') { page.unsupportedSyntaxFiles++; limits.add('parser-resource-limit'); blob = { reason: 'parser-limit' }; }
              else { page.parserFailures++; limits.add('parser-failure'); blob = { reason: 'parser-failure' }; }
            } else {
              const matches = parsed.declarations.filter(declaration => declaration.name === name);
              page.unsupportedDeclarations += parsed.unsupportedDeclarationCount;
              if (parsed.unsupportedDeclarationCount) limits.add('unsupported-syntax');
              blob = { declarations: matches, sameNameCount: matches.length };
            }
            cache.set(key, blob);
          }
        }
        options.onProgress?.({ scannedEvents: page.scannedEvents, blobsRead: page.blobsRead, bytesRead: page.bytesRead });
      }

      if ('declarations' in blob) {
        for (const declaration of blob.declarations) {
          if (page.results.length >= maxResults) { limits.add('results'); stop = true; break; }
          page.results.push({
            origin, sessionId, sequence: event.sequence, timestamp: event.timestamp, path: event.path,
            contentHash: event.contentHash, kind: declaration.kind, name: declaration.name,
            container: declaration.container, occurrence: declaration.occurrence,
            line: declaration.line, column: declaration.column, sameNameCountInVersion: blob.sameNameCount,
          });
        }
      }
      if (stop) break;
    }
  } finally {
    await parser.dispose();
  }

  page.limitReached = [...limits];
  page.truncated = limits.size > 0;
  return page;
}
