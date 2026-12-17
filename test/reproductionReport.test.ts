import * as assert from 'assert';
import { hashContent } from '../src/core/content';
import { renderReproductionReport, sanitizeReportText } from '../src/core/reproductionReport';

describe('reproduction report drafts',()=>{
 it('redacts complete and unterminated private keys and absolute paths',()=>{
  const key='-----BEGIN OPENSSH PRIVATE KEY-----\nSENSITIVEBASE64BODY\n-----END OPENSSH PRIVATE KEY-----';
  const result=sanitizeReportText(key+'\nRead /etc/ssh/private_key then retry');
  assert.ok(!result.includes('SENSITIVEBASE64BODY'));assert.ok(!result.includes('/etc/ssh'));
  assert.equal(sanitizeReportText('-----BEGIN PRIVATE KEY-----\nsecret body'),'[redacted private key]');
 });
 it('redacts likely credentials and local paths from explicitly supplied logs',()=>{
  const log=`Authorization: Bearer abcdef\nAPI_KEY=secret-value\nfailed at C:\\Users\\alice\\project\\file.ts\n/home/alice/project/file.ts\nordinary failure`;
  const safe=sanitizeReportText(log);
  assert.ok(!safe.includes('abcdef')&&!safe.includes('secret-value')&&!safe.includes('alice'));
  assert.ok(safe.includes('ordinary failure'));
  assert.throws(()=>sanitizeReportText('x'.repeat(16385)),/limit/);
 });
 it('generates an editable issue draft with evidence and escaped file names',()=>{
  const hash=hashContent('source');
  const draft=renderReproductionReport({schemaVersion:1,workspaceId:hash,digest:hash,totalBytes:6,
   entries:[{sessionId:'s1',sequence:3,path:'src/[a].ts',contentHash:hash,byteLength:6}]},
   [{profileId:'tests',status:'failed'}],'failure ``` injected');
  assert.ok(draft.includes('## Steps to reproduce')&&draft.includes('tests · failed')&&draft.includes(hash));
  assert.ok(draft.includes('src/\\[a\\].ts')&&!draft.includes('failure ``` injected'));
 });
});
