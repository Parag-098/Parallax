import * as fs from 'fs/promises';
import { constants as fsConstants } from 'fs';
import * as path from 'path';
import { hashContent } from './content';
import { createHistoricalPathVisibility } from './historicalPathAccess';
import { HistoricalFileReader } from './historicalFileReader';
import { assertHistoryImportComplete, HistoryStore } from './store';
import { VerificationStore } from './verification';
import { containsLikelySecret } from './secretDetection';
import { DevelopmentMemoryStore, MemoryEvidence, MEMORY_CATEGORIES, MemoryCategory, searchMemoryNotes } from './developmentMemory';
import { RecoveryPreviewPlanner } from './recoveryPreview';
import { CausalResultStore } from './causalResults';
import { summarizeDevelopmentSession } from './developmentSummary';
import { deriveDevelopmentKnowledge, deriveProjectKnowledge } from './developmentKnowledge';
import { compareHistoricalStates } from './historicalStateComparison';
import { measureWorkspaceStorage } from './workspaceOverview';
import { createMemoryActivityResolver, createMemoryCausalResolver, createMemoryTaskResolver, memoryEventKey, visibleMemoryEventKeys } from './developmentMemoryEvidence';
import { latestPassingState } from './lastKnownWorkingState';
import { ExperimentWorkspaceManager } from './experimentWorkspaces';
import { auditContentStorage } from './contentStorageAudit';

const defaults=['**/node_modules/**','**/.git/**','**/dist/**','**/build/**','**/.parallax/**',
  '**/.env','**/.env.*','**/.npmrc','**/*.pem','**/*.key','**/id_rsa','**/id_ed25519','**/secrets/**'];
const idPattern=/^[\w-]{1,128}$/;
export type InspectionOperation='storage-audit'|'sessions'|'events'|'search'|'verification'|'working-states'|'preview'|'historical-content'|'memory'|'knowledge'|'investigations'|'experiments'|'session-summary'|'recovery-preview'|'compare-states'|'checkpoints'|'storage'|'diagnostics';
export interface InspectionConfig { directory:string; workspaceId:string; patterns:string[]; rootPrefixes:string[]; /** Trusted caller has verified exactly one workspace root. */ singleRoot?:boolean; }
export interface InspectionResponse { schemaVersion:1; operation:InspectionOperation; data:unknown; }
export interface SelectedVersion { sessionId:string; sequence:number; path:string; }
export interface SelectedContent extends SelectedVersion { contentHash:string; text:string; }

function object(value:unknown):Record<string,unknown>{
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Expected an object');
  return value as Record<string,unknown>;
}
function keys(value:Record<string,unknown>,allowed:string[]):void{
  if(Object.keys(value).some(key=>!allowed.includes(key)))throw new Error('Unknown input field');
}
function integer(value:unknown,fallback:number,min:number,max:number):number{
  if(value===undefined)return fallback;
  if(!Number.isSafeInteger(value)||Number(value)<min||Number(value)>max)throw new Error('Invalid numeric input');
  return Number(value);
}
function session(value:unknown):string{
  if(typeof value!=='string'||!idPattern.test(value))throw new Error('Invalid session ID');
  return value;
}
function strings(value:unknown,max:number,length:number):string[]{
  if(!Array.isArray(value)||value.length>max||value.some(v=>typeof v!=='string'||!v.length||v.length>length))throw new Error('Invalid inspection policy');
  return value as string[];
}

