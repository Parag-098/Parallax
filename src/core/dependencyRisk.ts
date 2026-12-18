import { createHash } from 'crypto';
import type { HistoryEvent } from './model';

const NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const HASH = /^[a-f0-9]{64}$/;
const SECTIONS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const;
const MAX_BLOB = 256 * 1024;
const MAX_TOTAL = 8 * 1024 * 1024;
const MAX_BLOBS = 128;
export class DependencyReviewCancelledError extends Error {
  constructor(){super('Dependency review cancelled');this.name='DependencyReviewCancelledError';}
}

export function validateProhibitedDependencies(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 256 ||
      value.some(name => typeof name !== 'string' || name.length > 214 || !NAME.test(name)) ||
      new Set(value).size !== value.length) throw new Error('Invalid prohibited npm package list');
  return [...value] as string[];
}

/** Compare declarations as npm JSON values. Versions and source text never leave this function. */
export function npmDeclarations(text: string): Map<string, string> {
  if (Buffer.byteLength(text, 'utf8') > MAX_BLOB) throw new Error('Manifest exceeds the review limit');
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid npm manifest');
  const manifest = value as Record<string, unknown>;
  const declarations = new Map<string, string>();
  for (const section of SECTIONS) {
    const entries = manifest[section];
    if (entries === undefined) continue;
    if (!entries || typeof entries !== 'object' || Array.isArray(entries)) throw new Error('Invalid dependency section');
    for (const [name, version] of Object.entries(entries)) {
      if (name.length > 214 || !NAME.test(name) || typeof version !== 'string' || version.length > 1024 ||
          declarations.size >= 2000) throw new Error('Invalid dependency declaration');
      declarations.set(section + ':' + name, version);
    }
  }
  return declarations;
}

export async function reviewProhibitedDependencies(events: readonly HistoryEvent[], options: {
  prohibited: readonly string[];
  visible: (path: string) => boolean;
  verifiedPrevious?: ReadonlyMap<string,string>;
  verifiedCreates?: ReadonlySet<string>;
  observedCreates?: ReadonlySet<string>;
  read: (hash: string, maxBytes: number) => Promise<{text: string; byteLength: number} | {tooLarge: true; byteLength: number}>;
  cancelled?: () => boolean;
}): Promise<{eventIds: Set<string>; incomplete: boolean}> {
  const prohibited = new Set(validateProhibitedDependencies(options.prohibited));
  const eventIds = new Set<string>();
  let incomplete = false, bytes = 0;
  const cache = new Map<string, Map<string, string> | undefined>();
  const cancelled = () => { if (options.cancelled?.()) throw new DependencyReviewCancelledError(); };
  async function read(hash: string): Promise<Map<string, string> | undefined> {
    cancelled();
    if (cache.has(hash)) return cache.get(hash);
    if (!HASH.test(hash) || cache.size >= MAX_BLOBS || bytes >= MAX_TOTAL) { incomplete = true; return undefined; }
    cache.set(hash, undefined);
    const maximum = Math.min(MAX_BLOB, MAX_TOTAL - bytes);
    try {
      const blob = await options.read(hash, maximum);
      cancelled();
      if ('tooLarge' in blob) { incomplete = true; return undefined; }
      const encoded = Buffer.from(blob.text, 'utf8');
      if (encoded.length !== blob.byteLength || encoded.length > maximum ||
          createHash('sha256').update(encoded).digest('hex') !== hash) throw new Error('Invalid manifest content');
      bytes += encoded.length;
      const declarations = npmDeclarations(blob.text);
      cache.set(hash, declarations);
      return declarations;
    } catch (error) {
      cancelled();
      // A failed reader may have consumed the full allowance.
      bytes += maximum;
      incomplete = true;
      return undefined;
    }
  }
  if (!prohibited.size) return { eventIds, incomplete };
  for (const event of events) {
    cancelled();
    if (!event.path || event.path.split('/').at(-1) !== 'package.json' ||
        !options.visible(event.path) || event.oldPath && !options.visible(event.oldPath) ||
        !['create', 'modify', 'save'].includes(event.kind)) continue;
    if (!event.contentHash || !event.previousHash && (event.kind !== 'create' ||
        !options.verifiedCreates?.has(event.id) && !options.observedCreates?.has(event.id))) { incomplete = true; continue; }
    if (!event.previousHash && !options.verifiedCreates?.has(event.id)) incomplete = true;
    if (event.previousHash && options.verifiedPrevious?.get(event.id)!==event.previousHash) { incomplete=true;continue; }
    if (event.contentHash === event.previousHash) continue;
    const after = await read(event.contentHash);
    const before = event.previousHash ? await read(event.previousHash) : new Map<string, string>();
    if (!after || !before) continue;
    for (const [key, version] of after) {
      const name = key.slice(key.indexOf(':') + 1);
      if (prohibited.has(name) && before.get(key) !== version) { eventIds.add(event.id); break; }
    }
  }
  return { eventIds, incomplete };
}
