import * as fs from 'fs/promises';
import { constants } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { hashContent } from './content';
import { containsLikelySecret } from './secretDetection';
import { assertStableStorageIdentity, sameStableStorageIdentity } from './storageIdentity';
import { ProcessVerificationResult, runVerificationProcess, VerificationCancellationToken, VerificationProfile } from './verificationExecution';
import { parseJunitVerificationReport } from './junitEvidence';
import { MAX_VERIFICATION_MUTATION_PATHS, verificationMutationPathId, VerificationPathCase } from './verificationMutationPath';

export interface VerificationEvidence {
 schemaVersion:1; runId:string; workspaceId:string;
 environment?:{basis:'extension-host';before:string;after?:string};
 tests?:{basis:'configured-jest-json'|'configured-junit-xml';complete:boolean;cases:{id:string;status:'passed'|'failed'|'pending'|'todo'|'unknown'}[]};
 mutations?:VerificationMutationEvidence;
}

export interface VerificationMutationEvidence {
 basis:'vscode-file-events';coverage:'observed-only'|'incomplete';fileEvents:number;documentChanges:number;
 paths?:{basis:'sha256-manifest-path-v1';pathCase:VerificationPathCase;coverage:'observed-only'|'incomplete';
  entries:{id:string;fileEvents:number;documentChanges:number}[]};
}

/** File identifiers must remain integers even on filesystems with 64-bit IDs. */
export function sameVerificationFileIdentity(a:{dev:bigint;ino:bigint},b:{dev:bigint;ino:bigint}):boolean{
 return sameStableStorageIdentity(a,b);
}

/** Counts delivered callbacks only. Silence cannot establish absence of changes. */
export class VerificationMutationObserver {
 private active=false;
 private started=false;
 private incomplete=false;
 private fileEvents=0;
 private documentChanges=0;
 private pathIncomplete=false;
 private pathsInvalidated=false;
 private readonly paths=new Map<string,{id:string;fileEvents:number;documentChanges:number}>();
 constructor(private readonly pathCase?:VerificationPathCase){}
 start():void{if(this.started){this.incomplete=true;return;}this.started=true;this.active=true;}
 observeFileEvent(manifestPath?:string):void{this.observe('file',manifestPath);}
 observeDocumentChange(manifestPath?:string):void{this.observe('document',manifestPath);}
 markIncomplete():void{
  this.incomplete=true;this.pathsInvalidated=true;this.paths.clear();
 }
 private observe(kind:'file'|'document',manifestPath?:string):void{
  if(!this.active)return;
  if(this.fileEvents+this.documentChanges>=100_000){this.incomplete=true;return;}
  if(kind==='file')this.fileEvents++;else this.documentChanges++;
  if(this.pathCase&&!this.pathsInvalidated){
   try{
    if(manifestPath===undefined)throw new Error('Missing path');
    const id=verificationMutationPathId(manifestPath,this.pathCase);
    let row=this.paths.get(id);
    if(!row){if(this.paths.size>=MAX_VERIFICATION_MUTATION_PATHS){this.pathIncomplete=true;return;}
     row={id,fileEvents:0,documentChanges:0};this.paths.set(id,row);}
    if(kind==='file')row.fileEvents++;else row.documentChanges++;
   }catch{this.pathIncomplete=true;}
  }
 }
 stop():VerificationMutationEvidence{
  if(!this.active)this.incomplete=true;
  this.active=false;
  const coverage=this.started&&!this.incomplete?'observed-only':'incomplete';
  return{basis:'vscode-file-events',coverage,fileEvents:this.fileEvents,documentChanges:this.documentChanges,
   ...(this.pathCase?{paths:{basis:'sha256-manifest-path-v1' as const,pathCase:this.pathCase,
    coverage:coverage==='incomplete'||this.pathIncomplete?'incomplete' as const:'observed-only' as const,
    entries:[...this.paths.values()].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0).map(row=>({...row}))}}:{})};
 }
}