export async function loadInspectionPolicy(policyFile:string):Promise<{patterns:string[];rootPrefixes:string[]}>{
  if(!path.isAbsolute(policyFile))throw new Error('Invalid inspection policy path');
  const policyStat=await fs.lstat(policyFile);
  if(!policyStat.isFile()||policyStat.isSymbolicLink()||policyStat.size>65536)throw new Error('Invalid inspection location');
  const handle=await fs.open(policyFile,fsConstants.O_RDONLY|(process.platform!=='win32'?(fsConstants.O_NOFOLLOW??0):0));
  let policyText:string;
  try{
    const info=await handle.stat();
    if(!info.isFile()||info.size>65536)throw new Error('Invalid inspection policy');
    const bytes=Buffer.alloc(info.size);let offset=0;
    while(offset<bytes.length){const read=await handle.read(bytes,offset,bytes.length-offset,offset);if(!read.bytesRead)throw new Error('Inspection policy changed');offset+=read.bytesRead;}
    const extra=await handle.read(Buffer.alloc(1),0,1,bytes.length);if(extra.bytesRead)throw new Error('Inspection policy changed');
    policyText=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  }finally{await handle.close();}
  const policy=object(JSON.parse(policyText) as unknown);
  keys(policy,['excludePatterns','rootPrefixes']);
  const patterns=strings(policy.excludePatterns,512,512),rootPrefixes=strings(policy.rootPrefixes,64,12).map(p=>p.toLowerCase());
  if(rootPrefixes.some(p=>!/^[a-f0-9]{12}$/.test(p))||new Set(rootPrefixes).size!==rootPrefixes.length)throw new Error('Invalid root prefixes');
  return {patterns:[...defaults,...patterns],rootPrefixes};
}
/** The policy file is explicitly selected by the operator; history is never modified. */
export async function loadInspectionConfig(directory:string,workspaceId:string,policyFile:string,allowPendingMerge=false,allowPendingDeletion=false):Promise<InspectionConfig>{
  if(!path.isAbsolute(directory)||!/^[a-f0-9]{64}$/.test(workspaceId))throw new Error('Invalid inspection configuration');
  const root=await fs.lstat(directory);
  if(!root.isDirectory()||root.isSymbolicLink())throw new Error('Invalid inspection location');
  await assertHistoryImportComplete(directory,allowPendingMerge,allowPendingDeletion);
  return {directory:await fs.realpath(directory),workspaceId,...await loadInspectionPolicy(policyFile)};
}

async function regularFile(file:string,maxBytes:number):Promise<void>{
  let info;
  try{info=await fs.lstat(file);}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return;throw error;}
  if(!info.isFile()||info.isSymbolicLink()||info.size>maxBytes)throw new Error('Inspection storage entry is unsafe or exceeds its limit');
}

