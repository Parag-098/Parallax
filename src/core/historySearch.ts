import { isExcluded } from './excludes';
import { Checkpoint, EventKind, HistoryEvent, Session } from './model';
import { HistoryStore } from './store';
import { createHash } from 'crypto';
import type { HistoryCatalogCursor } from './store';
import { createHistoricalPathVisibility } from './historicalPathAccess';

export const DEFAULT_HISTORY_SEARCH_SEQUENCE_LIMIT = 25_000;
export const DEFAULT_HISTORY_SEARCH_RESULT_LIMIT = 5_000;
export const HISTORY_SEARCH_DISPLAY_PAGE_SIZE = 200;
const DEFAULT_BATCH_SIZE = 512;
const SEARCHABLE_KINDS = new Set<EventKind>([
 'create','modify','delete','rename','save','checkpoint','session-start','session-end',
 'workspace-baseline','git-commit','git-checkout','git-head','snapshot',
]);
const SEARCH_FIELDS = new Set(['path','kind','type','session','checkpoint','after','before']);

export interface HistorySearchClause {
 field:'text'|'path'|'kind'|'session'|'checkpoint'|'after'|'before';
 value:string;
 timestamp?:number;
}
export interface HistorySearchQuery { clauses:HistorySearchClause[]; }
export interface HistorySearchResult {
 type:'event'|'checkpoint'|'session';
 sessionId:string;
 sequence:number;
 timestamp:number;
 title:string;
 detail:string;
}
export interface HistorySearchOptions {
 excludePatterns?:string[];
 multiRootPrefixes?:string[];
 maxSequenceSlots?:number;
 maxResults?:number;
 batchSize?:number;
 isCancelled?:()=>boolean;
 onProgress?:(progress:HistorySearchProgress)=>void;
}
export interface HistorySearchProgress { scannedEvents:number; scannedSequenceSlots:number; }
export interface HistorySearchPage {
 results:HistorySearchResult[];
 scannedEvents:number;
 scannedSequenceSlots:number;
 truncated:boolean;
 catalogIncomplete:boolean;
}
export interface HistorySearchResultSlice { results:HistorySearchResult[]; nextOffset?:number; }

export function pageHistorySearchResults(results:HistorySearchResult[],offset=0):HistorySearchResultSlice{
 const start=Number.isSafeInteger(offset)?Math.max(0,Math.min(results.length,offset)):0,end=Math.min(results.length,start+HISTORY_SEARCH_DISPLAY_PAGE_SIZE);
 return{results:results.slice(start,end),nextOffset:end<results.length?end:undefined};
}

export class HistorySearchCancelledError extends Error {
 constructor(){super('History search was cancelled');this.name='HistorySearchCancelledError';}
}

function tokenize(input:string):string[]{
 if(input.length>2048)throw new Error('Search query must be 2,048 characters or fewer');
 const tokens:string[]=[];let token='',quoted=false;
 for(let index=0;index<input.length;index++){
  const character=input[index]!;
  if(quoted&&character==='\\'&&index+1<input.length&&(input[index+1]==='"'||input[index+1]==='\\')){token+=input[++index]!;continue;}
  if(character==='"'){quoted=!quoted;continue;}
  if(!quoted&&/\s/.test(character)){if(token){tokens.push(token);token='';}continue;}
  token+=character;
 }
 if(quoted)throw new Error('Close the quoted search value with a double quote');
 if(token)tokens.push(token);
 if(tokens.length>32)throw new Error('Search query supports at most 32 terms');
 return tokens;
}