/** Attach after stopping subscriptions, including when no other evidence was requested. */
export function attachVerificationMutations(evidence:VerificationEvidence|undefined,runId:string,workspaceId:string,mutations:VerificationMutationEvidence):VerificationEvidence{
 if(evidence&&(evidence.runId!==runId||evidence.workspaceId!==workspaceId))throw new Error('Verification evidence identity mismatch');
 const result={...(evidence??{schemaVersion:1 as const,runId,workspaceId}),mutations};validateVerificationEvidence(result);return result;
}

export function validateVerificationEvidence(value:unknown):asserts value is VerificationEvidence{
 const object=(item:unknown):item is Record<string,unknown>=>!!item&&typeof item==='object'&&!Array.isArray(item);
 const keys=(item:Record<string,unknown>,allowed:string[])=>Object.keys(item).every(key=>allowed.includes(key));
 const hash=(item:unknown)=>typeof item==='string'&&/^[a-f0-9]{64}$/.test(item);
 if(!object(value)||!keys(value,['schemaVersion','runId','workspaceId','environment','tests','mutations'])||value.schemaVersion!==1||
  typeof value.runId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.runId)||!hash(value.workspaceId)||(!value.environment&&!value.tests&&!value.mutations))throw new Error('Invalid verification evidence');
 if(value.environment!==undefined){const env=value.environment;if(!object(env)||!keys(env,['basis','before','after'])||env.basis!=='extension-host'||!hash(env.before)||env.after!==undefined&&!hash(env.after))throw new Error('Invalid environment evidence');}
 if(value.tests!==undefined){const tests=value.tests;if(!object(tests)||!keys(tests,['basis','complete','cases'])||typeof tests.basis!=='string'||!['configured-jest-json','configured-junit-xml'].includes(tests.basis)||typeof tests.complete!=='boolean'||!Array.isArray(tests.cases)||tests.cases.length>5000)throw new Error('Invalid test evidence');
  const seen=new Set<string>();for(const item of tests.cases){if(!object(item)||!keys(item,['id','status'])||!hash(item.id)||typeof item.id!=='string'||seen.has(item.id)||typeof item.status!=='string'||!['passed','failed','pending','todo','unknown'].includes(item.status))throw new Error('Invalid test evidence case');seen.add(item.id);}
 }
 if(value.mutations!==undefined){const m=value.mutations;if(!object(m)||!keys(m,['basis','coverage','fileEvents','documentChanges','paths'])||m.basis!=='vscode-file-events'||typeof m.coverage!=='string'||!['observed-only','incomplete'].includes(m.coverage)||typeof m.fileEvents!=='number'||typeof m.documentChanges!=='number'||!Number.isSafeInteger(m.fileEvents)||!Number.isSafeInteger(m.documentChanges)||m.fileEvents<0||m.documentChanges<0||m.fileEvents+m.documentChanges>100_000)throw new Error('Invalid mutation evidence');
  if(m.paths!==undefined){const p=m.paths;if(!object(p)||!keys(p,['basis','pathCase','coverage','entries'])||p.basis!=='sha256-manifest-path-v1'||
   (p.pathCase!=='win32'&&p.pathCase!=='posix')||(p.coverage!=='observed-only'&&p.coverage!=='incomplete')||
   m.coverage==='incomplete'&&p.coverage!=='incomplete'||!Array.isArray(p.entries)||p.entries.length>MAX_VERIFICATION_MUTATION_PATHS)throw new Error('Invalid mutation path evidence');
   let files=0,docs=0,previous='';
   for(const row of p.entries){if(!object(row)||!keys(row,['id','fileEvents','documentChanges'])||!hash(row.id)||typeof row.id!=='string'||row.id<=previous||
    typeof row.fileEvents!=='number'||typeof row.documentChanges!=='number'||!Number.isSafeInteger(row.fileEvents)||!Number.isSafeInteger(row.documentChanges)||
    row.fileEvents<0||row.documentChanges<0||row.fileEvents+row.documentChanges<1)throw new Error('Invalid mutation path entry');
    previous=row.id;files+=row.fileEvents;docs+=row.documentChanges;
   }
   if(files>m.fileEvents||docs>m.documentChanges||p.coverage==='observed-only'&&(files!==m.fileEvents||docs!==m.documentChanges))throw new Error('Inconsistent mutation path counts');
  }
 }
}

