import * as path from 'path';
import { createHistoricalPathVisibility } from './historicalPathAccess';
import { compareHistoricalSymbols, SymbolHistoryEvidence, SYMBOL_HISTORY_BYTE_LIMIT, SYMBOL_HISTORY_CHANGE_LIMIT, SYMBOL_HISTORY_DURATION_MS, SYMBOL_HISTORY_EVENT_LIMIT } from './historicalSymbolHistory';
import { HistoryStore } from './store';
import { TemporalDeclarationKind, TemporalSymbolSearchCancelledError } from './temporalSymbolParser';

export const CROSS_FILE_MAX_PATHS=12;
export const CROSS_FILE_MAX_SEQUENCE_DISTANCE=100;
export const CROSS_FILE_MAX_GROUPS=100;

export interface CrossFileCandidateOptions {
  fromSequence:number;
  throughSequence:number;
  excludePatterns?:string[];
  multiRootPrefixes?:string[];
  isCancelled?:()=>boolean;
}

export interface CrossFileDeclarationEvidence extends SymbolHistoryEvidence {
  name:string;
  kind:TemporalDeclarationKind;
  changeSequence:number;
  parserVersion:string;
}

export interface CrossFileDeclarationCandidate {
  status:'unique-within-scope'|'ambiguous'|'incomplete';
  relationship:'move'|'rename-and-move'|'mixed';
  removed:CrossFileDeclarationEvidence[];
  added:CrossFileDeclarationEvidence[];
}

export interface CrossFileCandidateResult {
  coverage:'complete'|'partial';
  limits:string[];
  candidates:CrossFileDeclarationCandidate[];
}

interface Group { removed:CrossFileDeclarationEvidence[]; added:CrossFileDeclarationEvidence[]; }
const extensions=new Set(['.ts','.tsx','.js','.jsx']);

/** Compare explicitly selected file lineages. Matches are syntax candidates only. */
export async function findCrossFileDeclarationCandidates(store:HistoryStore,sessionId:string,paths:string[],
  options:CrossFileCandidateOptions):Promise<CrossFileCandidateResult>{
  const {fromSequence,throughSequence}=options;
  if(!/^[\w-]{1,128}$/.test(sessionId)||!Number.isSafeInteger(fromSequence)||fromSequence<1||
    !Number.isSafeInteger(throughSequence)||throughSequence<fromSequence||throughSequence>=Number.MAX_SAFE_INTEGER||
    throughSequence-fromSequence>=SYMBOL_HISTORY_EVENT_LIMIT||!Array.isArray(paths)||paths.length<2||
    paths.length>CROSS_FILE_MAX_PATHS||new Set(paths).size!==paths.length)throw new Error('Invalid cross-file comparison scope');
  const prefixes=options.multiRootPrefixes??[];
  if(prefixes.some(prefix=>typeof prefix!=='string'||!/^[a-f0-9]{12}$/i.test(prefix)))throw new Error('Invalid workspace root prefix');
  const visible=createHistoricalPathVisibility(options.excludePatterns??[],prefixes.map(prefix=>prefix.toLowerCase()));
  if(paths.some(file=>typeof file!=='string'||file.length>4096||!visible(file)||!extensions.has(path.posix.extname(file).toLowerCase())))
    throw new Error('Cross-file paths must be visible TypeScript or JavaScript files');

  const check=()=>{if(options.isCancelled?.())throw new TemporalSymbolSearchCancelledError();};
  const deadline=Date.now()+SYMBOL_HISTORY_DURATION_MS,limits=new Set<string>(),groups=new Map<string,Group>();
  let bytesRemaining=SYMBOL_HISTORY_BYTE_LIMIT,changesRemaining=SYMBOL_HISTORY_CHANGE_LIMIT;
  for(const file of paths){
    check();
    const timeRemaining=deadline-Date.now();
    if(timeRemaining<=0){limits.add('command-time');break;}
    if(bytesRemaining<=0){limits.add('total-bytes');break;}
    if(changesRemaining<=0){limits.add('changes');break;}
    const history=await compareHistoricalSymbols(store,sessionId,file,{
      throughSequence,excludePatterns:options.excludePatterns,multiRootPrefixes:prefixes,
      maxTotalBytes:bytesRemaining,maxChanges:changesRemaining,maxDurationMs:Math.min(timeRemaining,SYMBOL_HISTORY_DURATION_MS),
      includeNameIndependentFingerprint:true,isCancelled:options.isCancelled,
    });
    check();bytesRemaining-=history.bytesRead;changesRemaining-=history.changes.length;
    for(const reason of history.limits)limits.add(reason);
    if(history.parserVersion==='multiple parsers'){limits.add('mixed-parsers');continue;}
    for(const change of history.changes){
      // A file rename moves its entire lineage. It cannot establish a declaration removal or addition.
      if(change.sequence<fromSequence||change.container.length||change.change==='modified'||change.eventKind==='rename')continue;
      const evidence=change.change==='removed'?change.before:change.after;
      if(!evidence||evidence.path!==file||!evidence.nameIndependentFingerprint||!history.parserVersion)continue;
      const root=prefixes.length?file.slice(0,file.indexOf('/')).toLowerCase():'';
      const key=JSON.stringify([root,path.posix.extname(file).toLowerCase(),history.parserVersion,change.kind,evidence.nameIndependentFingerprint]);
      let group=groups.get(key);if(!group){group={removed:[],added:[]};groups.set(key,group);}
      const item:CrossFileDeclarationEvidence={...evidence,name:change.name,kind:change.kind,changeSequence:change.sequence,parserVersion:history.parserVersion};
      group[change.change].push(item);
    }
  }
  const candidates:CrossFileDeclarationCandidate[]=[];
  for(const group of groups.values()){
    check();
    const compatible=(a:CrossFileDeclarationEvidence,b:CrossFileDeclarationEvidence)=>a.path!==b.path&&
      Math.abs(a.changeSequence-b.changeSequence)<=CROSS_FILE_MAX_SEQUENCE_DISTANCE;
    const removed=group.removed.filter(a=>group.added.some(b=>compatible(a,b)));
    const added=group.added.filter(b=>removed.some(a=>compatible(a,b)));
    if(!removed.length||!added.length)continue;
    if(candidates.length>=CROSS_FILE_MAX_GROUPS){limits.add('candidate-groups');break;}
    let move=false,rename=false;
    for(const a of removed)for(const b of added)if(compatible(a,b)){
      if(a.name===b.name)move=true;else rename=true;
    }
    candidates.push({status:removed.length!==1||added.length!==1?'ambiguous':limits.size?'incomplete':'unique-within-scope',
      relationship:move&&rename?'mixed':move?'move':'rename-and-move',removed,added});
  }
  // A truncated search cannot establish uniqueness, even for an otherwise single pair.
  if(limits.size)for(const candidate of candidates)if(candidate.status==='unique-within-scope')candidate.status='incomplete';
  candidates.sort((a,b)=>Math.max(...b.added.map(e=>e.changeSequence),...b.removed.map(e=>e.changeSequence))-
    Math.max(...a.added.map(e=>e.changeSequence),...a.removed.map(e=>e.changeSequence))||
    a.removed[0]!.path.localeCompare(b.removed[0]!.path));
  return {coverage:limits.size?'partial':'complete',limits:[...limits].sort(),candidates};
}
