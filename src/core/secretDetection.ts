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