/** Describes the extension host only. No environment variable values are read. */
export function verificationEnvironmentFingerprint():string{
 return hashContent(JSON.stringify([1,os.platform(),os.arch(),os.release(),process.versions.node]));
}

/** Accept a bounded Jest JSON report. Names and paths never leave this parser. */
export function parseJestVerificationReport(value:unknown):NonNullable<VerificationEvidence['tests']>{
 const output:NonNullable<VerificationEvidence['tests']>={basis:'configured-jest-json',complete:true,cases:[]};
 if(!value||typeof value!=='object'||!Array.isArray((value as {testResults?:unknown}).testResults)){output.complete=false;return output;}
 const report=value as {testResults:unknown[];numTotalTests?:unknown},suites=report.testResults,seen=new Set<string>();let processed=0;
 if(suites.length>1000){output.complete=false;return output;}
 for(const suite of suites){
  if(!suite||typeof suite!=='object'){output.complete=false;continue;}
  const row=suite as {name?:unknown;assertionResults?:unknown};
  if(typeof row.name!=='string'||row.name.length>4096||!Array.isArray(row.assertionResults)){output.complete=false;continue;};
  for(const assertion of row.assertionResults){
   if(++processed>5000){output.complete=false;return output;}
   if(!assertion||typeof assertion!=='object'){output.complete=false;continue;}
   const item=assertion as {fullName?:unknown;status?:unknown};
   if(typeof item.fullName!=='string'||!item.fullName||item.fullName.length>4096||containsLikelySecret(`${row.name}\n${item.fullName}`)){output.complete=false;continue;}
   const id=hashContent(JSON.stringify([1,row.name,item.fullName]));
   if(seen.has(id)){output.complete=false;continue;}seen.add(id);
   const status=item.status==='passed'||item.status==='failed'||item.status==='pending'||item.status==='todo'?item.status:'unknown';
   if(status==='unknown')output.complete=false;
   output.cases.push({id,status});
  }
 }
 if(!Number.isSafeInteger(report.numTotalTests)||report.numTotalTests!==processed)output.complete=false;
 return output;
}

async function readReport(file:string):Promise<string>{
 const located=await fs.lstat(file,{bigint:true});assertStableStorageIdentity(located);if(!located.isFile()||located.isSymbolicLink()||located.nlink!==1n||located.size>4n*1024n*1024n)throw new Error('Unsafe verification report');
 const handle=await fs.open(file,constants.O_RDONLY|(constants.O_NOFOLLOW??0));
 try{
  const before=await handle.stat({bigint:true});if(!before.isFile()||before.nlink!==1n||!sameVerificationFileIdentity(before,located)||before.size!==located.size)throw new Error('Verification report changed');
  const bytes=Buffer.alloc(Number(before.size));let offset=0;
  while(offset<bytes.length){const part=await handle.read(bytes,offset,bytes.length-offset,offset);if(!part.bytesRead)throw new Error('Verification report changed');offset+=part.bytesRead;}
  const after=await handle.stat({bigint:true});if(after.size!==before.size||after.mtimeNs!==before.mtimeNs||after.ctimeNs!==before.ctimeNs)throw new Error('Verification report changed');
  return new TextDecoder('utf-8',{fatal:true}).decode(bytes);
 }finally{await handle.close();}
}

