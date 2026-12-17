import { HistoryEvent } from './model';
import { containsLikelySecret } from './secretDetection';

export const MAX_RISK_CONTENT_BLOBS = 500;
export const MAX_RISK_CONTENT_BYTES_PER_BLOB = 2 * 1024 * 1024;
export const MAX_RISK_CONTENT_TOTAL_BYTES = 32 * 1024 * 1024;

export class RiskContentScanCancelledError extends Error {
  constructor() { super('Risk content scan cancelled'); this.name = 'RiskContentScanCancelledError'; }
}

export interface RiskContentBlob {
  text: string;
  byteLength: number;
}

export type RiskContentReadResult = RiskContentBlob | { tooLarge: true; byteLength: number };

export interface RiskContentScanResult {
  matchingEventIds: ReadonlySet<string>;
  blobsRead: number;
  bytesRead: number;
  incomplete: boolean;
}

export interface RiskContentScanOptions {
  isPathExcluded: (relativePath: string) => boolean;
  readBlob: (contentHash: string, maxBytes: number) => Promise<RiskContentReadResult>;
  isCancelled?: () => boolean;
  onProgress?: (state: { blobsRead: number; bytesRead: number }) => void;
  containsSecret?: (text: string) => boolean;
  matchesContent?: (text: string) => boolean;
  onReadError?: 'throw' | 'incomplete';
  limits?: {
    maxBlobs?: number;
    maxBytesPerBlob?: number;
    maxTotalBytes?: number;
  };
}

/** Scan only event-linked text references, retaining no content in the result. */
export async function scanRiskEventContent(
  events: readonly HistoryEvent[],
  options: RiskContentScanOptions,
): Promise<RiskContentScanResult> {
  const limits = {
    maxBlobs: boundedLimit(options.limits?.maxBlobs, MAX_RISK_CONTENT_BLOBS),
    maxBytesPerBlob: boundedLimit(options.limits?.maxBytesPerBlob, MAX_RISK_CONTENT_BYTES_PER_BLOB),
    maxTotalBytes: boundedLimit(options.limits?.maxTotalBytes, MAX_RISK_CONTENT_TOTAL_BYTES),
  };
  const references = new Map<string, HistoryEvent[]>();
  let incomplete = false;

  for (const event of events) {
    if (options.isCancelled?.()) throw new RiskContentScanCancelledError();
    if (!isFileChange(event) || !event.contentHash) continue;
    if (!validPath(event.path) || !/^[a-f0-9]{64}$/.test(event.contentHash)) {
      throw new Error('Risk content event has an invalid path or content reference');
    }
    if (options.isPathExcluded(event.path)) continue;
    const existing = references.get(event.contentHash);
    if (existing) existing.push(event);
    else if (references.size < limits.maxBlobs) references.set(event.contentHash, [event]);
    else { incomplete = true; break; }
  }

  const matchingEventIds = new Set<string>();
  let blobsRead = 0;
  let bytesRead = 0;
  const entries = [...references.entries()];
  for (let index = 0; index < entries.length; index++) {
    if (options.isCancelled?.()) throw new RiskContentScanCancelledError();
    const [hash, hashEvents] = entries[index]!;
    const eligibleEvents = hashEvents.filter(event => !options.isPathExcluded(event.path!));
    if (!eligibleEvents.length) continue;
    const remainingBytes = limits.maxTotalBytes - bytesRead;
    if (remainingBytes <= 0) { incomplete = true; break; }
    const maximum = Math.min(limits.maxBytesPerBlob, remainingBytes);
    let result:RiskContentReadResult;
    try{result=await options.readBlob(hash,maximum);}
    catch(error){
      if(options.isCancelled?.())throw new RiskContentScanCancelledError();
      if(options.onReadError==='incomplete'){
       // A failed integrity check may have read the full requested allowance.
       bytesRead+=maximum;incomplete=true;continue;
      }
      throw error;
    }
    if (options.isCancelled?.()) throw new RiskContentScanCancelledError();
    if ('tooLarge' in result) { incomplete = true; continue; }
    const encodedLength = Buffer.byteLength(result.text, 'utf8');
    if (!Number.isSafeInteger(result.byteLength) || result.byteLength < 0 || encodedLength !== result.byteLength || result.byteLength > maximum) {
      throw new Error('Risk content reader returned an invalid bounded blob');
    }
    bytesRead += result.byteLength;
    blobsRead++;
    options.onProgress?.({ blobsRead, bytesRead });
    if ((options.matchesContent ?? options.containsSecret ?? containsLikelySecret)(result.text)) {
      for (const event of eligibleEvents) matchingEventIds.add(event.id);
    }
    if (bytesRead >= limits.maxTotalBytes && index + 1 < entries.length) { incomplete = true; break; }
  }
  return { matchingEventIds, blobsRead, bytesRead, incomplete };
}

/** Backward-compatible name for the default credential scan. */
export const scanRiskEventContentForSecrets=scanRiskEventContent;

function boundedLimit(value: number | undefined, maximum: number): number {
  if (value === undefined) return maximum;
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw new Error('Invalid risk content scan limit');
  return value;
}

function isFileChange(event: HistoryEvent): boolean {
  return event.kind === 'create' || event.kind === 'modify' || event.kind === 'delete' || event.kind === 'rename' || event.kind === 'save';
}

function validPath(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 4096 && !value.includes('\0') && !value.startsWith('/') && !value.includes('\\') && !value.split('/').some(part => !part || part === '.' || part === '..');
}