function parseDate(value:string,field:'after'|'before'):number{
 let timestamp:number;
 if(/^\d{4}-\d{2}-\d{2}$/.test(value)){
  timestamp=Date.parse(`${value}T00:00:00.000Z`);
  if(!Number.isFinite(timestamp)||new Date(timestamp).toISOString().slice(0,10)!==value)throw new Error(`Invalid ISO date for ${field}: ${value}`);
  if(field==='before')timestamp+=86_400_000-1;
 }else{
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value))throw new Error(`${field} must be an ISO date or timestamp`);
  const date=value.slice(0,10),day=Date.parse(`${date}T00:00:00.000Z`);if(!Number.isFinite(day)||new Date(day).toISOString().slice(0,10)!==date)throw new Error(`Invalid ISO timestamp for ${field}: ${value}`);
  timestamp=Date.parse(value);
  if(!Number.isFinite(timestamp))throw new Error(`Invalid ISO timestamp for ${field}: ${value}`);
 }
 return timestamp;
}

export function parseHistorySearchQuery(input:string):HistorySearchQuery{
 const clauses:HistorySearchClause[]=[];
 for(const token of tokenize(input)){
  const colon=token.indexOf(':');
  if(colon<0){if(token.length>256)throw new Error('Each search term must be 256 characters or fewer');clauses.push({field:'text',value:token.toLowerCase()});continue;}
  const rawField=token.slice(0,colon).toLowerCase(),value=token.slice(colon+1);
  if(!SEARCH_FIELDS.has(rawField))throw new Error(`Unknown search filter "${rawField}"`);
  if(!value.trim())throw new Error(`Enter a value after ${rawField}:`);
  if(value.length>256)throw new Error('Each search term must be 256 characters or fewer');
  const field=rawField==='type'?'kind':rawField as HistorySearchClause['field'];
  if(field==='kind'&&!SEARCHABLE_KINDS.has(value as EventKind))throw new Error(`Unknown event type "${value}"`);
  if(field==='after'||field==='before')clauses.push({field,value,timestamp:parseDate(value,field)});
  else clauses.push({field,value:value.toLowerCase()});
 }
 if(!clauses.length)throw new Error('Enter a search term or filter');
 const after=clauses.filter(clause=>clause.field==='after').map(clause=>clause.timestamp!),before=clauses.filter(clause=>clause.field==='before').map(clause=>clause.timestamp!);
 if(after.length&&before.length&&Math.max(...after)>Math.min(...before))throw new Error('The after date must not be later than the before date');
 return{clauses};
}

