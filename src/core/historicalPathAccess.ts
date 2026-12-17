import { compileSafeGlob } from './safeGlob';
import { RestorePathPlatform, restorePathPatternKey } from './pathSafety';

/** Check a stored path against the current workspace roots and exclusion settings. */
export function createHistoricalPathVisibility(patterns: string[], rootPrefixes: readonly string[] = [], platform?:RestorePathPlatform): (file: string) => boolean {
 const rules=patterns.map(raw=>{const pattern=restorePathPatternKey(raw,platform);return{matches:compileSafeGlob(pattern),wholePath:pattern.includes('/')};});
 const excluded=(file:string):boolean=>{if(!rules.length)return false;const normalized=restorePathPatternKey(file,platform),parts=normalized.split('/'),budget={remaining:100_000};return rules.some(({matches,wholePath})=>wholePath?matches(normalized,budget):parts.some(part=>matches(part,budget)));};
 return file=>{
  if (!file || file.length>65536 || file.startsWith('/') || file.includes('\\') || /[\u0000-\u001f\u2028\u2029]/.test(file) ||
    file.split('/').some(part => !part || part === '.' || part === '..')) return false;
  let relative = file;
  if (rootPrefixes.length) {
    const slash = file.indexOf('/');
    if (slash < 0 || !file.startsWith('@') || !rootPrefixes.includes(file.slice(1, slash).toLowerCase())) return false;
    relative = file.slice(slash + 1);
  }
  return !excluded(relative) && (relative===file||!excluded(file));
 };
}

export function isHistoricalPathVisible(file: string, patterns: string[], rootPrefixes: readonly string[] = [],platform?:RestorePathPlatform): boolean {
 return createHistoricalPathVisibility(patterns,rootPrefixes,platform)(file);
}
