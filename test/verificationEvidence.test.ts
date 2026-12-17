import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { hashContent } from '../src/core/content';
import { attachVerificationMutations, parseJestVerificationReport, runVerificationWithEvidence, sameVerificationFileIdentity, validateVerificationEvidence, VerificationMutationObserver, verificationEnvironmentFingerprint } from '../src/core/verificationEvidence';
import { parseVerificationProfiles, verificationProfileFingerprint } from '../src/core/verificationExecution';
import { createVerificationState, VerificationStore } from '../src/core/verification';

const token={isCancellationRequested:false,onCancellationRequested:()=>({dispose:()=>undefined})};

describe('Opt-in verification evidence',()=>{
 it('distinguishes filesystem identities beyond the safe integer range',()=>{
  const first={dev:1n,ino:9007199254740992n},second={dev:1n,ino:9007199254740993n};
  assert.equal(Number(first.ino),Number(second.ino));assert.equal(sameVerificationFileIdentity(first,second),false);
  assert.equal(sameVerificationFileIdentity(first,{...first}),true);
  assert.equal(sameVerificationFileIdentity({dev:1n,ino:0n},{dev:1n,ino:0n}),false);
 });
 it('requires an explicit report placeholder and keeps legacy profile fingerprints stable',()=>{
  const base={id:'test',label:'Test',program:process.execPath,args:[],cwd:'.',timeoutMs:5000};
  const old=parseVerificationProfiles([base])[0]!;
  assert.equal(verificationProfileFingerprint(old),hashContent(JSON.stringify([1,base.id,base.program,base.args,base.cwd,base.timeoutMs])));
  assert.throws(()=>parseVerificationProfiles([{...base,args:['{parallaxReport}']}]),/placeholder/);
  assert.throws(()=>parseVerificationProfiles([{...base,evidence:{jestReport:true}}]),/placeholder/);
  assert.throws(()=>parseVerificationProfiles([{...base,evidence:{environment:'yes'}}]),/evidence/);
  const profile=parseVerificationProfiles([{...base,args:['--outputFile={parallaxReport}'],evidence:{environment:true,jestReport:true}}])[0]!;
  assert.notEqual(verificationProfileFingerprint(profile),verificationProfileFingerprint(old));
 });

 it('hashes test identities, bounds coverage and omits output and secret-like names',()=>{
  const report={numTotalTests:3,testResults:[{name:'/private/suite',message:'PRIVATE OUTPUT',assertionResults:[
   {fullName:'suite test',status:'passed',failureMessages:['PRIVATE OUTPUT']},
   {fullName:'suite test',status:'failed'}, {fullName:'other test',status:'pending'}]}]};
  const result=parseJestVerificationReport(report);assert.equal(result.complete,false);assert.equal(result.cases.length,2);
  assert.ok(result.cases.every(row=>/^[a-f0-9]{64}$/.test(row.id)));assert.ok(!JSON.stringify(result).includes('PRIVATE'));
  assert.ok(!JSON.stringify(result).includes('/private/suite'));assert.equal(parseJestVerificationReport({testResults:[]}).complete,false);
  assert.equal(parseJestVerificationReport({numTotalTests:5001,testResults:[{name:'s',assertionResults:Array.from({length:5001},(_,i)=>({fullName:`test ${i}`,status:'passed'}))}]}).complete,false);
 });

 it('collects a fresh configured report and links it to a completed run without storing raw names',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-verification-evidence-')),workspaceId=hashContent('workspace'),runId=randomUUID();
  try{
   const script=`require('fs').writeFileSync(process.argv[1],JSON.stringify({numTotalTests:1,testResults:[{name:'private-suite',assertionResults:[{fullName:'private test',status:'passed',failureMessages:['PRIVATE OUTPUT']}]}]}))`;
   const profile=parseVerificationProfiles([{id:'test',label:'Test',program:process.execPath,args:['-e',script,'{parallaxReport}'],cwd:'.',timeoutMs:5000,evidence:{environment:true,jestReport:true}}])[0]!;
   const result=await runVerificationWithEvidence(profile,root,token,runId,workspaceId);assert.equal(result.process.result,'passed');assert.ok(result.evidence);
   const evidence=result.evidence!;validateVerificationEvidence(evidence);assert.equal(evidence.tests?.complete,true);assert.equal(evidence.tests?.cases[0]?.status,'passed');
   assert.equal(evidence.environment?.before,verificationEnvironmentFingerprint());assert.equal(evidence.environment?.after,evidence.environment?.before);
   const store=new VerificationStore(root,workspaceId),before=createVerificationState({},true,0);
   await assert.rejects(()=>store.appendEvidence(evidence),/completed run/);
   await store.append({schemaVersion:1,kind:'started',runId,workspaceId,profileId:'test',startedAt:100,before});
   await store.append({schemaVersion:1,kind:'completed',runId,workspaceId,profileId:'test',endedAt:200,durationMs:100,result:'passed',exitCode:0,after:before,stateRelation:'exact'});
   await store.appendEvidence(evidence);assert.deepStrictEqual(await store.evidence(runId),evidence);
   const stored=await fs.readFile(path.join(root,'verification-evidence-v1.jsonl'),'utf8');assert.ok(!stored.includes('private-suite')&&!stored.includes('private test')&&!stored.includes('PRIVATE OUTPUT'));
  }finally{await fs.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
 });

 it('reports missing reports as incomplete and leaves default profiles unchanged',async()=>{
  const base={id:'test',label:'Test',program:process.execPath,args:['-e','process.exit(0)'],cwd:'.',timeoutMs:5000};
  const normal=await runVerificationWithEvidence(base,process.cwd(),token,randomUUID(),hashContent('workspace'));assert.equal(normal.evidence,undefined);
  const configured=await runVerificationWithEvidence({...base,args:[...base.args,'{parallaxReport}'],evidence:{jestReport:true}},process.cwd(),token,randomUUID(),hashContent('workspace'));
  assert.equal(configured.process.result,'passed');assert.equal(configured.evidence?.tests?.complete,false);assert.deepStrictEqual(configured.evidence?.tests?.cases,[]);
 });

 it('returns an error result when report setup fails without launching the profile',async()=>{
  const filesystem=require('fs/promises') as typeof fs,original=filesystem.mkdtemp;
  filesystem.mkdtemp=async()=>{throw new Error('temporary storage unavailable');};
  try{
   const profile={id:'test',label:'Test',program:process.execPath,args:['-e','process.exit(0)','{parallaxReport}'],cwd:'.',timeoutMs:5000,evidence:{jestReport:true}};
   const result=await runVerificationWithEvidence(profile,process.cwd(),token,randomUUID(),hashContent('workspace'));
   assert.equal(result.process.result,'error');assert.equal(result.evidence?.tests?.complete,false);
  }finally{filesystem.mkdtemp=original;}
 });

 it('counts delivered mutation callbacks without claiming complete observation',()=>{
  const observer=new VerificationMutationObserver();observer.observeFileEvent();observer.start();observer.observeFileEvent();observer.observeDocumentChange();
  const mutation=observer.stop();assert.deepStrictEqual(mutation,{basis:'vscode-file-events',coverage:'observed-only',fileEvents:1,documentChanges:1});
  observer.observeFileEvent();const runId=randomUUID(),workspaceId=hashContent('workspace');
  assert.deepStrictEqual(attachVerificationMutations(undefined,runId,workspaceId,mutation).mutations,mutation);
  assert.equal(new VerificationMutationObserver().stop().coverage,'incomplete');
  const limited=new VerificationMutationObserver();limited.start();for(let index=0;index<100_001;index++)limited.observeFileEvent();
  assert.equal(limited.stop().coverage,'incomplete');assert.equal(limited.stop().fileEvents,100_000);
  assert.throws(()=>attachVerificationMutations({schemaVersion:1,runId:randomUUID(),workspaceId},runId,workspaceId,mutation),/identity mismatch/);
 });

 it('rejects non-string evidence fields even when they coerce to valid labels',()=>{
  const identity={schemaVersion:1,runId:randomUUID(),workspaceId:hashContent('workspace')};
  assert.throws(()=>validateVerificationEvidence({...identity,tests:{basis:'configured-jest-json',complete:true,cases:[{id:hashContent('case'),status:['passed']}]}}));
  assert.throws(()=>validateVerificationEvidence({...identity,mutations:{basis:'vscode-file-events',coverage:['incomplete'],fileEvents:0,documentChanges:0}}));
 });

 it('leaves a replaced report directory untouched',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'parallax-evidence-replacement-test-'));
  let directory:string|undefined;
  try{
   const script=`const fs=require('fs'),path=require('path'),file=process.argv[1],dir=path.dirname(file);fs.writeFileSync('directory',dir);fs.renameSync(dir,dir+'.moved');fs.mkdirSync(dir);fs.writeFileSync(file,'replacement');`;
   const profile={id:'test',label:'Test',program:process.execPath,args:['-e',script,'{parallaxReport}'],cwd:'.',timeoutMs:5000,evidence:{jestReport:true}};
   const result=await runVerificationWithEvidence(profile,root,token,randomUUID(),hashContent('workspace'));
   directory=await fs.readFile(path.join(root,'directory'),'utf8');assert.ok(path.basename(directory).startsWith('parallax-verification-report-'));
   assert.equal(result.evidence?.tests?.complete,false);assert.equal(await fs.readFile(path.join(directory,'report.json'),'utf8'),'replacement');
  }finally{
   if(directory&&path.basename(directory).startsWith('parallax-verification-report-')){await fs.rm(directory,{recursive:true,force:true});await fs.rm(`${directory}.moved`,{recursive:true,force:true});}
   await fs.rm(root,{recursive:true,force:true});
  }
 });
});