function contains(haystack:string|undefined,needle:string):boolean{return typeof haystack==='string'&&haystack.toLowerCase().includes(needle);}
function clip(value:string,limit=300):string{return value.length<=limit?value:`${value.slice(0,limit-1)}…`;}
function validSession(value:Session,workspaceId:string):boolean{return !!value&&typeof value.id==='string'&&/^[\w-]+$/.test(value.id)&&value.workspaceId===workspaceId&&Number.isFinite(new Date(value.startedAt).getTime())&&value.startedAt>=0&&(value.endedAt===undefined||Number.isFinite(new Date(value.endedAt).getTime()));}
function validCheckpoint(value:Checkpoint,workspaceId:string,sessions:Map<string,Session>):boolean{return !!value&&typeof value.id==='string'&&typeof value.name==='string'&&typeof value.sessionId==='string'&&sessions.has(value.sessionId)&&value.workspaceId===workspaceId&&Number.isSafeInteger(value.sequence)&&value.sequence>=0&&Number.isFinite(value.timestamp)&&value.timestamp>=0;}
function eventPaths(event:HistoryEvent,patterns:string[]):string[]{const paths=[event.path,event.oldPath].filter((value):value is string=>!!value);return paths.some(value=>isExcluded(value,patterns))?[]:paths;}
function matchesEvent(event:HistoryEvent,session:Session,paths:string[],clauses:HistorySearchClause[]):boolean{
 return clauses.every(clause=>{
  if(clause.field==='text')return [event.kind,event.name,event.sessionId,session.workspaceId,new Date(session.startedAt).toISOString(),...paths].some(value=>contains(value,clause.value));
  if(clause.field==='path')return paths.some(value=>contains(value,clause.value));
  if(clause.field==='kind')return event.kind===clause.value;
  if(clause.field==='session')return contains(event.sessionId,clause.value);
  if(clause.field==='checkpoint')return false;
  if(clause.field==='after')return event.timestamp>=clause.timestamp!;
  return event.timestamp<=clause.timestamp!;
 });
}
function matchesCheckpoint(checkpoint:Checkpoint,session:Session,clauses:HistorySearchClause[]):boolean{
 return clauses.every(clause=>{
  if(clause.field==='text')return contains(checkpoint.name,clause.value)||contains(checkpoint.sessionId,clause.value)||contains(session.workspaceId,clause.value);
  if(clause.field==='path')return false;
  if(clause.field==='kind')return clause.value==='checkpoint';
  if(clause.field==='session')return contains(checkpoint.sessionId,clause.value);
  if(clause.field==='checkpoint')return contains(checkpoint.name,clause.value);
  if(clause.field==='after')return checkpoint.timestamp>=clause.timestamp!;
  return checkpoint.timestamp<=clause.timestamp!;
 });
}
function matchesSession(session:Session,clauses:HistorySearchClause[]):boolean{
 return clauses.every(clause=>{
  if(clause.field==='text')return contains(session.id,clause.value)||contains(session.workspaceId,clause.value)||contains(new Date(session.startedAt).toISOString(),clause.value)||(session.endedAt!==undefined&&contains(new Date(session.endedAt).toISOString(),clause.value));
  if(clause.field==='session')return contains(session.id,clause.value);
  if(clause.field==='after')return session.startedAt>=clause.timestamp!;
  if(clause.field==='before')return session.startedAt<=clause.timestamp!;
  return false;
 });
}
function compareString(left:string,right:string):number{return left<right?-1:left>right?1:0;}
function compareResults(left:HistorySearchResult,right:HistorySearchResult):number{return right.timestamp-left.timestamp||compareString(left.sessionId,right.sessionId)||right.sequence-left.sequence||compareString(left.type,right.type)||compareString(left.title,right.title);}
class BoundedResults {
 private readonly heap:HistorySearchResult[]=[];
 total=0;
 constructor(private readonly limit:number){}
 add(result:HistorySearchResult):void{
  this.total++;
  if(this.heap.length<this.limit){this.heap.push(result);this.bubbleWorstUp(this.heap.length-1);return;}
  if(compareResults(result,this.heap[0]!)<0){this.heap[0]=result;this.bubbleWorstDown(0);}
 }
 sorted():HistorySearchResult[]{return this.heap.sort(compareResults);}
 private bubbleWorstUp(index:number):void{while(index>0){const parent=(index-1)>>1;if(compareResults(this.heap[index]!,this.heap[parent]!)<=0)break;[this.heap[index],this.heap[parent]]=[this.heap[parent]!,this.heap[index]!];index=parent;}}
 private bubbleWorstDown(index:number):void{for(;;){const left=index*2+1,right=left+1;let worst=index;if(left<this.heap.length&&compareResults(this.heap[left]!,this.heap[worst]!)>0)worst=left;if(right<this.heap.length&&compareResults(this.heap[right]!,this.heap[worst]!)>0)worst=right;if(worst===index)return;[this.heap[index],this.heap[worst]]=[this.heap[worst]!,this.heap[index]!];index=worst;}}
}
function boundedOption(value:number|undefined,fallback:number,min:number,max:number):number{return value===undefined?fallback:Number.isSafeInteger(value)?Math.max(min,Math.min(max,value)):fallback;}
function throwIfCancelled(options:HistorySearchOptions):void{if(options.isCancelled?.())throw new HistorySearchCancelledError();}

