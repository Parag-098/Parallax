import * as path from 'path';
import { createHistoricalPathVisibility } from './historicalPathAccess';
import { HistoryEvent } from './model';
import { containsLikelySecret } from './secretDetection';
import { HistoryStore } from './store';
import { MAX_TEMPORAL_SYMBOL_FILE_BYTES, TemporalDeclaration, TemporalSymbolParser, TemporalSymbolSearchCancelledError } from './temporalSymbolParser';

export const SYMBOL_HISTORY_EVENT_LIMIT=2000;
export const SYMBOL_HISTORY_VERSION_LIMIT=200;
export const SYMBOL_HISTORY_BYTE_LIMIT=16*1024*1024;
export const SYMBOL_HISTORY_CHANGE_LIMIT=500;
export const SYMBOL_HISTORY_DURATION_MS=30_000;
type Limit='event-window'|'history-gap'|'origin-unavailable'|'excluded-origin'|'versions'|
  'file-bytes'|'total-bytes'|'unreadable-content'|'credential-like'|'syntax-diagnostics'|
  'parser-resource-limit'|'parser-failure'|'unsupported-syntax'|'unsupported-source'|'changes'|'command-time';
export interface SymbolHistoryEvidence {
  sessionId:string; eventId:string; sequence:number; path:string; contentHash:string; line:number; column:number;
  declarationFingerprint:string;
  nameIndependentFingerprint?:string;
}
export interface HistoricalSymbolChange {
  change:'added'|'modified'|'removed'; kind:TemporalDeclaration['kind']; name:string;
  changeDetail?:'signature'|'body'|'signature-and-body'|'structure'|'formatting-or-comments';
  container:string[]; occurrence:number; sequence:number; timestamp:number; eventKind:HistoryEvent['kind'];
  before?:SymbolHistoryEvidence; after?:SymbolHistoryEvidence;
}
export interface SymbolHistoryOptions {
  excludePatterns?:string[]; multiRootPrefixes?:string[]; throughSequence?:number;
  maxEvents?:number; maxVersions?:number; maxTotalBytes?:number; maxChanges?:number; maxDurationMs?:number;
  isCancelled?:()=>boolean;
  includeNameIndependentFingerprint?:boolean;
  includeStructure?:boolean;
}
export interface SymbolHistoryResult {
  changes:HistoricalSymbolChange[]; coverage:'complete'|'partial'; limits:Limit[];
  eventsScanned:number; versionsScanned:number; bytesRead:number; parserVersion?:string;
}
interface Version { event:HistoryEvent; path:string; hash?:string; }
interface ParsedVersion { version:Version; declarations:Map<string,TemporalDeclaration>; }
const extensions=new Set(['.ts','.tsx','.js','.jsx','.py']);
const hashPattern=/^[a-f0-9]{64}$/;
const identity=(d:TemporalDeclaration):string=>JSON.stringify([d.kind,d.container,d.name,d.occurrence]);
function limit(value:number|undefined,maximum:number):number{
  if(value===undefined)return maximum;
  if(!Number.isSafeInteger(value)||value<1||value>maximum)throw new Error('Invalid symbol history limit');
  return value;
}

/**
 * Compare exact declaration text in one recorded file lineage. A create starts
 * a new lineage. Renames are followed backwards only after checking visibility.
 * No content is read until the entire retained lineage has a visible origin.
 */
