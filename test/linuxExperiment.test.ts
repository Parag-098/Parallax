import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { createLinuxTerminationGuard, LinuxExperimentProvider, parseLinuxExperimentOwnership, validateExperimentTarget } from '../src/core/linuxExperiment';

describe('Python experiment targets',()=>{
  it('accepts bounded unittest, pytest and doctest identifiers',()=>{
    validateExperimentTarget({testId:'test_module.Case.test_value',category:'assertion'});
    validateExperimentTarget({testId:'tests/test_example.py::TestGroup::test_value',category:'error',framework:'pytest'});
    validateExperimentTarget({testId:'tests/test_example.py::TestGroup::test_value[case-1]',category:'assertion',framework:'pytest'});
    validateExperimentTarget({testId:'example.py',category:'assertion',framework:'doctest'});
    validateExperimentTarget({testId:'pkg/sub/example.py',category:'assertion',framework:'doctest'});
    for(const testId of ['../example.py','pkg/../example.py','pkg//example.py','/example.py','pkg-name/example.py',
      'a/'.repeat(9)+'example.py','-v','example.py::test_value','example'])
      assert.throws(()=>validateExperimentTarget({testId,category:'assertion',framework:'doctest'}));
    for(const testId of ['../test_example.py::test_value','/test_example.py::test_value',
      'tests//test_example.py::test_value','test_example.py::test_value[../one]','test_example.py::test_value[]',
      'test_example.py::test_value[sk-12345678901234567890]','test_example.py::test_value[github_pat_ABCDEFGHIJKLMNOPQRST]',
      'test_example.py::test_value[xoxb-1234567890]','-q','test_example.py'])
      assert.throws(()=>validateExperimentTarget({testId,category:'assertion',framework:'pytest'}));
    assert.throws(()=>validateExperimentTarget({testId:'test_example.py::test_value',category:'assertion'}));
  });
  it('requires the selected doctest module in the verified manifest',()=>{
    const provider=new LinuxExperimentProvider({helperPath:path.join(os.tmpdir(),'helper.py'),
      cgroupPath:'/sys/fs/cgroup/delegated',limits:{diskBytes:16*1024*1024,memoryBytes:128*1024*1024,tasks:32,timeoutMs:10000,maxRuns:1}});
    const input={sourceRoot:os.tmpdir(),files:{'example.py':'a'.repeat(64)},
      testId:'example.py',category:'assertion' as const,framework:'doctest' as const};
    assert.match(provider.describe(input),/^[a-f0-9]{64}$/);
    assert.throws(()=>provider.describe({...input,files:{}}),/manifest/);
    const nested={...input,testId:'pkg/sub/example.py',files:{'pkg/__init__.py':'a'.repeat(64),
      'pkg/sub/__init__.py':'b'.repeat(64),'pkg/sub/example.py':'c'.repeat(64)}};
    assert.match(provider.describe(nested),/^[a-f0-9]{64}$/);
    assert.throws(()=>provider.describe({...nested,files:{'pkg/sub/example.py':'c'.repeat(64)}}),/manifest/);
  });
  it('requires the selected pytest file in the verified manifest',()=>{
    const provider=new LinuxExperimentProvider({helperPath:path.join(os.tmpdir(),'helper.py'),
      cgroupPath:'/sys/fs/cgroup/delegated',limits:{diskBytes:16*1024*1024,memoryBytes:128*1024*1024,tasks:32,timeoutMs:10000,maxRuns:1}});
    const input={sourceRoot:os.tmpdir(),files:{'tests/test_example.py':'a'.repeat(64)},
      testId:'tests/test_example.py::test_value',category:'assertion' as const,framework:'pytest' as const};
    assert.match(provider.describe(input),/^[a-f0-9]{64}$/);
    assert.throws(()=>provider.describe({...input,files:{}}),/manifest/);
  });
});

describe('Linux experiment probe request',()=>{
  it('includes the empty file list required by the supervisor',async function(){
    if(process.platform!=='linux')this.skip();
    try{await fs.access('/usr/bin/python3');}catch{this.skip();}
    const temp=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-probe-test-'));
    try{
      const helper=path.join(temp,'helper.py'),group='/sys/fs/cgroup/delegated';
      await fs.writeFile(helper,[
        'import json,sys','r=json.load(sys.stdin)','assert r["mode"]=="probe" and r["files"]==[]',
        'print(json.dumps(dict(version=1,kind="ownership",nonce=r["nonce"],group=r["cgroup"]+"/parallax-"+r["nonce"],temporaryRoot="/tmp/parallax-experiment-"+r["nonce"])),file=sys.stderr)',
        'print(json.dumps(dict(version=1,kind="probe",ok=True,cleanup="complete")))'
      ].join('\n'));
      const provider=new LinuxExperimentProvider({helperPath:helper,cgroupPath:group,
        limits:{diskBytes:16*1024*1024,memoryBytes:128*1024*1024,tasks:32,timeoutMs:10000,maxRuns:1}});
      assert.deepEqual(await provider.probe(),{outcome:'pass',cleanup:'complete'});
    }finally{await fs.rm(temp,{recursive:true,force:true});}
  });
});

describe('Linux experiment ownership records',()=>{
  const group='/sys/fs/cgroup/user.slice/delegated',nonce='a'.repeat(32);
  const record={version:1,kind:'ownership',nonce,group:group+'/parallax-'+nonce,
    temporaryRoot:'/tmp/parallax-experiment-'+nonce};
  const bytes=(value:unknown)=>Buffer.from(JSON.stringify(value)+'\n','utf8');
  it('accepts only the launch-specific paths and nonce',()=>{
    assert.equal(parseLinuxExperimentOwnership(bytes(record),group,nonce),true);
    for(const altered of [
      {...record,group:'/sys/fs/cgroup/other'}, {...record,temporaryRoot:'/tmp/other'},
      {...record,nonce:'b'.repeat(32)}, {...record,version:2}, {...record,extra:'ignored'},
    ])assert.equal(parseLinuxExperimentOwnership(bytes(altered),group,nonce),false);
  });
  it('rejects malformed, unterminated and oversized metadata',()=>{
    for(const data of [Buffer.from('{'),Buffer.from(JSON.stringify(record)),Buffer.alloc(4097,10),bytes(null),bytes([])])
      assert.equal(parseLinuxExperimentOwnership(data,group,nonce),false);
    assert.equal(parseLinuxExperimentOwnership(bytes(record),group,'../escape'),false);
  });
});

describe('Linux experiment termination guard',()=>{
  it('escalates and settles even when a child never closes',async()=>{
    const signals:NodeJS.Signals[]=[];
    const child={kill:(signal?:NodeJS.Signals|number)=>{signals.push(signal as NodeJS.Signals);return true;}};
    await new Promise<void>(resolve=>{
      const guard=createLinuxTerminationGuard(child,()=>{guard.clear();resolve();},5,5);
      guard.stop();guard.stop();
    });
    assert.deepEqual(signals,['SIGTERM','SIGKILL']);
  });
  it('cancels escalation when the child closes normally',async()=>{
    const signals:NodeJS.Signals[]=[];
    const child={kill:(signal?:NodeJS.Signals|number)=>{signals.push(signal as NodeJS.Signals);return true;}};
    let stuck=false;
    const guard=createLinuxTerminationGuard(child,()=>{stuck=true;},5,5);
    guard.stop();guard.clear();
    await new Promise(resolve=>setTimeout(resolve,25));
    assert.deepEqual(signals,['SIGTERM']);assert.equal(stuck,false);
  });
});
