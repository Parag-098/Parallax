import { createHash } from 'crypto';
import type { HistoryEvent } from './model';
import { containsDestructiveMigrationSql, isMigrationSqlCandidate } from './migrationRisk';
import { alembicDestructiveCalls, isAlembicMigrationCandidate } from './alembicMigrationRisk';

/** Compare bounded SQL batches. Fingerprints stay in memory and are never reported. */
export function destructiveBatchFingerprints(text: string): Map<string, number> | undefined {
  if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > 2 * 1024 * 1024) return undefined;
  const result = new Map<string, number>();
  let hash = createHash('sha256'), start = 0, depth = 0, batches = 0, tokens = 0, firstWord = '';
  const token = (value: string) => {
    if (++tokens > 65536) return false;
    hash.update(`${Buffer.byteLength(value, 'utf8')}:`); hash.update(value); return true;
  };
  const finish = (end: number) => {
    if (!tokens) { start = end; return true; }
    if (++batches > 4096) return false;
    const destructive = containsDestructiveMigrationSql(text.slice(start, end));
    if (destructive === undefined) return false;
    const fingerprint = hash.digest('hex');
    if (destructive) result.set(fingerprint, (result.get(fingerprint) ?? 0) + 1);
    hash = createHash('sha256'); tokens = 0; firstWord = ''; start = end; return true;
  };
  for (let i = 0; i < text.length;) {
    const c = text[i]!, next = text[i + 1];
    if (depth === 0 && (i === 0 || text[i - 1] === '\n')) {
      const newline = text.indexOf('\n', i), end = newline < 0 ? text.length : newline;
      const go = /^[ \t]*GO(?:[ \t]+(\d+))?[ \t\r]*(?:--[^\r\n]*)?$/i.exec(text.slice(i, end));
      if (go) {
        if (go[1] !== undefined && Number(go[1]) !== 1) return undefined;
        if (!finish(i)) return undefined;
        i = newline < 0 ? end : end + 1; start = i; continue;
      }
      // Separate common newline-delimited statements following a destructive
      // statement. Other compound forms remain a single conservative batch.
      if (/^(?:DROP|TRUNCATE|DELETE|UPDATE)$/.test(firstWord) &&
          /^[ \t]*(?:SELECT|INSERT|DROP|ALTER|TRUNCATE|DELETE|UPDATE)\b/i.test(text.slice(i, end))) {
        if (!finish(i)) return undefined;
      }
    }
    if (/\s/.test(c)) { i++; continue; }
    if (c === '-' && next === '-' || c === '#' && next !== '>' && next !== '-' && (i === 0 || /\s/.test(text[i - 1]!))) {
      while (i < text.length && text[i] !== '\n' && text[i] !== '\r') i++;
      continue;
    }
    if (c === '/' && next === '*') {
      i += 2; let nested = 1;
      while (i < text.length && nested) {
        if (text[i] === '/' && text[i + 1] === '*') { nested++; i += 2; }
        else if (text[i] === '*' && text[i + 1] === '/') { nested--; i += 2; }
        else i++;
      }
      if (nested) return undefined;
      continue;
    }
    if (c === "'" || c === '"' || c === '\x60' || c === '[') {
      const begin = i++, end = c === '[' ? ']' : c; let closed = false;
      while (i < text.length) {
        if (text[i] === '\\') { i += 2; continue; }
        if (text[i] === end) {
          if (text[i + 1] === end) { i += 2; continue; }
          i++; closed = true; break;
        }
        i++;
      }
      if (!closed || !token(text.slice(begin, i))) return undefined;
      continue;
    }
    if (c === '$') {
      const tag = /^(?:\$[A-Za-z_][A-Za-z_0-9]{0,61}\$|\$\$)/.exec(text.slice(i, i + 64))?.[0];
      if (tag) {
        const end = text.indexOf(tag, i + tag.length);
        if (end < 0 || !token(text.slice(i, end + tag.length))) return undefined;
        i = end + tag.length; continue;
      }
    }
    if (c === ';' && depth === 0) {
      if (!finish(i)) return undefined;
      start = ++i; continue;
    }
    if (c === '(') depth++;
    if (c === ')' && --depth < 0) return undefined;
    if (/[A-Za-z_0-9]/.test(c)) {
      const begin = i++;
      while (i < text.length && /[A-Za-z_0-9$]/.test(text[i]!)) i++;
      const value = text.slice(begin, i);
      if (!firstWord && tokens === 0) firstWord = value.toUpperCase();
      // Preserve identifier case for case-sensitive database collations.
      const keywords = /^(?:drop|table|column|schema|database|truncate|delete|from|update|set|where|alter|with|as|select|insert|into|values|and|or|not|exists|if|null|returning|recursive)$/i;
      if (!token(keywords.test(value) ? value.toUpperCase() : value)) return undefined;
    } else {
      const point = String.fromCodePoint(text.codePointAt(i)!);
      if (!token(point)) return undefined;
      i += point.length;
    }
  }
  if (depth !== 0 || !finish(text.length)) return undefined;
  return result;
}

