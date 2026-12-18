import { createHash } from 'crypto';

const SECRET_PATTERNS:readonly RegExp[]=[
 /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/i,
 /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
 /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{20,})\b/,
 /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
 /\bsk-[A-Za-z0-9_-]{20,}\b/,
 /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/,
];

const NAMED_SECRET_ASSIGNMENT=/(?:^|[\s,{:])(?:(?:export\s+)?(?:const|let|var)\s+)?["']?[A-Za-z0-9_.-]*(?:api[_-]?key|secret|token|password|passwd|private[_-]?key|credential)[A-Za-z0-9_.-]*["']?\s*[:=]\s*["']?([^\s"'`,;})]{16,})["']?/gim;
const PLACEHOLDER_VALUES=new Set(['example_api_key_1234','replace_me_with_a_real_secret','your_api_key_here','your_token_here','changeme_please_1234','redacted_secret_value']);

/** Heuristic, local-only detector for common credentials and credential-like assignments. */
export function containsLikelySecret(text:string):boolean{
 for(const pattern of SECRET_PATTERNS)if(pattern.test(text))return true;
 for(const assignment of text.matchAll(NAMED_SECRET_ASSIGNMENT)){
  const value=assignment[1]!.toLowerCase();
  if(!PLACEHOLDER_VALUES.has(value)&&!value.startsWith('your_')&&!value.startsWith('example_')&&!value.startsWith('replace_me'))return true;
 }
 return false;
}

/**
 * Return in-memory fingerprints of recognized credentials for version comparison.
 * An unclosed key block or excessive matches makes the comparison incomplete.
 */
export function credentialFingerprints(text:string):Map<string,number>|undefined{
 if(Buffer.byteLength(text,'utf8')>2*1024*1024)return undefined;
 const result=new Map<string,number>(),ranges:Array<{start:number;end:number}>=[];let count=0;
 const add=(value:string,start:number):boolean=>{
  const end=start+value.length;
  if(ranges.some(range=>start<range.end&&range.start<end))return true;
  if(++count>1024)return false;
  ranges.push({start,end});
  const hash=createHash('sha256').update(value,'utf8').digest('hex');
  result.set(hash,(result.get(hash)??0)+1);return true;
 };
 const header=/-----BEGIN ((?:[A-Z0-9 ]+ )?PRIVATE KEY)-----/gi;
 for(let match=header.exec(text);match;match=header.exec(text)){
  const endMarker='-----END '+match[1]+'-----',end=text.indexOf(endMarker,header.lastIndex);
  if(end<0)return undefined;
  const next=header.exec(text);
  if(next&&next.index<end)return undefined;
  const stop=end+endMarker.length;
  if(!add(text.slice(match.index,stop),match.index))return undefined;
  header.lastIndex=stop;
 }
 for(const pattern of SECRET_PATTERNS.slice(1)){
  for(const match of text.matchAll(new RegExp(pattern.source,pattern.flags+'g'))){
   if(!add(match[0],match.index!))return undefined;
  }
 }
 for(const match of text.matchAll(NAMED_SECRET_ASSIGNMENT)){
  const value=match[1]!,lower=value.toLowerCase();
  if(!PLACEHOLDER_VALUES.has(lower)&&!lower.startsWith('your_')&&!lower.startsWith('example_')&&!lower.startsWith('replace_me')&&
   !add(value,match.index!+match[0].lastIndexOf(value)))return undefined;
 }
 return result;
}