interface ReportDirectory {path:string;dev:bigint;ino:bigint;fileName:string;}
async function sameReportDirectory(directory:ReportDirectory):Promise<boolean>{
 try{const stat=await fs.lstat(directory.path,{bigint:true});return stat.isDirectory()&&!stat.isSymbolicLink()&&sameVerificationFileIdentity(stat,directory)&&await fs.realpath(directory.path)===directory.path;}catch{return false;}
}
async function cleanupReportDirectory(directory:ReportDirectory):Promise<void>{
 // Never recursively delete a runner-controlled directory. Leave unexpected
 // entries or a replaced directory untouched for manual inspection.
 if(!await sameReportDirectory(directory))return;
 const file=path.join(directory.path,directory.fileName);
 try{const stat=await fs.lstat(file,{bigint:true});assertStableStorageIdentity(stat);if(stat.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1n&&await sameReportDirectory(directory))await fs.unlink(file);}catch{/* The report may not exist. */}
 if(await sameReportDirectory(directory))await fs.rmdir(directory.path).catch(()=>undefined);
}

/** Run a user-confirmed profile and collect only explicitly enabled evidence. */
export async function runVerificationWithEvidence(profile:VerificationProfile,cwd:string,token:VerificationCancellationToken,runId:string,workspaceId:string):Promise<{process:ProcessVerificationResult;evidence?:VerificationEvidence}>{
 if(!profile.evidence?.environment&&!profile.evidence?.jestReport&&!profile.evidence?.junitReport)return{process:await runVerificationProcess(profile,cwd,token)};
 const evidence:VerificationEvidence={schemaVersion:1,runId,workspaceId};
 if(profile.evidence.environment)evidence.environment={basis:'extension-host',before:verificationEnvironmentFingerprint()};
 let temp:ReportDirectory|undefined,execution=profile;
 try{
  if(profile.evidence.jestReport||profile.evidence.junitReport){
   try{
    if(profile.args.filter(arg=>arg.includes('{parallaxReport}')).length!==1)throw new Error('Missing verification report placeholder');
    const directory=await fs.realpath(await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()),'parallax-verification-report-')));
    const stat=await fs.lstat(directory,{bigint:true});assertStableStorageIdentity(stat);if(!stat.isDirectory()||stat.isSymbolicLink())throw new Error('Unsafe verification report directory');
    const fileName=profile.evidence.junitReport?'report.xml':'report.json';
    temp={path:directory,dev:stat.dev,ino:stat.ino,fileName};
    const report=path.join(directory,fileName);execution={...profile,args:profile.args.map(arg=>arg.replace('{parallaxReport}',report))};
   }catch{
    const now=Date.now();evidence.tests={basis:profile.evidence.junitReport?'configured-junit-xml':'configured-jest-json',complete:false,cases:[]};
    if(evidence.environment)evidence.environment.after=verificationEnvironmentFingerprint();
    return{process:{result:token.isCancellationRequested?'cancelled':'error',startedAt:now,endedAt:now,durationMs:0,executionScopeStopped:true},evidence};
   }
  }
  const result=await runVerificationProcess(execution,cwd,token);
  if(evidence.environment)evidence.environment.after=verificationEnvironmentFingerprint();
  if(temp&&result.executionScopeStopped&&(result.result==='passed'||result.result==='failed')){
   try{if(!await sameReportDirectory(temp))throw new Error('Verification report directory changed');const report=await readReport(path.join(temp.path,temp.fileName));evidence.tests=profile.evidence.junitReport?parseJunitVerificationReport(report,profile.evidence.junitFileIdentity):parseJestVerificationReport(JSON.parse(report));}
   catch{evidence.tests={basis:profile.evidence.junitReport?'configured-junit-xml':'configured-jest-json',complete:false,cases:[]};}
  }else if(temp)evidence.tests={basis:profile.evidence.junitReport?'configured-junit-xml':'configured-jest-json',complete:false,cases:[]};
  return{process:result,evidence};
 }finally{if(temp)await cleanupReportDirectory(temp);}
}
