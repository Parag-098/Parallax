import { BundleSummary } from './reproductionBundle';
import { containsLikelySecret } from './secretDetection';

export interface ReportVerification {profileId:string;status:string;}

/** Redact likely credentials and absolute paths from explicitly supplied report text. */
export function sanitizeReportText(text:string):string{
 if(typeof text!=='string'||Buffer.byteLength(text,'utf8')>16*1024)throw new Error('Report text exceeds its limit');
 const withoutKeys=text.replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/gi,'[redacted private key]');
 return withoutKeys.split(/\r?\n/).map(line=>{
  if(containsLikelySecret(line)||/\b(?:authorization|proxy-authorization|cookie|set-cookie)\s*:/i.test(line)||
   /\b[A-Z][A-Z0-9_]*(?:TOKEN|PASSWORD|SECRET|KEY|CREDENTIAL)[A-Z0-9_]*\s*=/i.test(line))return '[redacted]';
  return line.replace(/(?:[A-Za-z]:[\\/]|\\\\[^\s\\]+\\)[^\s"'<>]*/g,'[path redacted]')
   .replace(/(^|[\s("'=])\/[^\s"'<>]+/g,'$1[path redacted]');
 }).join('\n');
}

/** Produce an editable local issue draft. The caller chooses any optional log text. */
export function renderReproductionReport(bundle:BundleSummary,verification:readonly ReportVerification[]=bundle.verification??[],
 failureLog=''):string{
 const safe=(value:string)=>sanitizeReportText(value).replace(/[\r\n`]/g,' ').replace(/[\\\u005b\u005d()*_<>#]/g,'\\$&');
 const runs=verification.slice(0,20).map(run=>`- ${safe(run.profileId)} · ${safe(run.status)}`);
 const log=sanitizeReportText(failureLog).replace(/`{3,}/g,'[fence removed]');
 return [
  '# Reproduction report','', '## Summary','Describe the observed failure and expected behavior.','',
  '## Steps to reproduce','1. Create a new workspace from the reviewed reproduction bundle.',
  '2. Install the dependencies specified by the selected manifests or lockfiles, if included.',
  '3. Run the intended verification command after reviewing it.','',
  ...(bundle.instructions?.length?['## Selected reproduction instructions',...bundle.instructions.map((line,i)=>`${i+1}. ${safe(line)}`),'']:[]),
  '## Selected historical files',...bundle.entries.map(entry=>`- ${safe(entry.path)} · sequence ${entry.sequence} · SHA-256 ${entry.contentHash}`),
  '', '## Verification observations',...(runs.length?runs:['No verification observations supplied.']),
  ...(bundle.tasks?.length?['','## Linked task observations',...bundle.tasks.map(task=>`- ${safe(task.category)} · ${safe(task.outcome)} · session ${safe(task.sessionId)}`)]:[]),
  '', '## Sanitized failure log',...(log?['```text',log,'```']:['Add a reviewed, sanitized log if available.']),
  '', '## Environment','Add relevant platform and runtime versions. Review all text and files before sharing.','',
 ].join('\n');
}