/** Searches only bounded event metadata and the already-persisted session/checkpoint catalogs. */
export async function searchHistory(store:HistoryStore,input:string,options:HistorySearchOptions={}):Promise<HistorySearchPage>{
 const query=parseHistorySearchQuery(input),patterns=(options.excludePatterns??[]).filter(value=>typeof value==='string'&&value.length<=4096).slice(0,256),limit=boundedOption(options.maxSequenceSlots,DEFAULT_HISTORY_SEARCH_SEQUENCE_LIMIT,1,250_000),resultLimit=boundedOption(options.maxResults,DEFAULT_HISTORY_SEARCH_RESULT_LIMIT,1,DEFAULT_HISTORY_SEARCH_RESULT_LIMIT),batchSize=boundedOption(options.batchSize,DEFAULT_BATCH_SIZE,1,1000);
 throwIfCancelled(options);const sessionCatalog=await store.sessionCatalogWindow(5000,options.isCancelled);throwIfCancelled(options);const sessionRows=sessionCatalog.items.filter(value=>validSession(value,store.workspaceId)).sort((a,b)=>b.startedAt-a.startedAt||compareString(a.id,b.id)),sessions=new Map(sessionRows.map(value=>[value.id,value]));
 const mayMatchCheckpoints=query.clauses.every(clause=>clause.field!=='path'&&(clause.field!=='kind'||clause.value==='checkpoint'));
 throwIfCancelled(options);const checkpointCatalog=mayMatchCheckpoints?await store.checkpointCatalogWindow(5000,options.isCancelled):{items:[],complete:true,hasMore:false};throwIfCancelled(options);const checkpoints=checkpointCatalog.items.filter(value=>validCheckpoint(value,store.workspaceId,sessions));
 const catalogIncomplete=!sessionCatalog.complete||sessionCatalog.hasMore||!checkpointCatalog.complete||checkpointCatalog.hasMore,scopedSessions=query.clauses.some(clause=>clause.field==='checkpoint')?[]:sessionRows.filter(value=>matchesSessionForScope(value,query.clauses)),results=new BoundedResults(resultLimit),bounds=new Map<string,{first:number;last:number}|undefined>();let scannedEvents=0,scannedSequenceSlots=0,truncated=catalogIncomplete;
 const progress=():void=>options.onProgress?.({scannedEvents,scannedSequenceSlots});
 const considerEvent=(event:HistoryEvent,session:Session):void=>{scannedEvents++;const paths=eventPaths(event,patterns);if(event.workspaceId!==store.workspaceId||paths.length===0&&!!(event.path||event.oldPath)||!matchesEvent(event,session,paths,query.clauses))return;const visible=paths[0];results.add({type:'event',sessionId:event.sessionId,sequence:event.sequence,timestamp:event.timestamp,title:clip(`${event.kind}${visible?` · ${visible}`:''}`),detail:clip(visible&&paths.length>1?`Also observed at ${paths[1]}`:event.name??event.id)});};
 const readBounds=async(id:string):Promise<{first:number;last:number}|undefined>=>{
  if(bounds.has(id))return bounds.get(id);
  throwIfCancelled(options);const first=await store.firstEvent(id);throwIfCancelled(options);
  const last=first?(await store.eventPage(id,Number.MAX_SAFE_INTEGER,1))[0]:undefined;throwIfCancelled(options);
  const value=first&&last?{first:Math.min(first.sequence,last.sequence),last:last.sequence}:undefined;
  bounds.set(id,value);return value;
 };
 for(let sessionIndex=0;sessionIndex<scopedSessions.length;sessionIndex++){const session=scopedSessions[sessionIndex]!;if(scannedSequenceSlots>=limit){truncated=true;break;}const boundsForSession=await readBounds(session.id);if(!boundsForSession)continue;const firstSequence=boundsForSession.first,lastSequence=boundsForSession.last,available=lastSequence-firstSequence+1,allocation=Math.min(limit-scannedSequenceSlots,available);if(allocation<=0){truncated=true;break;}const startSequence=Math.max(firstSequence,lastSequence-allocation+1);let cursor=startSequence===0?0:startSequence-1,remaining=allocation;if(startSequence>firstSequence)truncated=true;
  if(startSequence===0){throwIfCancelled(options);const zero=(await store.eventPage(session.id,1,1))[0];throwIfCancelled(options);if(zero?.sequence===0)considerEvent(zero,session);scannedSequenceSlots++;remaining--;progress();}
  while(cursor<lastSequence&&remaining>0){throwIfCancelled(options);const width=Math.min(batchSize,remaining),through=Math.min(lastSequence,cursor+width),events=await store.eventsBetween(session.id,cursor,through,width);throwIfCancelled(options);for(const event of events)considerEvent(event,session);const consumed=through-cursor;cursor=through;remaining-=consumed;scannedSequenceSlots+=consumed;progress();}
  if(cursor<lastSequence)truncated=true;
  if(scannedSequenceSlots>=limit){if(sessionIndex+1<scopedSessions.length)truncated=true;break;}
 }
 throwIfCancelled(options);for(let index=0;index<checkpoints.length;index++){if(index%128===0)throwIfCancelled(options);const checkpoint=checkpoints[index]!,session=sessions.get(checkpoint.sessionId)!;if(matchesCheckpoint(checkpoint,session,query.clauses))results.add({type:'checkpoint',sessionId:checkpoint.sessionId,sequence:checkpoint.sequence,timestamp:checkpoint.timestamp,title:clip(checkpoint.name),detail:`Checkpoint · ${session.id.slice(0,8)}`});}
 for(let index=0;index<sessionRows.length;index++){if(index%128===0)throwIfCancelled(options);const session=sessionRows[index]!;if(!matchesSession(session,query.clauses))continue;const last=(await readBounds(session.id))?.last??0;results.add({type:'session',sessionId:session.id,sequence:last,timestamp:session.startedAt,title:`Session · ${new Date(session.startedAt).toLocaleString()}`,detail:clip(session.id)});}
 if(results.total>resultLimit)truncated=true;
 return{results:results.sorted(),scannedEvents,scannedSequenceSlots,truncated,catalogIncomplete};
}