/** A read-only facade with fixed storage and policy; callers cannot select another path. */
export class LocalInspection {
  private readonly store:HistoryStore;
  private readonly visible:(file:string)=>boolean;
  private readonly reader=new HistoricalFileReader();
  private readonly recoveryPlanner=new RecoveryPreviewPlanner();
  constructor(private readonly config:InspectionConfig){
    this.store=new HistoryStore(config.directory,config.workspaceId,true);
    const visible=createHistoricalPathVisibility(config.patterns,config.rootPrefixes);
    // A root-shaped path without a configured root is ambiguous; omit it.
    this.visible=file=>(config.rootPrefixes.length>0||config.singleRoot===true||!/^@[a-f0-9]{12}\//i.test(file))&&visible(file);
  }
  get workspaceId():string{return this.config.workspaceId;}
  dispose():void{this.reader.dispose();this.recoveryPlanner.dispose();}
  private async checkStore(isCancelled:()=>boolean):Promise<void>{
    // Catalog reads may inspect session and checkpoint metadata. Bound and reject
    // links before opening any of those entries, including the schema marker.
    const dir=await fs.opendir(this.config.directory);let count=0;
    for await(const entry of dir){
      if(isCancelled())throw new Error('Inspection cancelled');
      if(++count>100_000)throw new Error('Inspection directory exceeds its entry limit');
      if(entry.isSymbolicLink())throw new Error('Inspection storage contains a symbolic link');
      if(entry.name==='schema.json')
        await regularFile(path.join(this.config.directory,entry.name),65536);
    }
    const content=path.join(this.config.directory,'content');
    try{const info=await fs.lstat(content);if(!info.isDirectory()||info.isSymbolicLink())throw new Error('Invalid content directory');}
    catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
  }
  async readSelectedVersions(selection:unknown,isCancelled:()=>boolean=()=>false,maxContentBytes=2*1024*1024):Promise<SelectedContent[]>{
    if(!Number.isSafeInteger(maxContentBytes)||maxContentBytes<1||maxContentBytes>2*1024*1024)throw new Error('Invalid content limit');
    if(!Array.isArray(selection)||!selection.length||selection.length>100)throw new Error('Invalid version selection');
    const seen=new Set<string>();
    const versions=selection.map(value=>{
      const args=object(value);keys(args,['sessionId','sequence','path']);
      const sessionId=session(args.sessionId),sequence=integer(args.sequence,-1,0,Number.MAX_SAFE_INTEGER-1);
      if(sequence<0||typeof args.path!=='string'||args.path.length>4096||!this.visible(args.path))throw new Error('Invalid or excluded historical path');
      const key=JSON.stringify([sessionId,sequence,args.path]);if(seen.has(key))throw new Error('Duplicate version selection');
      seen.add(key);return{sessionId,sequence,path:args.path};
    });
    await this.checkStore(isCancelled);
    const result:SelectedContent[]=[];let total=0;
    for(const version of versions){
      if(isCancelled())throw new Error('Inspection cancelled');
      if(!await this.store.getSession(version.sessionId))throw new Error('Session is unavailable');
      await regularFile(path.join(this.config.directory,`events-${version.sessionId}.jsonl`),32*1024*1024);
      const text=await this.reader.read(this.store,version.sessionId,version.sequence,version.path,maxContentBytes,isCancelled,
        {patterns:this.config.patterns,rootPrefixes:this.config.rootPrefixes,singleRoot:this.config.singleRoot});
      if(text===undefined||Buffer.byteLength(text,'utf8')>maxContentBytes||containsLikelySecret(text))throw new Error('Historical content is unavailable or excluded');
      total+=Buffer.byteLength(text,'utf8');if(total>16*1024*1024)throw new Error('Selected content exceeds the total limit');
      result.push({...version,contentHash:hashContent(text),text});
    }
    if(isCancelled())throw new Error('Inspection cancelled');
    return result;
  }
  async execute(operation:InspectionOperation,input:unknown={},isCancelled:()=>boolean=()=>false):Promise<InspectionResponse>{
    const args=object(input),wrap=(data:unknown):InspectionResponse=>{
      if(isCancelled())throw new Error('Inspection cancelled');
      return{schemaVersion:1,operation,data};
    };
    if(operation==='sessions'){
      keys(args,['limit','before']);
      const size=integer(args.limit,50,1,100);
      let before:{timestamp:number;id:string}|undefined;
      if(args.before!==undefined){const cursor=object(args.before);keys(cursor,['timestamp','id']);before={timestamp:integer(cursor.timestamp,0,0,Number.MAX_SAFE_INTEGER),id:session(cursor.id)};}
      await this.checkStore(isCancelled);
      const page=await this.store.sessionsPage(size,before,isCancelled);
      return wrap({items:page.items.map(s=>({id:s.id,startedAt:s.startedAt,...(s.endedAt!==undefined?{endedAt:s.endedAt}:{})})),
        complete:page.complete,...(page.hasMore&&page.nextCursor?{next:page.nextCursor}:{})});
    }
    if(operation==='events'||operation==='search'){
      keys(args,operation==='search'?['sessionId','before','limit','query']:['sessionId','before','limit']);
      const sessionId=session(args.sessionId),before=integer(args.before,Number.MAX_SAFE_INTEGER,1,Number.MAX_SAFE_INTEGER);
      const size=integer(args.limit,50,1,100);
      if(operation==='search'&&(typeof args.query!=='string'||!args.query.length||args.query.length>256))throw new Error('Invalid path query');
      await this.checkStore(isCancelled);
      if(!await this.store.getSession(sessionId))throw new Error('Session is unavailable');
      await regularFile(path.join(this.config.directory,`events-${sessionId}.jsonl`),32*1024*1024);
      const raw=await this.store.eventPage(sessionId,before,size+1);
      const selected=raw.slice(-size).reverse(),last=selected.at(-1);
      const items=selected.filter(e=>{
        if(e.workspaceId!==this.config.workspaceId||e.sessionId!==sessionId||!/^[\w-]{1,128}$/.test(e.id)||!Number.isSafeInteger(e.sequence)||e.sequence<0)return false;
        if(!e.path||!this.visible(e.path)||e.oldPath&&!this.visible(e.oldPath))return false;
        return operation!=='search'||[e.path,e.oldPath??''].some(p=>p.toLowerCase().includes((args.query as string).toLowerCase()));
      }).map(e=>({id:e.id,sequence:e.sequence,timestamp:e.timestamp,kind:e.kind,path:e.path,...(e.oldPath?{oldPath:e.oldPath}:{})}));
      return wrap({items,...(raw.length>size&&last&&last.sequence>0?{next:last.sequence}:{})});
    }
    if(operation==='verification'){
      keys(args,['limit']);const size=integer(args.limit,50,1,100);await this.checkStore(isCancelled);
      const dir=path.join(this.config.directory,'verification');
      try{const info=await fs.lstat(dir);if(!info.isDirectory()||info.isSymbolicLink())throw new Error('Invalid verification directory');}
      catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return wrap({items:[]});throw error;}
      await regularFile(path.join(dir,'verification-v1.jsonl'),16*1024*1024);
      const runs=await new VerificationStore(dir,this.config.workspaceId).runs();
      return wrap({items:runs.sort((a,b)=>b.startedAt-a.startedAt).slice(0,size).map(r=>({
        runId:r.runId,profileId:r.profileId,startedAt:r.startedAt,result:r.result,status:r.status,
        ...(r.sessionId?{sessionId:r.sessionId}:{})
      })),truncated:runs.length>size});
    }
    if(operation==='working-states'){
      keys(args,['limit','profileId']);const size=integer(args.limit,20,1,100);
      if(args.profileId!==undefined&&(typeof args.profileId!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(args.profileId)||containsLikelySecret(args.profileId)))throw new Error('Invalid verification profile');
      await this.checkStore(isCancelled);const dir=path.join(this.config.directory,'verification');
      try{const info=await fs.lstat(dir);if(!info.isDirectory()||info.isSymbolicLink())throw new Error('Invalid verification directory');}
      catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return wrap({items:[],truncated:false,currentStateCompared:false});throw error;}
      await regularFile(path.join(dir,'verification-v1.jsonl'),16*1024*1024);
      const runs=await new VerificationStore(dir,this.config.workspaceId).runs();
      const byProfile=new Map<string,typeof runs>();
      for(const run of runs){
        if(isCancelled())throw new Error('Inspection cancelled');
        if(run.workspaceId!==this.config.workspaceId||containsLikelySecret(run.profileId)||args.profileId!==undefined&&run.profileId!==args.profileId)continue;
        const group=byProfile.get(run.profileId)??[];group.push(run);byProfile.set(run.profileId,group);
      }
      const states=[...byProfile].flatMap(([profileId,group])=>{
        const state=latestPassingState(group,profileId);if(!state)return [];
        return [{profileId,runId:state.run.runId,verifiedAt:state.verifiedAt,fingerprint:state.fingerprint,
          ...(state.run.profileFingerprint?{profileFingerprint:state.run.profileFingerprint}:{}),
          ...(state.run.sessionId?{sessionId:state.run.sessionId}:{})}];
      }).sort((a,b)=>b.verifiedAt-a.verifiedAt||(a.profileId<b.profileId?-1:a.profileId>b.profileId?1:0));
      return wrap({items:states.slice(0,size),truncated:states.length>size,currentStateCompared:false});
    }
    if(operation==='session-summary'||operation==='knowledge'){
      keys(args,['sessionId']);const sessionId=operation==='knowledge'&&args.sessionId===undefined?undefined:session(args.sessionId);
      await this.checkStore(isCancelled);
      if(sessionId)await regularFile(path.join(this.config.directory,'events-'+sessionId+'.jsonl'),32*1024*1024);
      else for(const item of (await this.store.sessionsPage(10,undefined,isCancelled)).items)
       await regularFile(path.join(this.config.directory,'events-'+session(item.id)+'.jsonl'),32*1024*1024);
      const dir=path.join(this.config.directory,'verification');
      try{const info=await fs.lstat(dir);if(!info.isDirectory()||info.isSymbolicLink())throw new Error('Invalid verification directory');
       await regularFile(path.join(dir,'verification-v1.jsonl'),16*1024*1024);
      }catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
      const verification=new VerificationStore(dir,this.config.workspaceId);
      if(!sessionId)return wrap(await deriveProjectKnowledge(this.store,verification,this.config.patterns,this.config.rootPrefixes,isCancelled));
      if(operation==='knowledge')return wrap(await deriveDevelopmentKnowledge(this.store,verification,sessionId,
       this.config.patterns,this.config.rootPrefixes,isCancelled));
      const summary=await summarizeDevelopmentSession(this.store,verification,sessionId,isCancelled,this.visible);
      return wrap({...summary,checkpoints:summary.checkpoints.map(checkpoint=>({sequence:checkpoint.sequence}))});
    }
    if(operation==='compare-states'){
      keys(args,['before','after']);
      const point=(value:unknown)=>{const p=object(value);keys(p,['sessionId','sequence']);
       const sequence=integer(p.sequence,-1,2,5000);if(sequence<2)throw new Error('Invalid comparison sequence');
       return {sessionId:session(p.sessionId),sequence};};
      const before=point(args.before),after=point(args.after);
      await this.checkStore(isCancelled);
      for(const p of [before,after]){
       if(!await this.store.getSession(p.sessionId))throw new Error('Session is unavailable');
       await regularFile(path.join(this.config.directory,'events-'+p.sessionId+'.jsonl'),32*1024*1024);
      }
      return wrap(await compareHistoricalStates(this.store,before,after,{...this.config,rejectUnscopedRoots:true},isCancelled));
    }
    if(operation==='checkpoints'){
      keys(args,['limit','before']);const limit=integer(args.limit,50,1,100);
      let before:{timestamp:number;id:string}|undefined;
      if(args.before!==undefined){const cursor=object(args.before);keys(cursor,['timestamp','id']);
       before={timestamp:integer(cursor.timestamp,0,0,Number.MAX_SAFE_INTEGER),id:session(cursor.id)};}
      await this.checkStore(isCancelled);
      const items:NonNullable<Awaited<ReturnType<HistoryStore['getCheckpoint']>>>[]=[];
      let scanned=0,complete=true;
      const directory=await fs.opendir(this.config.directory);
      for await(const entry of directory){
       if(isCancelled())throw new Error('Inspection cancelled');
       if(++scanned>100000)throw new Error('Checkpoint catalog exceeds its limit');
       const match=/^checkpoint-([\w-]{1,128})\.json$/.exec(entry.name);if(!match)continue;
       const item=await this.store.getCheckpoint(match[1]!);if(!item){complete=false;continue;}
       if(before&&(item.timestamp>before.timestamp||item.timestamp===before.timestamp&&item.id<=before.id))continue;
       items.push(item);items.sort((a,b)=>b.timestamp-a.timestamp||(a.id<b.id?-1:1));
       if(items.length>limit+1)items.pop();
      }
      const hasMore=items.length>limit;if(hasMore)items.pop();
      const last=items.at(-1);
      return wrap({items:items.map(c=>({id:c.id,sessionId:c.sessionId,sequence:c.sequence,timestamp:c.timestamp,
       ...(!containsLikelySecret(c.name)&&c.name.length<=128?{name:c.name}:{})})),complete,
       ...(hasMore&&last?{next:{timestamp:last.timestamp,id:last.id}}:{})});
    }
    if(operation==='storage-audit'){
      keys(args,[]);await this.checkStore(isCancelled);
      return wrap(await auditContentStorage(this.config.directory,isCancelled));
    }
    if(operation==='storage'||operation==='diagnostics'){
      keys(args,[]);await this.checkStore(isCancelled);
      const storage=await measureWorkspaceStorage(this.config.directory,isCancelled);
      if(operation==='storage')return wrap(storage);
      const page=await this.store.sessionsPage(1,undefined,isCancelled);
      return wrap({storage,sessionCatalogComplete:page.complete,hasRecordedSession:page.items.length>0,
       note:'Storage metadata inspection only. Recorder activity and process health are unconfirmed.'});
    }
    if(operation==='experiments'){
      keys(args,['limit']);const size=integer(args.limit,20,1,32);await this.checkStore(isCancelled);
      const page=await new ExperimentWorkspaceManager(this.config.directory).listExisting(isCancelled);
      let unavailable=page.unavailable;
      const items=page.items.flatMap(item=>{
        if(item.workspaceId!==this.config.workspaceId||containsLikelySecret(item.runId)){unavailable++;return [];}
        return [{id:item.id,runId:item.runId,phase:item.phase,fingerprint:item.fingerprint,createdAt:item.createdAt,status:item.status,
          ...(item.name&&!containsLikelySecret(item.name)?{name:item.name}:{})}];
      });
      return wrap({items:items.slice(0,size),unavailable,truncated:items.length>size});
    }
    if(operation==='investigations'){
      keys(args,['limit']);const size=integer(args.limit,20,1,32);await this.checkStore(isCancelled);
      const {reports,unavailable}=await new CausalResultStore(this.config.directory,this.config.workspaceId).list();
      if(isCancelled())throw new Error('Inspection cancelled');
      return wrap({items:reports.slice(0,size).map(report=>({
        id:report.id,sessionId:report.sessionId,fingerprint:report.fingerprint,createdAt:report.createdAt,
        passingRunId:report.passingRunId,failingRunId:report.failingRunId,status:report.result.status,
        cleanup:report.result.cleanup,reason:report.result.reason,selectedChangeCount:report.result.units.length,
        executions:report.result.observations.length,
      })),unavailable,truncated:reports.length>size});
    }
    if(operation==='memory'){
      keys(args,['limit','before','query','category']);const size=integer(args.limit,20,1,100);await this.checkStore(isCancelled);
      if(args.query!==undefined&&(typeof args.query!=='string'||args.query.length>256)||
       args.category!==undefined&&(typeof args.category!=='string'||!MEMORY_CATEGORIES.includes(args.category as MemoryCategory)))throw new Error('Invalid memory search');
      let before:{createdAt:number;id:string}|undefined;
      if(args.before!==undefined){
        const cursor=object(args.before);keys(cursor,['createdAt','id']);
        if(typeof cursor.id!=='string'||!(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(cursor.id))||cursor.createdAt===undefined)throw new Error('Invalid memory cursor');
        before={createdAt:integer(cursor.createdAt,0,0,Number.MAX_SAFE_INTEGER),id:cursor.id};
      }
      const listed=await new DevelopmentMemoryStore(this.config.directory,this.config.workspaceId).list();
      const visibleNotes:typeof listed.notes=[];let unavailable=listed.unavailable;
      const eventSessions=new Set(listed.notes.flatMap(note=>note.evidence.kind==='event'?[note.evidence.sessionId]:[]));
      const invalidSessions=new Set<string>();
      for(const sessionId of eventSessions)try{
       await regularFile(path.join(this.config.directory,'events-'+sessionId+'.jsonl'),32*1024*1024);
      }catch{invalidSessions.add(sessionId);}
      const permitted=await visibleMemoryEventKeys(this.store,listed.notes.map(note=>note.evidence)
       .filter(e=>e.kind!=='event'||!invalidSessions.has(e.sessionId)),this.config.patterns,this.config.rootPrefixes,isCancelled);
      let runs:Awaited<ReturnType<VerificationStore['runs']>>|undefined;
      const resolveTask=createMemoryTaskResolver(this.store,true);
      const resolveActivity=createMemoryActivityResolver(this.store,true);
      const resolveCausal=createMemoryCausalResolver(this.store,this.config.patterns,this.config.rootPrefixes,true);
      const resolve=async(e:MemoryEvidence):Promise<boolean>=>{
        if(e.kind==='task')return resolveTask(e);
        if(e.kind==='terminal'||e.kind==='debug')return resolveActivity(e);
        if(e.kind==='causal')return resolveCausal(e);
        if(e.kind==='verification'){
          const dir=path.join(this.config.directory,'verification');
          try{const info=await fs.lstat(dir);if(!info.isDirectory()||info.isSymbolicLink())return false;}
          catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return false;throw error;}
          await regularFile(path.join(dir,'verification-v1.jsonl'),16*1024*1024);
          runs??=await new VerificationStore(dir,this.config.workspaceId).runs();
          return runs.some(run=>run.runId===e.runId&&run.workspaceId===this.config.workspaceId);
        }
        return permitted.has(memoryEventKey(e));
      };
      for(const note of listed.notes){
        if(isCancelled())throw new Error('Inspection cancelled');
        try{if(await resolve(note.evidence))visibleNotes.push(note);else unavailable++;}
        catch{unavailable++;}
      }
      const remaining=searchMemoryNotes(visibleNotes,args.query as string|undefined,args.category as MemoryCategory|undefined)
       .filter(note=>!before||note.createdAt<before.createdAt||note.createdAt===before.createdAt&&note.id>before.id);
      const page=remaining.slice(0,size),items=page;
      const last=page.at(-1);
      return wrap({items,unavailable,...(remaining.length>size&&last?{next:{createdAt:last.createdAt,id:last.id}}:{})});
    }
    if(operation==='preview'){
      keys(args,['sessionId','sequence','path']);
      const [version]=await this.readSelectedVersions([args],isCancelled);
      return wrap({sessionId:version!.sessionId,sequence:version!.sequence,path:version!.path,contentHash:version!.contentHash,byteLength:Buffer.byteLength(version!.text,'utf8')});
    }
    if(operation==='historical-content'){
      keys(args,['sessionId','sequence','path']);
      const [version]=await this.readSelectedVersions([args],isCancelled,64*1024);
      return wrap(version);
    }
    if(operation==='recovery-preview'){
      keys(args,['sessionId','path','currentSequence','targetSequence']);
      const sessionId=session(args.sessionId),currentSequence=integer(args.currentSequence,-1,0,Number.MAX_SAFE_INTEGER-1),
        targetSequence=integer(args.targetSequence,-1,0,Number.MAX_SAFE_INTEGER-1);
      if(currentSequence<0||targetSequence<0||targetSequence>=currentSequence||typeof args.path!=='string'||args.path.length>4096)
        throw new Error('Invalid recovery preview selection');
      const file=args.path;
      // Both reads replay policy-aware provenance and verify the stored content.
      const [current,target]=await this.readSelectedVersions([
        {sessionId,sequence:currentSequence,path:file},{sessionId,sequence:targetSequence,path:file},
      ],isCancelled);
      const counts=await this.recoveryPlanner.summarize(current!.text,target!.text,isCancelled);
      return wrap({sessionId,path:file,currentSequence,targetSequence,status:counts.hunkCount?'changes':'unchanged',
        current:{contentHash:current!.contentHash,byteLength:Buffer.byteLength(current!.text,'utf8')},
        target:{contentHash:target!.contentHash,byteLength:Buffer.byteLength(target!.text,'utf8')},...counts});
    }
    throw new Error('Unknown inspection operation');
  }
}
