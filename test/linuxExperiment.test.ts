import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { createLinuxTerminationGuard, LinuxExperimentProvider, parseLinuxExperimentOwnership } from '../src/core/linuxExperiment';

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