interface MigrationReviewOptions {
  visible: (path: string) => boolean;
  verifiedPrevious: ReadonlyMap<string, string>;
  verifiedCreates?: ReadonlySet<string>;
  observedCreates?: ReadonlySet<string>;
  read: (hash: string, maxBytes: number) => Promise<{ text: string; byteLength: number } | { tooLarge: true; byteLength: number }>;
  cancelled?: () => boolean;
}

/** Compatibility entry point for callers reviewing SQL only. */
export function reviewIntroducedMigrationSql(events:readonly HistoryEvent[],options:MigrationReviewOptions){
  return reviewIntroducedMigrations(events,options,true);
}

/** Review SQL and conventional Alembic revisions under one shared read budget. */
export async function reviewIntroducedMigrations(events: readonly HistoryEvent[], options:MigrationReviewOptions,
 sqlOnly=false): Promise<{ eventIds: Set<string>; incomplete: boolean }> {
  const eventIds = new Set<string>();
  type Result={calls:Map<string,number>;complete:boolean};
  const cache = new Map<string, Result | undefined>();
  let incomplete = false, bytes = 0;
  const check = () => { if (options.cancelled?.()) throw new Error('Migration review cancelled'); };
  async function read(hash: string,python:boolean): Promise<Result | undefined> {
    check();
    const key=(python?'alembic:':'sql:')+hash;
    if (cache.has(key)) return cache.get(key);
    if (!/^[a-f0-9]{64}$/.test(hash) || cache.size >= 128 || bytes >= 8 * 1024 * 1024) { incomplete = true; return undefined; }
    const maximum = Math.min(2 * 1024 * 1024, 8 * 1024 * 1024 - bytes);
    cache.set(key, undefined);
    try {
      const blob = await options.read(hash, maximum); check();
      if ('tooLarge' in blob) { incomplete = true; return undefined; }
      const encoded = Buffer.from(blob.text, 'utf8');
      if (encoded.length !== blob.byteLength || encoded.length > maximum || createHash('sha256').update(encoded).digest('hex') !== hash) throw new Error('Invalid SQL content');
      bytes += encoded.length;
      const batches = python?alembicDestructiveCalls(blob.text):
        (()=>{const calls=destructiveBatchFingerprints(blob.text);return calls?{calls,complete:true}:undefined;})();
      if (!batches||!batches.complete) incomplete = true;
      cache.set(key, batches); return batches;
    } catch { check(); bytes += maximum; incomplete = true; return undefined; }
  }
  for (const event of events) {
    check();
    const python=!sqlOnly&&isAlembicMigrationCandidate(event);
    if ((!python&&!isMigrationSqlCandidate(event)) || !event.path || !options.visible(event.path) || event.oldPath && !options.visible(event.oldPath)) continue;
    if (!event.contentHash || !event.previousHash && (event.kind !== 'create' ||
        !options.verifiedCreates?.has(event.id) && !options.observedCreates?.has(event.id)) ||
      event.previousHash && options.verifiedPrevious.get(event.id) !== event.previousHash) { incomplete = true; continue; }
    if (!event.previousHash && !options.verifiedCreates?.has(event.id)) incomplete = true;
    if (event.contentHash === event.previousHash) continue;
    const after = await read(event.contentHash,python);
    const before = event.previousHash ? await read(event.previousHash,python) : {calls:new Map<string, number>(),complete:true};
    if (!after || !before||!before.complete) continue;
    if ([...after.calls].some(([fingerprint, count]) => count > (before.calls.get(fingerprint) ?? 0))) eventIds.add(event.id);
  }
  return { eventIds, incomplete };
}
