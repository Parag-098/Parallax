import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { hashContent } from '../src/core/content';
import { createWslShutdownGuard, parseWslOwnership, resolveWslCausalProfile, WslExperimentProvider } from '../src/core/wslExperiment';
import { runVerificationProcess, VerificationProfile } from '../src/core/verificationExecution';

describe('WSL causal isolation bridge',()=>{
 const nonce='a'.repeat(32);
 const scope='/sys/fs/cgroup/user.slice/user-1000.slice/user@1000.service/app.slice/parallax-'+nonce+'.scope';
 const ownership={version:1,kind:'wsl-ownership',nonce,scope,temporaryRoot:'/tmp/parallax-wsl-'+nonce};
 it('accepts only the nonce-bound user scope and exact temporary path',()=>{
  assert.equal(parseWslOwnership(JSON.stringify(ownership),nonce),scope);
  for(const altered of [
   {...ownership,scope:scope.replace('user@1000','user@1001')},
   {...ownership,scope:scope.replace(nonce,'b'.repeat(32))},
   {...ownership,scope:scope.replace('/app.slice/','/../')},
   {...ownership,temporaryRoot:'/tmp/other'}, {...ownership,extra:true}
  ])assert.equal(parseWslOwnership(JSON.stringify(altered),nonce),undefined);
  assert.equal(parseWslOwnership(JSON.stringify(ownership),'../escape'),undefined);
 });
 it('waits for a delayed scope and its stop before accepting client closure',async()=>{
  let owned=false,stops=0,kills=0,release!:()=>void;
  const stopped=new Promise<void>(resolve=>release=resolve);
  const guard=createWslShutdownGuard({closeInput(){},killClient(){kills++;},hasOwnership:()=>owned,
   async stopScope(){stops++;guard.clientClosed();await stopped;},onForced(){}},1000);
  guard.stop();
  await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(stops,0);assert.equal(kills,0);
  owned=true;
  await new Promise(resolve=>setTimeout(resolve,150));
  assert.equal(stops,1);
  let finished=false;const waiting=guard.wait().then(result=>{finished=true;return result;});
  await new Promise(resolve=>setTimeout(resolve,20));assert.equal(finished,false);
  release();assert.deepEqual(await waiting,{unknown:false});assert.equal(kills,0);
 });
 it('reports unknown when interrupted before ownership or forced to kill the client',async()=>{
  const early=createWslShutdownGuard({closeInput(){},killClient(){},hasOwnership:()=>false,
   async stopScope(){throw new Error('No owned scope');},onForced(){}},100);
  early.stop();early.clientClosed();assert.deepEqual(await early.wait(),{unknown:true});
  let killed=false,forced=false;
  const stuck=createWslShutdownGuard({closeInput(){},killClient(){killed=true;},hasOwnership:()=>false,
   async stopScope(){},onForced(){forced=true;}},30);
  stuck.stop();assert.deepEqual(await stuck.wait(),{unknown:true});assert.equal(killed,true);assert.equal(forced,true);
 });
 (process.platform==='win32'?it:it.skip)('requires the system WSL executable, exact distro and exact Python arguments',()=>{
  const profile:VerificationProfile={id:'wsl',label:'WSL',program:path.win32.join(process.env.SystemRoot??'C:\\Windows','System32','wsl.exe'),
   args:['--distribution','Ubuntu','--exec','/usr/bin/python3','-m','unittest','test_example.Case.test_one'],cwd:'.',timeoutMs:10000};
  assert.deepEqual(resolveWslCausalProfile(profile,'Ubuntu'),{framework:'unittest',testId:'test_example.Case.test_one'});
  assert.equal(resolveWslCausalProfile(profile,'Debian'),undefined);
  assert.equal(resolveWslCausalProfile({...profile,program:'wsl.exe'},'Ubuntu'),undefined);
  assert.equal(resolveWslCausalProfile({...profile,args:[...profile.args,'--extra']},'Ubuntu'),undefined);
  assert.equal(resolveWslCausalProfile({...profile,args:profile.args.map((arg,i)=>i===2?'--shell-type':arg)},'Ubuntu'),undefined);
  assert.equal(resolveWslCausalProfile({...profile,cwd:'subdir'},'Ubuntu'),undefined);
 });
 const distro=process.env.PARALLAX_TEST_WSL_CAUSAL_DISTRO;
 (process.platform==='win32'&&distro&&process.env.PARALLAX_TEST_WSL_CAUSAL_PYTEST==='1'?it:it.skip)(
  'isolates selected parameterized pytest nodes in the configured distribution',async function(){
   this.timeout(120000);
   const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-wsl-pytest-'));
   const provider=new WslExperimentProvider({distribution:distro!,helperPath:path.resolve('resources/linux-experiment.py'),
    limits:{diskBytes:64*1024*1024,memoryBytes:256*1024*1024,tasks:16,timeoutMs:15000,maxRuns:2}});
   const content="import pytest\n@pytest.mark.parametrize('value', [1, 2], ids=['one', 'two'])\ndef test_value(value):\n assert value == 1\n";
   try{
    await fs.writeFile(path.join(root,'test_example.py'),content);
    for(const [parameter,outcome] of [['one','pass'],['two','target-failure']] as const){
     const input={sourceRoot:root,files:{'test_example.py':hashContent(content)},
      testId:'test_example.py::test_value['+parameter+']',framework:'pytest' as const,category:'assertion' as const};
     const result=await provider.run(input,provider.describe(input));
     assert.equal(result.outcome,outcome,JSON.stringify(result));assert.equal(result.cleanup,'complete');
     if(outcome==='target-failure')assert.match(result.signature!,/^[a-f0-9]{64}$/);
    }
   }finally{await fs.rm(root,{recursive:true,force:true});}
  });
 (process.platform==='win32'&&distro?it:it.skip)('runs real recorded-profile and isolated outcomes with verified cleanup',async function(){
  this.timeout(120000);
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-wsl-causal-test-'));
  const profile:VerificationProfile={id:'wsl',label:'WSL',program:path.win32.join(process.env.SystemRoot??'C:\\Windows','System32','wsl.exe'),
   args:['--distribution',distro!,'--exec','/usr/bin/python3','-m','unittest','test_example.Case.test_one'],cwd:'.',timeoutMs:20000};
  const provider=new WslExperimentProvider({distribution:distro!,helperPath:path.resolve('resources/linux-experiment.py'),
   limits:{diskBytes:64*1024*1024,memoryBytes:256*1024*1024,tasks:16,timeoutMs:10000,maxRuns:6}});
  const token={isCancellationRequested:false,onCancellationRequested:()=>({dispose(){}})};
  try{
   assert.deepEqual(await provider.probe(),{outcome:'pass',cleanup:'complete'});
   for(const [expression,outcome,verification] of [['1, 1','pass','passed'],['1, 2','target-failure','failed']] as const){
    const content='import unittest\nclass Case(unittest.TestCase):\n def test_one(self):\n  self.assertEqual('+expression+')\n';
    await fs.writeFile(path.join(root,'test_example.py'),content);
    assert.equal((await runVerificationProcess(profile,root,token)).result,verification);
    const input={sourceRoot:root,files:{'test_example.py':hashContent(content)},testId:'test_example.Case.test_one',category:'assertion' as const};
    const result=await provider.run(input,provider.describe(input));
    assert.equal(result.outcome,outcome);assert.equal(result.cleanup,'complete');
    if(outcome==='target-failure')assert.match(result.signature!,/^[a-f0-9]{64}$/);
   }
   const content='import unittest\nclass Case(unittest.TestCase):\n def test_one(self):\n  while True: pass\n';
   await fs.writeFile(path.join(root,'test_example.py'),content);
   const input={sourceRoot:root,files:{'test_example.py':hashContent(content)},testId:'test_example.Case.test_one',category:'assertion' as const};
   let cancelled=false;const timer=setTimeout(()=>cancelled=true,1200);
   try{
    const result=await provider.run(input,provider.describe(input),()=>cancelled);
    assert.equal(result.outcome,'inconclusive');assert.equal(result.reason,'cancelled');assert.equal(result.cleanup,'complete');
   }finally{clearTimeout(timer);}
  }finally{await fs.rm(root,{recursive:true,force:true});}
 });
});
