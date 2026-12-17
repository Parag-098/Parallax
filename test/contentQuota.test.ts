import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { contentQuotaBytes, HistoryStore } from '../src/core/store';
import { prepareRecoveryContents } from '../src/core/restore';

describe('content storage quota', () => {
  let root:string;
  const stores:HistoryStore[]=[];
  beforeEach(async()=>{root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-quota-test-'));stores.length=0;});
  afterEach(async()=>{for(const store of stores)await store.releaseWriterLease();await fs.rm(root,{recursive:true,force:true});});
  function writer(limit:number,onWarning:()=>void=()=>undefined):HistoryStore{
    const store=new HistoryStore(root,'a'.repeat(64),false,()=>limit,onWarning);stores.push(store);return store;
  }
  it('normalizes settings without silently disabling a positive quota',()=>{
    assert.equal(contentQuotaBytes(0),0);
    assert.equal(contentQuotaBytes(16.5),16*1024*1024);
    assert.equal(contentQuotaBytes(0.1),16*1024*1024);
    assert.equal(contentQuotaBytes(20000),16384*1024*1024);
    for(const value of [-1,NaN,Infinity,'0',null])assert.throws(()=>contentQuotaBytes(value),/Invalid/);
  });
  it('counts UTF-8 bytes once, serializes concurrent writes and warns once at the limit',async()=>{
    let warnings=0;const store=writer(6,()=>warnings++);
    await assert.rejects(store.storeContent('a'),/writer lease/);
    await store.acquireWriterLease();
    const hashes=await Promise.all([store.storeContent('\u00e9'),store.storeContent('\u00e9'),store.storeContent('abcd')]);
    assert.equal(hashes[0],hashes[1]);
    await assert.rejects(store.storeContent('x'),/quota reached/);
    await assert.rejects(store.storeContent('y'),/quota reached/);
    assert.equal(warnings,1);
    assert.equal((await fs.readdir(path.join(root,'content'))).length,2);
  });
  it('recounts after a different writer uses the store and preserves existing content',async()=>{
    const first=writer(5),second=writer(5);
    await first.acquireWriterLease();await first.storeContent('abc');await first.releaseWriterLease();
    await second.acquireWriterLease();await second.storeContent('de');await second.releaseWriterLease();
    await first.acquireWriterLease();await assert.rejects(first.storeContent('x'),/quota reached/);
    assert.equal(await first.getContent(await first.storeContent('abc')),'abc');
  });
  it('allows the default unlimited store and rejects invalid quota values',async()=>{
    const unlimited=writer(0);await unlimited.acquireWriterLease();await unlimited.storeContent('unlimited');
    await unlimited.releaseWriterLease();const invalid=writer(-1);await invalid.acquireWriterLease();
    await assert.rejects(invalid.storeContent('new'),/Invalid content storage quota/);
  });
  it('drains in-flight writes before releasing the lease and fences new writes',async()=>{
    const first=writer(6),second=writer(6);await Promise.all([first.acquireWriterLease(),first.acquireWriterLease()]);
    let entered!:()=>void,continueWrite!:()=>void;
    const reached=new Promise<void>(resolve=>{entered=resolve;});
    const gate=new Promise<void>(resolve=>{continueWrite=resolve;});
    const internals=first as unknown as {atomic:(file:string,data:string)=>Promise<void>};
    const atomic=internals.atomic.bind(first);
    internals.atomic=async(file,data)=>{if(path.dirname(file)===path.join(root,'content')){entered();await gate;}await atomic(file,data);};
    const write=first.storeContent('abcd');await reached;
    const release=first.releaseWriterLease();
    await assert.rejects(first.storeContent('late'),/being released/);
    assert.ok(await fs.stat(path.join(root,'recorder.lock')));
    await assert.rejects(second.acquireWriterLease(),/Another Parallax window/);
    continueWrite();await write;await release;
    await second.acquireWriterLease();await assert.rejects(second.storeContent('xyz'),/quota reached/);
    await assert.rejects(first.storeContent('abcd'),/writer lease/);
  });
  it('rejects a recovery target before any workspace mutation when the quota is full',async()=>{
    const store=writer(4);await store.acquireWriterLease();
    const workspaceFile=path.join(root,'workspace.txt');await fs.writeFile(workspaceFile,'old');
    await assert.rejects(async()=>{
      await prepareRecoveryContents(store,'old','new');
      await fs.writeFile(workspaceFile,'new');
    },/quota reached/);
    assert.equal(await fs.readFile(workspaceFile,'utf8'),'old');
    assert.equal(await store.getContent(await store.storeContent('old')),'old');
  });
  it('fails closed on an abandoned recorder reclaim claim without removing it',async()=>{
    const claim=path.join(root,'recorder.lock.reclaim'),lock=path.join(root,'recorder.lock');
    const stale=JSON.stringify({pid:2147483647,host:os.hostname()});
    await fs.writeFile(claim,stale);await fs.writeFile(lock,JSON.stringify({token:'stale',pid:2147483647,host:os.hostname()}));
    const stores=[writer(10),writer(10)];
    const results=await Promise.allSettled(stores.map(store=>store.acquireWriterLease()));
    assert.ok(results.every(result=>result.status==='rejected'&&/Abandoned recorder reclaim claim/.test(String(result.reason))));
    assert.equal(await fs.readFile(claim,'utf8'),stale);
    assert.match(await fs.readFile(lock,'utf8'),/stale/);
  });
});