function matchesSessionForScope(session:Session,clauses:HistorySearchClause[]):boolean{return clauses.every(clause=>clause.field!=='session'||contains(session.id,clause.value));}

/** Host-only continuation. It contains no serializable history or query data. */
export interface HistorySearchCursor { readonly kind:'history-search-cursor'; }
export interface ResumableHistoryPage {
 results:HistorySearchResult[]; nextCursor?:HistorySearchCursor; incomplete:boolean; scannedSequenceSlots:number;
}
interface ResumableHistoryState {
 store:HistoryStore; fingerprint:string; phase:'sessions'|'checkpoints';
 sessionCursor?:HistoryCatalogCursor; checkpointCursor?:HistoryCatalogCursor;
 sessionQueue:Session[]; checkpointQueue:Checkpoint[];
 sessionsDone:boolean; checkpointsDone:boolean; incomplete:boolean;
 active?:{session:Session; first:number; next:number};
}
const historyCursors=new WeakMap<HistorySearchCursor,ResumableHistoryState>();
function issuedCursor(state:ResumableHistoryState):HistorySearchCursor{
 const cursor=Object.freeze({kind:'history-search-cursor' as const});historyCursors.set(cursor,state);return cursor;
}
function cursorAdvances(previous:HistoryCatalogCursor|undefined,next:HistoryCatalogCursor|undefined):boolean{
 return !!next&&Number.isFinite(next.timestamp)&&next.timestamp>=0&&/^[-\w]{1,128}$/.test(next.id)&&
  (!previous||next.timestamp<previous.timestamp||next.timestamp===previous.timestamp&&next.id>previous.id);
}

