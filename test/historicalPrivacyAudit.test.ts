import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { auditHistoricalPrivacy, HISTORICAL_PRIVACY_LIMITS } from '../src/core/historicalPrivacyAudit';
import { RiskContentScanCancelledError } from '../src/core/riskContent';
import { HistoryStore } from '../src/core/store';

describe('historical privacy audit', () => {
 const options = {patterns: ['private/**'], rootPrefixes: []};
 async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-privacy-audit-'));
  const store = new HistoryStore(root, 'workspace');
  const session = await store.startSession();
  const base = {schemaVersion: 1 as const, workspaceId: 'workspace', sessionId: session.id};
  await store.append({...base, id: 'start', sequence: 1, timestamp: 1, kind: 'session-start'}, 10000);
  await store.append({...base, id: 'baseline', sequence: 2, timestamp: 2, kind: 'workspace-baseline'}, 10000);
  return {root, store, session, base, close: () => fs.rm(root, {recursive: true, force: true})};
 }
 const credential = 'ghp_' + 'A'.repeat(36);

 it('accepts literal root-shaped paths only with trusted single-root context',async()=>{
  const f=await fixture();
  try{
   const hash=await f.store.storeContent(credential),origin='@012345abcdef/file.ts';
   await f.store.snapshot(f.session.id,2,{[origin]:hash},true);
   await f.store.append({...f.base,id:'rename',sequence:3,timestamp:3,kind:'rename',oldPath:origin,path:'src/file.ts'},10000);
   await f.store.append({...f.base,id:'save',sequence:4,timestamp:4,kind:'save',path:'src/file.ts',contentHash:hash},10000);
   const unknown=await auditHistoricalPrivacy(f.store,options);
   assert.equal(unknown.blobs,0);assert.equal(unknown.incomplete,true);
   const trusted=await auditHistoricalPrivacy(f.store,{...options,singleRoot:true});
   assert.equal(trusted.blobs,1);assert.equal(trusted.matchingEvents,1);assert.equal(trusted.incomplete,false);
  }finally{await f.close();}
 });

 it('reports malformed file paths as incomplete without reading content',async()=>{
  const f=await fixture();
  try{
   await f.store.snapshot(f.session.id,2,{},true);
   const hash=await f.store.storeContent(credential);
   for(const file of [undefined,'../outside.ts','C:/outside.ts']){
    const row={...f.base,id:'malformed',sequence:3,timestamp:3,kind:'create',path:file,contentHash:hash};
    const source=path.join(f.root,`events-${f.session.id}.jsonl`);
    const original=(await fs.readFile(source,'utf8')).split('\n').slice(0,2).join('\n')+'\n';
    await fs.writeFile(source,original+JSON.stringify(row)+'\n');
    const result=await auditHistoricalPrivacy(f.store,options);
    assert.equal(result.incomplete,true);assert.equal(result.blobs,0);
   }
  }finally{await f.close();}
 });

 it('counts visible event-linked versions only and does not expose values or write history', async () => {
  const f = await fixture();
  try {
   const baseline = await f.store.storeContent('password=' + 'B'.repeat(20));
   const hidden = await f.store.storeContent('token=' + 'C'.repeat(20));
   const visible = await f.store.storeContent(credential);
   await f.store.snapshot(f.session.id, 2, {'src/baseline.ts': baseline, 'private/hidden.ts': hidden}, true);
   await f.store.append({...f.base, id: 'create', sequence: 3, timestamp: 3, kind: 'create', path: 'src/a.ts', contentHash: visible}, 10000);
   await f.store.append({...f.base, id: 'save', sequence: 4, timestamp: 4, kind: 'save', path: 'src/a.ts', contentHash: visible}, 10000);
   await f.store.append({...f.base, id: 'hidden', sequence: 5, timestamp: 5, kind: 'save', path: 'private/hidden.ts', contentHash: hidden}, 10000);
   // The excluded blob must never be opened, even if it is absent.
   await fs.rm(path.join(f.root, 'content', hidden));
   const eventFile = path.join(f.root, `events-${f.session.id}.jsonl`);
   const before = await fs.readFile(eventFile);
   const result = await auditHistoricalPrivacy(f.store, options);
   assert.equal(result.sessions, 1);
   assert.equal(result.events, 5);
   assert.equal(result.blobs, 1);
   assert.equal(result.matchingEvents, 2);
   assert.equal(result.incomplete, false);
   assert.deepEqual(Object.keys(result).sort(), ['blobs','bytes','events','incomplete','matchingEvents','sessions']);
   for (const value of [credential, visible, hidden, baseline, 'src/a.ts', f.session.id]) assert.ok(!JSON.stringify(result).includes(value));
   assert.deepEqual(await fs.readFile(eventFile), before);
  } finally { await f.close(); }
 });

 it('withholds a visible rename destination when the original path was excluded', async () => {
  const f = await fixture();
  try {
   const hidden = await f.store.storeContent(credential);
   await f.store.snapshot(f.session.id, 2, {'private/hidden.ts': hidden}, true);
   await f.store.append({...f.base, id: 'rename', sequence: 3, timestamp: 3, kind: 'rename',
    oldPath: 'private/hidden.ts', path: 'src/visible.ts'}, 10000);
   await f.store.append({...f.base, id: 'save', sequence: 4, timestamp: 4, kind: 'save',
    path: 'src/visible.ts', contentHash: hidden}, 10000);
   await fs.rm(path.join(f.root, 'content', hidden));
   const result = await auditHistoricalPrivacy(f.store, options);
   assert.equal(result.blobs, 0);
   assert.equal(result.matchingEvents, 0);
   assert.equal(result.incomplete, true);
  } finally { await f.close(); }
 });

 it('checks previous references against the original visible path before reading', async () => {
  const f = await fixture();
  const original = HistoryStore.prototype.getContentBounded;
  const reads: string[] = [];
  try {
   const prior = await f.store.storeContent(credential);
   const hidden = await f.store.storeContent('password=' + 'D'.repeat(20));
   const next = await f.store.storeContent('ordinary text');
   await f.store.snapshot(f.session.id, 2, {'src/a.ts': prior, 'private/b.ts': hidden}, true);
   await f.store.append({...f.base, id: 'modify', sequence: 3, timestamp: 3, kind: 'modify',
    path: 'src/a.ts', contentHash: next, previousHash: prior}, 10000);
   await f.store.append({...f.base, id: 'bad-previous', sequence: 4, timestamp: 4, kind: 'modify',
    path: 'src/a.ts', contentHash: next, previousHash: hidden}, 10000);
   HistoryStore.prototype.getContentBounded = async function(hash, maxBytes) {
    reads.push(hash);
    return original.call(this, hash, maxBytes);
   };
   const result = await auditHistoricalPrivacy(f.store, options);
   assert.deepEqual(new Set(reads), new Set([prior, next]));
   assert.equal(result.matchingEvents, 1);
   assert.equal(result.incomplete, true);
  } finally {
   HistoryStore.prototype.getContentBounded = original;
   await f.close();
  }
 });

 it('marks unavailable provenance and corrupt blobs incomplete', async () => {
  const f = await fixture();
  try {
   const hash = await f.store.storeContent(credential);
   await f.store.snapshot(f.session.id, 2, {}, true);
   await f.store.append({...f.base, id: 'create', sequence: 3, timestamp: 3, kind: 'create', path: 'src/a.ts', contentHash: hash}, 10000);
   await fs.writeFile(path.join(f.root, 'content', hash), 'corrupt');
   const result = await auditHistoricalPrivacy(f.store, options);
   assert.equal(result.incomplete, true);
   assert.equal(result.matchingEvents, 0);
   await fs.rm(path.join(f.root, `snapshot-${f.session.id}-2.json`));
   const missing = await auditHistoricalPrivacy(f.store, options);
   assert.equal(missing.incomplete, true);
   assert.equal(missing.blobs, 0);
  } finally { await f.close(); }
 });

 it('bounds the event prefix and reports truncated coverage', async () => {
  const f = await fixture();
  try {
   await f.store.snapshot(f.session.id, 2, {}, true);
   const hash = await f.store.storeContent('ordinary text');
   const rows: string[] = [];
   for (let sequence = 3; sequence <= 2001; sequence++) {
    rows.push(JSON.stringify({...f.base, id: `event-${sequence}`, sequence, timestamp: sequence,
     kind: sequence === 3 ? 'create' : 'save', path: 'src/a.ts', contentHash: hash}));
   }
   await fs.appendFile(path.join(f.root, `events-${f.session.id}.jsonl`), rows.join('\n') + '\n');
   const result = await auditHistoricalPrivacy(f.store, options);
   assert.equal(result.events, HISTORICAL_PRIVACY_LIMITS.events);
   assert.equal(result.incomplete, true);
   assert.equal(result.blobs, 1);
   assert.ok(result.bytes <= HISTORICAL_PRIVACY_LIMITS.bytes);
  } finally { await f.close(); }
 });

 it('cancels without returning a partial result', async () => {
  const f = await fixture();
  try {
   await assert.rejects(auditHistoricalPrivacy(f.store, {...options, isCancelled: () => true}), RiskContentScanCancelledError);
  } finally { await f.close(); }
 });
});