export async function compareHistoricalSymbols(store:HistoryStore,sessionId:string,historyPath:string,
  options:SymbolHistoryOptions={}):Promise<SymbolHistoryResult>{
  if(!/^[\w-]{1,128}$/.test(sessionId)||typeof historyPath!=='string'||historyPath.length>4096)
    throw new Error('Invalid symbol history target');
  const prefixes=options.multiRootPrefixes??[];
  if(prefixes.some(prefix=>typeof prefix!=='string'||!/^[a-f0-9]{12}$/i.test(prefix)))throw new Error('Invalid workspace root prefix');
  const visible=createHistoricalPathVisibility(options.excludePatterns??[],prefixes.map(prefix=>prefix.toLowerCase()));
  if(!visible(historyPath))throw new Error('Selected symbol history path is excluded or invalid');
  if(!extensions.has(path.posix.extname(historyPath).toLowerCase()))throw new Error('Symbol history supports TypeScript, JavaScript and Python files');
  if(options.throughSequence!==undefined&&(!Number.isSafeInteger(options.throughSequence)||options.throughSequence<1||
    options.throughSequence>=Number.MAX_SAFE_INTEGER))throw new Error('Invalid symbol history sequence');
  const maxEvents=limit(options.maxEvents,SYMBOL_HISTORY_EVENT_LIMIT),maxVersions=limit(options.maxVersions,SYMBOL_HISTORY_VERSION_LIMIT),
    maxBytes=limit(options.maxTotalBytes,SYMBOL_HISTORY_BYTE_LIMIT),maxChanges=limit(options.maxChanges,SYMBOL_HISTORY_CHANGE_LIMIT),
    duration=limit(options.maxDurationMs,SYMBOL_HISTORY_DURATION_MS),deadline=Date.now()+duration;
  const cancelled=()=>!!options.isCancelled?.();
  const check=()=>{if(cancelled())throw new TemporalSymbolSearchCancelledError();};
  const limits=new Set<Limit>(),result:SymbolHistoryResult={changes:[],coverage:'complete',limits:[],eventsScanned:0,versionsScanned:0,bytesRead:0};
  const finish=():SymbolHistoryResult=>{result.limits=[...limits];result.coverage=limits.size?'partial':'complete';return result;};
  const timedOut=()=>{if(Date.now()>=deadline){limits.add('command-time');return true;}return false;};
  check();
  if(!await store.getSession(sessionId))throw new Error('Selected symbol history session is unavailable');
  check();

  // Read a bounded suffix of metadata, checking strict continuity before use.
  const pages:HistoryEvent[][]=[];let before=options.throughSequence===undefined?Number.MAX_SAFE_INTEGER:options.throughSequence+1;
  let remaining=maxEvents;
  while(remaining>0){
    check();if(timedOut())return finish();
    const size=Math.min(1000,remaining),page=await store.eventPage(sessionId,before,size);
    check();
    if(!Array.isArray(page)||page.length>size)throw new Error('Invalid symbol history event page');
    if(!page.length)break;
    for(let i=0;i<page.length;i++){
      const e=page[i]!;
      if(e.workspaceId!==store.workspaceId||e.sessionId!==sessionId||!Number.isSafeInteger(e.sequence)||
        e.sequence<1||e.sequence>=before||i>0&&page[i-1]!.sequence>=e.sequence||
        typeof e.id!=='string'||!Number.isFinite(e.timestamp))throw new Error('Invalid symbol history event');
    }
    pages.push(page);remaining-=page.length;before=page[0]!.sequence;
    if(page.length<size||before===1)break;
  }
  const events=pages.reverse().flat();
  if(options.throughSequence!==undefined&&events.at(-1)?.sequence!==options.throughSequence)
    throw new Error('Selected symbol history sequence is unavailable');
  if(!events.length){limits.add('origin-unavailable');return finish();}
  for(let i=1;i<events.length;i++)if(events[i]!.sequence!==events[i-1]!.sequence+1){
    limits.add('history-gap');return finish();
  }
  result.eventsScanned=events.length;

  const reverse:Version[]=[];let tracked=historyPath,origin=false,created=false,versionCount=0;
  const add=(version:Version)=>{versionCount++;if(reverse.length<maxVersions)reverse.push(version);};
  for(let index=events.length-1;index>=0;index--){
    check();if(timedOut())return finish();
    const e=events[index]!;
    if(e.kind==='rename'){
      if(e.path===tracked){
        if(!e.oldPath||!visible(e.oldPath)){limits.add('excluded-origin');return finish();}
        tracked=e.oldPath;
      }else if(e.oldPath===tracked){
        if(!e.path||!visible(e.path)){limits.add('excluded-origin');return finish();}
        add({event:e,path:tracked});
      }
      continue;
    }
    if(e.path!==tracked)continue;
    if(e.kind==='delete'){add({event:e,path:tracked});continue;}
    if(e.kind!=='create'&&e.kind!=='modify'&&e.kind!=='save')continue;
    if(e.contentHash&&hashPattern.test(e.contentHash))add({event:e,path:tracked,hash:e.contentHash});
    else {limits.add('unreadable-content');add({event:e,path:tracked});}
    if(e.kind==='create'){origin=true;created=true;break;}
  }
  if(!origin&&events[0]!.sequence<=2&&events.some(e=>e.sequence===2&&e.kind==='workspace-baseline')){
    let baseline;
    for await(const candidate of store.snapshotCandidates(sessionId,2,8*1024*1024,2,5000)){
      if(candidate.sequence===2){baseline=candidate;break;}
    }
    check();
    const hash=baseline?.files[tracked];
    if(typeof hash==='string'&&hashPattern.test(hash)){
      const event=events.find(e=>e.sequence===2)!;
      add({event,path:tracked,hash});origin=true;
    }
  }
  if(!origin){
    if(!remaining)limits.add('event-window');
    limits.add('origin-unavailable');return finish();
  }
  if(versionCount>maxVersions)limits.add('versions');
  // All paths in this lineage were checked before opening any content blob.
  const versions=reverse.reverse(),parser=new TemporalSymbolParser();
  let previous:ParsedVersion|undefined,replacement=0;
  const emit=(change:HistoricalSymbolChange)=>{
    if(result.changes.length<maxChanges)result.changes.push(change);
    else{result.changes[replacement]=change;replacement=(replacement+1)%maxChanges;limits.add('changes');}
  };
  const evidence=(v:Version,d:TemporalDeclaration):SymbolHistoryEvidence=>({
    sessionId,eventId:v.event.id,sequence:v.event.sequence,path:v.path,contentHash:v.hash!,line:d.line,column:d.column,
    declarationFingerprint:d.fingerprint!,...(d.nameIndependentFingerprint?{nameIndependentFingerprint:d.nameIndependentFingerprint}:{}),
  });
  const compare=(next:ParsedVersion,prior:ParsedVersion)=>{
    const common=(d:TemporalDeclaration)=>({kind:d.kind,name:d.name,container:d.container,occurrence:d.occurrence,
      sequence:next.version.event.sequence,timestamp:next.version.event.timestamp,eventKind:next.version.event.kind});
    for(const [key,old] of prior.declarations){
      const current=next.declarations.get(key);
      if(!current)emit({...common(old),change:'removed',before:evidence(prior.version,old)});
      else if(old.fingerprint!==current.fingerprint){
        const a=old.structure,b=current.structure;
        let changeDetail:HistoricalSymbolChange['changeDetail'];
        if(a?.signature&&b?.signature){
          const signature=a.signature!==b.signature,body=a.body!==b.body;
          changeDetail=signature&&body?'signature-and-body':signature?'signature':body?'body':'formatting-or-comments';
        }else if(a?.whole&&b?.whole)changeDetail=a.whole===b.whole?'formatting-or-comments':'structure';
        emit({...common(current),change:'modified',...(changeDetail?{changeDetail}:{}),
          before:evidence(prior.version,old),after:evidence(next.version,current)});
      }
    }
    for(const [key,current] of next.declarations)if(!prior.declarations.has(key))
      emit({...common(current),change:'added',after:evidence(next.version,current)});
  };
  try{
    for(let index=0;index<versions.length;index++){
      check();if(timedOut())break;
      const version=versions[index]!;result.versionsScanned++;
      if(!version.hash){
        // A real deletion is a known empty state. Missing content is a gap.
        if(version.event.kind!=='delete'&&version.event.kind!=='rename'){previous=undefined;continue;}
        const empty:ParsedVersion={version,declarations:new Map()};
        if(previous){
          for(const old of previous.declarations.values())emit({change:'removed',kind:old.kind,name:old.name,
            container:old.container,occurrence:old.occurrence,sequence:version.event.sequence,
            timestamp:version.event.timestamp,eventKind:version.event.kind,before:evidence(previous.version,old)});
        }
        previous=empty;continue;
      }
      if(previous?.version.hash===version.hash)continue;
      const extension=path.posix.extname(version.path).toLowerCase();
      if(!extensions.has(extension)){limits.add('unsupported-source');previous=undefined;continue;}
      if(result.bytesRead>=maxBytes){limits.add('total-bytes');break;}
      let read:Awaited<ReturnType<HistoryStore['getContentBounded']>>|undefined;
      try{read=await store.getContentBounded(version.hash,Math.min(MAX_TEMPORAL_SYMBOL_FILE_BYTES,maxBytes-result.bytesRead));}
      catch{read=undefined;}
      check();if(timedOut())break;
      if(!read){limits.add('unreadable-content');previous=undefined;continue;}
      if('tooLarge'in read){limits.add(read.byteLength>MAX_TEMPORAL_SYMBOL_FILE_BYTES?'file-bytes':'total-bytes');previous=undefined;continue;}
      result.bytesRead+=read.byteLength;
      if(containsLikelySecret(read.text)){limits.add('credential-like');previous=undefined;continue;}
      let parsed;
      try{parsed=await parser.parse(read.text,extension,()=>cancelled()||Date.now()>=deadline,undefined,true,options.includeNameIndependentFingerprint===true,options.includeStructure===true);}
      catch(error){check();if(timedOut())break;throw error;}
      check();if(timedOut())break;
      if(parsed.status!=='ok'){
        if(parsed.status==='unsupported')limits.add(parsed.reason==='too-large'?'file-bytes':'unsupported-source');
        else if(parsed.reason==='syntax-diagnostics')limits.add('syntax-diagnostics');
        else if(['node-limit','declaration-limit','fingerprint-limit','timeout'].includes(parsed.reason))limits.add('parser-resource-limit');
        else limits.add('parser-failure');
        previous=undefined;continue;
      }
      result.parserVersion=result.parserVersion&&result.parserVersion!==parsed.parserVersion?'multiple parsers':parsed.parserVersion;
      if(parsed.unsupportedDeclarationCount)limits.add('unsupported-syntax');
      if(parsed.declarations.some(d=>!d.fingerprint)){limits.add('parser-failure');previous=undefined;continue;}
      const next:ParsedVersion={version,declarations:new Map(parsed.declarations.map(d=>[identity(d),d]))};
      if(previous)compare(next,previous);
      else if(index===0&&created&&versionCount<=maxVersions){
        compare(next,{version,declarations:new Map()});
      }
      previous=next;
    }
  }finally{await parser.dispose();}
  result.changes.sort((a,b)=>b.sequence-a.sequence||identity({...a,line:0,column:0}).localeCompare(identity({...b,line:0,column:0})));
  return finish();
}