/** Traverse authoritative catalogs and event positions in bounded, resumable slices.
 * Results are ordered within each slice. Catalog and event changes can make coverage
 * incomplete; the cursor never escapes the extension host or persists to disk.
 */
export async function searchHistoryPage(store:HistoryStore,input:string,options:HistorySearchOptions={},
 cursor?:HistorySearchCursor):Promise<ResumableHistoryPage>{
 const query=parseHistorySearchQuery(input),patterns=(options.excludePatterns??[]).filter(value=>typeof value==='string'&&value.length<=4096).slice(0,256);
 const prefixes=options.multiRootPrefixes??[],visible=createHistoricalPathVisibility(patterns,prefixes);
 const fingerprint=createHash('sha256').update(JSON.stringify([input,patterns,prefixes])).digest('hex');
 const prior=cursor?historyCursors.get(cursor):undefined;
 if(cursor&&(!prior||prior.store!==store||prior.fingerprint!==fingerprint))throw new Error('History search continuation is no longer valid');
 const state:ResumableHistoryState=prior?{...prior,sessionQueue:[...prior.sessionQueue],checkpointQueue:[...prior.checkpointQueue],
  active:prior.active?{...prior.active}:undefined}:{store,fingerprint,phase:'sessions',sessionQueue:[],checkpointQueue:[],
   sessionsDone:query.clauses.some(c=>c.field==='checkpoint'),checkpointsDone:!query.clauses.every(c=>c.field!=='path'&&(c.field!=='kind'||c.value==='checkpoint')),incomplete:false};
 const slots=boundedOption(options.maxSequenceSlots,DEFAULT_HISTORY_SEARCH_SEQUENCE_LIMIT,1,DEFAULT_HISTORY_SEARCH_SEQUENCE_LIMIT);
 const limit=boundedOption(options.maxResults,HISTORY_SEARCH_DISPLAY_PAGE_SIZE,1,HISTORY_SEARCH_DISPLAY_PAGE_SIZE);
 const batch=boundedOption(options.batchSize,DEFAULT_BATCH_SIZE,1,1000);
 const results:HistorySearchResult[]=[];let scannedSequenceSlots=0,scannedEvents=0,catalogRows=0;
 const add=(r:HistorySearchResult)=>results.push(r);
 const consider=(event:HistoryEvent,session:Session)=>{
  if(event.workspaceId!==store.workspaceId||event.sessionId!==session.id){state.incomplete=true;return;}
  scannedEvents++;const raw=[event.path,event.oldPath].filter((value):value is string=>!!value);
  const paths=raw.every(visible)?raw:[];
  if(paths.length===0&&!!(event.path||event.oldPath)||!matchesEvent(event,session,paths,query.clauses))return;
  const displayPath=paths[0];add({type:'event',sessionId:event.sessionId,sequence:event.sequence,timestamp:event.timestamp,
   title:clip(`${event.kind}${displayPath?` · ${displayPath}`:''}`),detail:clip(displayPath&&paths.length>1?`Also observed at ${paths[1]}`:event.name??event.id)});
 };
 while(results.length<limit&&scannedSequenceSlots<slots&&catalogRows<200){
  throwIfCancelled(options);
  if(state.phase==='sessions'){
   if(state.active){
    const active=state.active;
    if(active.next<active.first){state.active=undefined;continue;}
    const upper=active.next,lower=Math.max(active.first,upper-Math.min(batch,slots-scannedSequenceSlots)+1);
    const events=lower===0?await store.eventsBetween(active.session.id,0,upper,Math.max(1,upper)):
     await store.eventsBetween(active.session.id,lower-1,upper,upper-lower+1);
    throwIfCancelled(options);
    if(lower===0){const zero=(await store.eventPage(active.session.id,1,1))[0];throwIfCancelled(options);if(zero?.sequence===0)events.unshift(zero);}
    const bySequence=new Map(events.map(event=>[event.sequence,event]));
    while(active.next>=lower&&results.length<limit){
     const event=bySequence.get(active.next);if(event)consider(event,active.session);else state.incomplete=true;
     active.next--;scannedSequenceSlots++;
    }
    options.onProgress?.({scannedEvents,scannedSequenceSlots});continue;
   }
   if(!state.sessionQueue.length&&!state.sessionsDone){
    const page=await store.sessionsPage(100,state.sessionCursor,options.isCancelled);throwIfCancelled(options);
    state.incomplete||=!page.complete;
    if(page.hasMore&&!cursorAdvances(state.sessionCursor,page.nextCursor)){state.incomplete=true;state.sessionsDone=true;continue;}
    else{state.sessionCursor=page.nextCursor;state.sessionsDone=!page.hasMore;}
    state.sessionQueue.push(...page.items);if(!state.sessionQueue.length){if(!state.sessionsDone){state.incomplete=true;state.sessionsDone=true;}continue;}
   }
   const session=state.sessionQueue.shift();
   if(!session){state.phase='checkpoints';continue;}
   catalogRows++;
   if(!validSession(session,store.workspaceId)||!matchesSessionForScope(session,query.clauses))continue;
   const first=await store.firstEvent(session.id);throwIfCancelled(options);
   const last=first?(await store.eventPage(session.id,Number.MAX_SAFE_INTEGER,1))[0]:undefined;throwIfCancelled(options);
   if(first&&last&&first.sessionId===session.id&&last.sessionId===session.id&&first.workspaceId===store.workspaceId&&
    last.workspaceId===store.workspaceId&&first.sequence>=0&&last.sequence>=first.sequence){
    if(first.sequence>1)state.incomplete=true;
    state.active={session,first:first.sequence,next:last.sequence};
   }
   else if(first||last)state.incomplete=true;
   if(matchesSession(session,query.clauses))add({type:'session',sessionId:session.id,sequence:state.active?.next??0,
    timestamp:session.startedAt,title:`Session · ${new Date(session.startedAt).toLocaleString()}`,detail:clip(session.id)});
   continue;
  }
  if(!state.checkpointQueue.length&&!state.checkpointsDone){
   const page=await store.checkpointsPage(100,state.checkpointCursor,options.isCancelled);throwIfCancelled(options);
   state.incomplete||=!page.complete;
   if(page.hasMore&&!cursorAdvances(state.checkpointCursor,page.nextCursor)){state.incomplete=true;state.checkpointsDone=true;continue;}
   else{state.checkpointCursor=page.nextCursor;state.checkpointsDone=!page.hasMore;}
   state.checkpointQueue.push(...page.items);if(!state.checkpointQueue.length){if(!state.checkpointsDone){state.incomplete=true;state.checkpointsDone=true;}continue;}
  }
  const checkpoint=state.checkpointQueue.shift();
  if(!checkpoint)break;
  catalogRows++;const session=await store.getSession(checkpoint.sessionId);throwIfCancelled(options);
  if(!session||!validSession(session,store.workspaceId)||!validCheckpoint(checkpoint,store.workspaceId,new Map([[session.id,session]]))){state.incomplete=true;continue;}
  if(matchesCheckpoint(checkpoint,session,query.clauses))add({type:'checkpoint',sessionId:checkpoint.sessionId,sequence:checkpoint.sequence,
   timestamp:checkpoint.timestamp,title:clip(checkpoint.name),detail:`Checkpoint · ${session.id.slice(0,8)}`});
 }
 throwIfCancelled(options);
 if(state.active&&state.active.next<state.active.first)state.active=undefined;
 const more=!!state.active||state.phase==='sessions'&&(!state.sessionsDone||state.sessionQueue.length>0)||
  !state.checkpointsDone||state.checkpointQueue.length>0;
 return{results:results.sort(compareResults),scannedSequenceSlots,incomplete:state.incomplete,
  ...(more?{nextCursor:issuedCursor(state)}:{})};
}
