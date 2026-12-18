import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { diffLines } from 'diff';
import { UnifiedActivity } from './UnifiedActivity';
import { WorkspaceOverview } from './WorkspaceOverview';
import { WorkspaceTools } from './WorkspaceTools';
import type { RegressionInvestigation } from '../core/workflowViewTypes';

declare function acquireVsCodeApi(): { postMessage(message: unknown): void };
const vscode = acquireVsCodeApi();

type EventRow = {
 id: string; sequence: number; timestamp: number; kind: string; path?: string; oldPath?: string;
 name?: string; contentHash?: string; previousHash?: string; metadata?: Record<string, string>;
};
const TIMELINE_PAGE_SIZE = 200;
type TaskActivityOutcome = 'passed'|'failed'|'cancelled'|'unknown'|'incomplete';
type TaskActivityRow = {runId:string;sessionId:string;taskCategory:'npm'|'gulp'|'grunt'|'jake'|'typescript'|'shell'|'process'|'other';startedAt:number;endedAt?:number;durationMs?:number;outcome:TaskActivityOutcome;exitCode?:number};
type DiagnosticSeverity = 'error'|'warning'|'information'|'hint';
type DiagnosticCounts = Record<DiagnosticSeverity,number>;
type DiagnosticObservationRow = {observationId:string;sessionId:string;observedAt:number;sampledUris:number;diagnostics:DiagnosticCounts;truncated:boolean};
type AgentTurnState = 'open'|'stopped'|'interrupted'|'incomplete';
type AgentTurnRow = {startedAt:number;endedAt?:number;durationMs?:number;state:AgentTurnState};
type AgentBoundaryRow = {provider:'Claude Code'|'Copilot CLI'|'Cline'|'Cursor'|'Grok Build Terminal';kind:string;observedAt:number};
function agentBoundaryRows(value:unknown):AgentBoundaryRow[]{
 if(!Array.isArray(value))return [];
 return value.slice(0,100).filter((item):item is AgentBoundaryRow=>{
  if(!item||typeof item!=='object'||Array.isArray(item))return false;
  const r=item as Record<string,unknown>;
  return Object.keys(r).length===3&&['Claude Code','Copilot CLI','Cline','Cursor','Grok Build Terminal'].includes(String(r.provider))&&
   ['session-started','session-ended','task-started','task-resumed','task-cancelled','task-completed'].includes(String(r.kind))&&
   Number.isSafeInteger(r.observedAt)&&Number(r.observedAt)>=0&&Number(r.observedAt)<=8_640_000_000_000_000;
 });
}
type SessionRow = { id: string; startedAt: number; endedAt?: number };
type SessionCursor = {timestamp:number;id:string};
function sessionCursor(value:unknown):SessionCursor|undefined{
 if(!value||typeof value!=='object')return undefined;
 const item=value as Partial<SessionCursor>;
 return typeof item.timestamp==='number'&&Number.isFinite(item.timestamp)&&item.timestamp>=0&&item.timestamp<=8_640_000_000_000_000&&
  typeof item.id==='string'&&/^[\w-]{1,128}$/.test(item.id)?{timestamp:item.timestamp,id:item.id}:undefined;
}
function mergeSessionRows(left:SessionRow[],right:SessionRow[]):SessionRow[]{
 const merged=new Map(left.map(item=>[item.id,item]));for(const item of right)merged.set(item.id,item);
 return [...merged.values()].sort((a,b)=>b.startedAt-a.startedAt||(a.id<b.id?-1:a.id>b.id?1:0));
}
type CheckpointRow = { id: string; sessionId?: string; name: string; sequence: number; timestamp: number };
type Comparison = { before: string; after: string; diff: { patch: string; added: number; removed: number }; baseTimestamp: number; timestamp: number; path?: string };
type DiffLine = { text: string; kind: 'same' | 'added' | 'removed' | 'empty' };

const eventIcon: Record<string, string> = {
 create: '+', modify: '±', save: '↥', delete: '−', rename: '↗', checkpoint: '◆',
 'git-commit': '●', 'git-checkout': '⑂', 'git-head': '⑂', 'session-start': '◷',
 'session-end': '◴', 'workspace-baseline': '▤', snapshot: '◈',
};
const prettyKind: Record<string, string> = {
 create: 'Created', modify: 'Changed', save: 'Saved', delete: 'Deleted', rename: 'Renamed',
 checkpoint: 'Checkpoint', 'git-commit': 'Git commit', 'git-checkout': 'Git checkout',
 'git-head': 'Git HEAD changed', 'session-start': 'Session started', 'session-end': 'Session ended',
 'workspace-baseline': 'Workspace baseline', snapshot: 'Snapshot',
};
const dateTime = (timestamp: number): string => new Date(timestamp).toLocaleString();
const shortTime = (timestamp: number): string => new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const dateLabel = (timestamp: number): string => new Date(timestamp).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const fileName = (value?: string): string => value?.split('/').filter(Boolean).at(-1) ?? '';
const taskCategories:TaskActivityRow['taskCategory'][]=['npm','gulp','grunt','jake','typescript','shell','process','other'];
const taskOutcomes:TaskActivityOutcome[]=['passed','failed','cancelled','unknown','incomplete'];
const diagnosticSeverities:DiagnosticSeverity[]=['error','warning','information','hint'];
const agentTurnStates:AgentTurnState[]=['open','stopped','interrupted','incomplete'];
const overlappingEventKinds=new Set(['create','modify','save','delete','rename','git-commit','git-checkout','git-head']);
const maxTaskTimestamp=8_640_000_000_000_000;
function isTaskActivityRow(value:unknown,sessionId:string):value is TaskActivityRow{
 if(!value||typeof value!=='object'||Array.isArray(value))return false;const row=value as Record<string,unknown>;
 if(typeof row.runId!=='string'||row.runId.length>64||row.sessionId!==sessionId||typeof row.taskCategory!=='string'||!taskCategories.includes(row.taskCategory as TaskActivityRow['taskCategory'])||!Number.isSafeInteger(row.startedAt)||Number(row.startedAt)<0||Number(row.startedAt)>maxTaskTimestamp||typeof row.outcome!=='string'||!taskOutcomes.includes(row.outcome as TaskActivityOutcome))return false;
 if(row.outcome==='incomplete')return row.endedAt===undefined&&row.durationMs===undefined&&row.exitCode===undefined;
 if(!Number.isSafeInteger(row.endedAt)||Number(row.endedAt)<Number(row.startedAt)||Number(row.endedAt)>maxTaskTimestamp||!Number.isSafeInteger(row.durationMs)||Number(row.durationMs)!==Number(row.endedAt)-Number(row.startedAt))return false;
 if(row.exitCode!==undefined&&(!Number.isSafeInteger(row.exitCode)||Number(row.exitCode)<-2147483648||Number(row.exitCode)>4294967295))return false;
 if(row.outcome==='passed')return row.exitCode===0;if(row.outcome==='failed')return typeof row.exitCode==='number'&&row.exitCode!==0;return row.exitCode===undefined;
}
function taskOutcomeLabel(outcome:TaskActivityOutcome):string{return outcome[0]!.toUpperCase()+outcome.slice(1);}
function taskOutcomeEvidence(outcome:TaskActivityOutcome):string{switch(outcome){case'passed':return'VS Code reported process exit code 0.';case'failed':return'VS Code reported a nonzero process exit code.';case'cancelled':return'VS Code reported process termination without an exit code.';case'unknown':return'The task ended without process outcome evidence.';case'incomplete':return'No task end was observed; no end time or outcome is inferred.';}}
function isDiagnosticObservationRow(value:unknown,sessionId:string):value is DiagnosticObservationRow{
 if(!value||typeof value!=='object'||Array.isArray(value))return false;const row=value as Record<string,unknown>,keys=['observationId','sessionId','observedAt','sampledUris','diagnostics','truncated'];
 if(Object.keys(row).length!==keys.length||Object.keys(row).some(key=>!keys.includes(key))||typeof row.observationId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(row.observationId)||row.sessionId!==sessionId||!Number.isSafeInteger(row.observedAt)||Number(row.observedAt)<0||Number(row.observedAt)>8_640_000_000_000_000||!Number.isSafeInteger(row.sampledUris)||Number(row.sampledUris)<1||Number(row.sampledUris)>50||typeof row.truncated!=='boolean')return false;
 if(!row.diagnostics||typeof row.diagnostics!=='object'||Array.isArray(row.diagnostics))return false;const counts=row.diagnostics as Record<string,unknown>;if(Object.keys(counts).length!==diagnosticSeverities.length||Object.keys(counts).some(key=>!diagnosticSeverities.includes(key as DiagnosticSeverity)))return false;
 let total=0;for(const severity of diagnosticSeverities){const count=counts[severity];if(!Number.isSafeInteger(count)||Number(count)<0||Number(count)>5000)return false;total+=Number(count);}return total<=5000;
}
function isAgentTurnRow(value:unknown):value is AgentTurnRow{
 if(!value||typeof value!=='object'||Array.isArray(value))return false;const row=value as Record<string,unknown>,keys=['startedAt','state'];if(row.endedAt!==undefined)keys.push('endedAt');if(row.durationMs!==undefined)keys.push('durationMs');
 if(Object.keys(row).length!==keys.length||Object.keys(row).some(key=>!keys.includes(key))||!Number.isSafeInteger(row.startedAt)||Number(row.startedAt)<0||Number(row.startedAt)>maxTaskTimestamp||typeof row.state!=='string'||!agentTurnStates.includes(row.state as AgentTurnState))return false;
 if(row.state==='open'||row.state==='incomplete')return row.endedAt===undefined&&row.durationMs===undefined;
 return Number.isSafeInteger(row.endedAt)&&Number(row.endedAt)>=Number(row.startedAt)&&Number(row.endedAt)<=maxTaskTimestamp&&Number.isSafeInteger(row.durationMs)&&Number(row.durationMs)===Number(row.endedAt)-Number(row.startedAt);
}
function agentTurnRows(value:unknown):AgentTurnRow[]{return Array.isArray(value)?value.filter((item):item is AgentTurnRow=>isAgentTurnRow(item)).sort((a,b)=>b.startedAt-a.startedAt).slice(0,100):[];}

function alignDiff(before: string, after: string): { left: DiffLine[]; right: DiffLine[] } {
 const changes = diffLines(before, after), left: DiffLine[] = [], right: DiffLine[] = [];
 const splitLines = (value: string): string[] => { const lines = value.split('\n'); if (value.endsWith('\n')) lines.pop(); return lines; };
 for (let index = 0; index < changes.length;) {
  const part = changes[index]!;
  if (!part.added && !part.removed) {
   for (const line of splitLines(part.value)) {
    left.push({ text: line, kind: 'same' }); right.push({ text: line, kind: 'same' });
   }
   index++; continue;
  }
  const removed: string[] = [], added: string[] = [];
  while (index < changes.length && (changes[index]!.added || changes[index]!.removed)) {
   const change = changes[index]!, lines = splitLines(change.value);
   (change.added ? added : removed).push(...lines); index++;
  }
  const rows = Math.max(removed.length, added.length);
  for (let row = 0; row < rows; row++) {
   const oldLine = removed[row], newLine = added[row];
   left.push(oldLine === undefined ? { text: '', kind: 'empty' } : { text: oldLine, kind: 'removed' });
   right.push(newLine === undefined ? { text: '', kind: 'empty' } : { text: newLine, kind: 'added' });
  }
 }
 return { left, right };
}

function App(): React.JSX.Element {
 const [investigation,setInvestigation]=React.useState<RegressionInvestigation>();
 const [events, setEvents] = React.useState<EventRow[]>([]);
 const [sessions, setSessions] = React.useState<SessionRow[]>([]);
 const sessionCatalogRef=React.useRef<{id:string;cursor?:SessionCursor;hasMore:boolean;loadedExtra:boolean;count:number}>();
 const sessionPageRequest=React.useRef(0);
 const [sessionPaging,setSessionPaging]=React.useState({hasMore:false,loading:false,limited:false});
 function loadOlderSessions():void{
  const catalog=sessionCatalogRef.current;if(!catalog?.cursor||!catalog.hasMore||sessionPaging.loading||catalog.count>=5000)return;
  setSessionPaging({hasMore:true,loading:true,limited:false});
  vscode.postMessage({type:'load-sessions',requestId:++sessionPageRequest.current,before:catalog.cursor});
 }
 const [checkpoints, setCheckpoints] = React.useState<CheckpointRow[]>([]);
 const checkpointCatalogRef=React.useRef<{sessionId:string;catalogId?:string;cursor?:SessionCursor;hasMore:boolean;loadedExtra:boolean;count:number}>();
 const checkpointPageRequest=React.useRef(0);
 const [checkpointPaging,setCheckpointPaging]=React.useState({hasMore:false,loading:false,limited:false});
 function loadOlderCheckpoints():void{
  const catalog=checkpointCatalogRef.current;if(!catalog?.cursor||!catalog.hasMore||checkpointPaging.loading||catalog.count>=5000)return;
  setCheckpointPaging({hasMore:true,loading:true,limited:false});
  vscode.postMessage({type:'load-checkpoints',sessionId:catalog.sessionId,requestId:++checkpointPageRequest.current,before:catalog.cursor});
 }
 const [sessionId, setSessionId] = React.useState('');
 const [activeSessionId, setActiveSessionId] = React.useState<string>();
 const [projectName, setProjectName] = React.useState('Workspace');
 const [content, setContent] = React.useState('Choose a session and select a file event.');
 const [selected, setSelected] = React.useState(0);
 const [playing, setPlaying] = React.useState(false);
 const [baseSequence, setBaseSequence] = React.useState('');
 const [pendingSequence, setPendingSequence] = React.useState<number>();
 const [comparison, setComparison] = React.useState<Comparison>();
 const [recording, setRecordingState] = React.useState(false);
 const [notice, setNotice] = React.useState<{ message: string; error: boolean }>();
 const [copied, setCopied] = React.useState(false);
 const [taskActivities,setTaskActivities]=React.useState<TaskActivityRow[]>([]);
 const [taskActivitiesTruncated,setTaskActivitiesTruncated]=React.useState(false);
 const [taskActivityUnavailable,setTaskActivityUnavailable]=React.useState(false);
 const [taskOutcomeFilter,setTaskOutcomeFilter]=React.useState<'all'|TaskActivityOutcome>('all');
 const [taskCategoryFilter,setTaskCategoryFilter]=React.useState<'all'|TaskActivityRow['taskCategory']>('all');
 const [diagnosticObservations,setDiagnosticObservations]=React.useState<DiagnosticObservationRow[]>([]);
 const [diagnosticObservationsTruncated,setDiagnosticObservationsTruncated]=React.useState(false);
 const [diagnosticActivityUnavailable,setDiagnosticActivityUnavailable]=React.useState(false);
 const [diagnosticSeverityFilter,setDiagnosticSeverityFilter]=React.useState<'all'|DiagnosticSeverity>('all');
  const [agentTurns,setAgentTurns]=React.useState<AgentTurnRow[]>([]);
  const [agentBoundaries,setAgentBoundaries]=React.useState<AgentBoundaryRow[]>([]);
  const [agentBoundariesUnavailable,setAgentBoundariesUnavailable]=React.useState(false);
  const [agentTurnsTruncated,setAgentTurnsTruncated]=React.useState(false);
  const [agentActivityUnavailable,setAgentActivityUnavailable]=React.useState(false);
  const [agentCaptureEnabled,setAgentCaptureEnabled]=React.useState(false);
 const [checkpointFiles, setCheckpointFiles] = React.useState<string[]>([]);
 const [checkpointSequence, setCheckpointSequence] = React.useState<number>();
 const [checkpointPath, setCheckpointPath] = React.useState('');
 const [checkpointPage, setCheckpointPage] = React.useState<{ id: string; offset: number; nextOffset?: number; snapshotKey?: string; omittedPaths: number }>();
 const [checkpointLoading, setCheckpointLoading] = React.useState(false);
 const [hasOlder, setHasOlder] = React.useState(false);
 const [loadingOlder, setLoadingOlder] = React.useState(false);
 const [historyAnnouncement, setHistoryAnnouncement] = React.useState('');
 const olderButton = React.useRef<HTMLButtonElement>(null);
 const restoreOlderFocus = React.useRef(false);
 const [olderFocusRequest,setOlderFocusRequest] = React.useState<{restore:boolean}>();
 const [catalogIncomplete, setCatalogIncomplete] = React.useState(false);
 const [now, setNow] = React.useState(Date.now());
 const selectedEventId = React.useRef<string>();
 const eventsRef = React.useRef<EventRow[]>([]);
 const selectedEventRef = React.useRef<EventRow>();
 const pendingTimelineFocus = React.useRef<string>();
 const viewedSessionRef = React.useRef('');
 const checkpointRequestRef = React.useRef(0);
 const checkpointOffsetRef = React.useRef(0);
 const pendingCheckpointSession = React.useRef<string>();
 const fileRequestId = React.useRef(0);
 const requestedContent = React.useRef<{ requestId: number; sessionId: string; sequence: number; path: string }>();
 const requestedComparison = React.useRef<{ requestId: number; sessionId: string; baseSequence: number; sequence: number; path: string }>();
 function openCheckpoint(id: string): void {
  pendingCheckpointSession.current=checkpoints.find(item=>item.id===id)?.sessionId;
  checkpointOffsetRef.current=0;setCheckpointPage(undefined);setCheckpointLoading(true);
  vscode.postMessage({type:'open-checkpoint',checkpointId:id,requestId:++checkpointRequestRef.current});
 }
 function loadCheckpointPage(offset: number): void {
  if(!checkpointPage?.snapshotKey||checkpointLoading)return;
  checkpointOffsetRef.current=offset;setCheckpointLoading(true);
  vscode.postMessage({type:'load-checkpoint-files',checkpointId:checkpointPage.id,requestId:checkpointRequestRef.current,offset,snapshotKey:checkpointPage.snapshotKey});
 }
 function requestFileContent(sessionId: string, sequence: number, path: string, clearNotice=true): void {
  const request = { requestId: ++fileRequestId.current, sessionId, sequence, path };
  requestedContent.current = request; requestedComparison.current = undefined;
  setComparison(undefined); if(clearNotice)setNotice(undefined); setContent('Loading historical contents…');
  vscode.postMessage({ type: 'inspect', ...request });
 }

 React.useEffect(() => {
  const receive = (event: MessageEvent<unknown>): void => {
   if (!event.data || typeof event.data !== 'object') return;
   const message = event.data as Record<string, unknown>;
   const expectedComparison = requestedComparison.current, selectedEvent = selectedEventRef.current;
   if (message.type === 'history') {
    restoreOlderFocus.current = false; setOlderFocusRequest(undefined);
    const incomingSessionId = typeof message.viewedSessionId === 'string' ? message.viewedSessionId : '';
    if (incomingSessionId !== viewedSessionRef.current) {
     setInvestigation(undefined);
     if (pendingCheckpointSession.current !== incomingSessionId) { checkpointRequestRef.current++; setCheckpointLoading(false); }
     pendingCheckpointSession.current = undefined;
    }
    viewedSessionRef.current = incomingSessionId;
    requestedContent.current = undefined; requestedComparison.current = undefined; setNotice(undefined); setCopied(false);
    const rows = Array.isArray(message.events) ? (message.events as EventRow[]).slice().sort((a, b) => a.sequence - b.sequence) : [];
    setEvents(rows); setHasOlder(message.hasMore === true); setLoadingOlder(false);
    const activityRows=message.taskActivitySchemaVersion===1&&Array.isArray(message.taskActivities)?message.taskActivities.filter((item):item is TaskActivityRow=>isTaskActivityRow(item,incomingSessionId)).sort((a,b)=>b.startedAt-a.startedAt||a.runId.localeCompare(b.runId)):[];
    setTaskActivities(activityRows);setTaskActivitiesTruncated(message.taskActivitiesTruncated===true);setTaskActivityUnavailable(message.taskActivityUnavailable===true);
     const diagnosticRows=message.diagnosticActivitySchemaVersion===1&&Array.isArray(message.diagnosticObservations)?message.diagnosticObservations.filter((item):item is DiagnosticObservationRow=>isDiagnosticObservationRow(item,incomingSessionId)).sort((a,b)=>b.observedAt-a.observedAt||a.observationId.localeCompare(b.observationId)).slice(0,100):[];
     setDiagnosticObservations(diagnosticRows);setDiagnosticObservationsTruncated(message.diagnosticObservationsTruncated===true||((Array.isArray(message.diagnosticObservations)?message.diagnosticObservations.length:0)>100));setDiagnosticActivityUnavailable(message.diagnosticActivityUnavailable===true);
     setAgentBoundaries(message.agentBoundarySchemaVersion===1?agentBoundaryRows(message.agentBoundaries):[]);setAgentBoundariesUnavailable(message.agentBoundariesUnavailable===true);
     const incomingAgentTurns=message.agentActivitySchemaVersion===1?agentTurnRows(message.agentTurns):[];setAgentTurns(incomingAgentTurns);setAgentTurnsTruncated(message.agentTurnsTruncated===true||((Array.isArray(message.agentTurns)?message.agentTurns.length:0)>100));setAgentActivityUnavailable(message.agentActivityUnavailable===true);setAgentCaptureEnabled(message.agentCaptureEnabled===true);
    const incomingSessions=Array.isArray(message.sessions)?message.sessions as SessionRow[]:[];
    const catalogId=message.sessionCatalogVersion===1&&typeof message.sessionCatalogId==='string'?message.sessionCatalogId:undefined;
    const previousCatalog=sessionCatalogRef.current;
    sessionPageRequest.current++;
    if(catalogId&&previousCatalog?.id===catalogId&&previousCatalog.loadedExtra){
     setSessions(previous=>mergeSessionRows(previous,incomingSessions));
     setSessionPaging({hasMore:previousCatalog.hasMore&&previousCatalog.count<5000,loading:false,limited:previousCatalog.hasMore&&previousCatalog.count>=5000});
    }else{
     const cursor=sessionCursor(message.sessionNextCursor),hasMore=!!catalogId&&message.sessionHasMore===true&&!!cursor;
     sessionCatalogRef.current=catalogId?{id:catalogId,cursor,hasMore,loadedExtra:false,count:incomingSessions.length}:undefined;
     setSessions(incomingSessions);setSessionPaging({hasMore,loading:false,limited:false});
    }
    const incomingCheckpoints=Array.isArray(message.checkpoints)?message.checkpoints as CheckpointRow[]:[];
    const checkpointCatalog=checkpointCatalogRef.current;
    checkpointPageRequest.current++;
    if(message.checkpointCatalogVersion===1&&incomingSessionId&&checkpointCatalog?.sessionId===incomingSessionId&&checkpointCatalog.catalogId===catalogId&&checkpointCatalog.loadedExtra){
     setCheckpoints(previous=>[...new Map([...previous,...incomingCheckpoints].map(item=>[item.id,item])).values()]);
     setCheckpointPaging({hasMore:checkpointCatalog.hasMore&&checkpointCatalog.count<5000,loading:false,limited:checkpointCatalog.hasMore&&checkpointCatalog.count>=5000});
    }else{
     const cursor=sessionCursor(message.checkpointNextCursor),hasMore=message.checkpointCatalogVersion===1&&!!incomingSessionId&&message.checkpointHasMore===true&&!!cursor;
     checkpointCatalogRef.current=incomingSessionId?{sessionId:incomingSessionId,catalogId,cursor,hasMore,loadedExtra:false,count:incomingCheckpoints.length}:undefined;
     setCheckpoints(incomingCheckpoints);setCheckpointPaging({hasMore,loading:false,limited:false});
    }
    setCatalogIncomplete(message.catalogIncomplete === true);
    if (typeof message.viewedSessionId === 'string') setSessionId(message.viewedSessionId);
    if (typeof message.activeSessionId === 'string') setActiveSessionId(message.activeSessionId); else setActiveSessionId(undefined);
    if (typeof message.projectName === 'string' && message.projectName.trim()) setProjectName(message.projectName);
    if (typeof message.recording === 'boolean') setRecordingState(message.recording);
    setSelected(Math.max(0, rows.length - 1)); setCheckpointSequence(undefined); setCheckpointFiles([]); setCheckpointPage(undefined);
    setCheckpointPath(''); setComparison(undefined); setBaseSequence('');
    setContent(rows.length ? 'Select a historical event to inspect its recorded contents.' : 'No recorded events in this session.');
   } else if(message.type==='browse-checkpoint-selected'&&message.sessionId===viewedSessionRef.current&&
    typeof message.checkpointId==='string'&&/^[\w-]{1,128}$/.test(message.checkpointId)){
    openCheckpoint(message.checkpointId);
   } else if(message.type==='checkpoint-catalog-page'){
     const catalog=checkpointCatalogRef.current;
     if(!catalog||message.sessionId!==catalog.sessionId||message.requestId!==checkpointPageRequest.current)return;
     checkpointPageRequest.current++;
     if(message.complete===false){
      checkpointCatalogRef.current=undefined;setCheckpointPaging({hasMore:false,loading:false,limited:false});
      setNotice({message:'The checkpoint catalog changed or contains invalid records. Refresh history to retry.',error:true});return;
     }
     if(typeof message.error==='string'){
      setCheckpointPaging({hasMore:catalog.hasMore,loading:false,limited:false});setNotice({message:message.error,error:true});return;
     }
     const rows=Array.isArray(message.items)?message.items as CheckpointRow[]:[],cursor=sessionCursor(message.nextCursor);
     const advances=!!cursor&&(!catalog.cursor||cursor.timestamp<catalog.cursor.timestamp||
      cursor.timestamp===catalog.cursor.timestamp&&cursor.id>catalog.cursor.id);
     catalog.loadedExtra=true;catalog.count+=rows.length;catalog.cursor=advances?cursor:undefined;
     catalog.hasMore=message.hasMore===true&&advances;
     setCheckpoints(previous=>[...new Map([...previous,...rows].map(item=>[item.id,item])).values()]);
     setCheckpointPaging({hasMore:catalog.hasMore&&catalog.count<5000,loading:false,limited:catalog.hasMore&&catalog.count>=5000});
     setHistoryAnnouncement('Loaded '+rows.length+' older checkpoints.');
    } else if(message.type==='session-page'){
     const catalog=sessionCatalogRef.current;
     if(!catalog||message.catalogId!==catalog.id||message.requestId!==sessionPageRequest.current)return;
     sessionPageRequest.current++;
     if(message.complete===false){
      sessionCatalogRef.current=undefined;setSessionPaging({hasMore:false,loading:false,limited:false});
      setNotice({message:'The session catalog changed or contains invalid records. Refresh history to retry.',error:true});return;
     }
     if(typeof message.error==='string'){
      setSessionPaging({hasMore:catalog.hasMore,loading:false,limited:false});setNotice({message:message.error,error:true});return;
     }
     const rows=Array.isArray(message.items)?message.items as SessionRow[]:[],cursor=sessionCursor(message.nextCursor);
     const advances=!!cursor&&(!catalog.cursor||cursor.timestamp<catalog.cursor.timestamp||
      cursor.timestamp===catalog.cursor.timestamp&&cursor.id>catalog.cursor.id);
     catalog.loadedExtra=true;catalog.count+=rows.length;catalog.cursor=advances?cursor:undefined;
     catalog.hasMore=message.hasMore===true&&advances;
     setSessions(previous=>mergeSessionRows(previous,rows));
     setSessionPaging({hasMore:catalog.hasMore&&catalog.count<5000,loading:false,limited:catalog.hasMore&&catalog.count>=5000});
     setHistoryAnnouncement('Loaded '+rows.length+' older sessions.');
    } else if(message.type==='regression-state'&&message.sessionId===viewedSessionRef.current){
     const data=message.investigation as RegressionInvestigation|undefined;
     setInvestigation(data?.schemaVersion===1&&data.sessionId===viewedSessionRef.current&&Array.isArray(data.changes)&&data.changes.length<=500?data:undefined);
    } else if(message.type==='agent-activity'){
     setAgentBoundaries(message.agentBoundarySchemaVersion===1?agentBoundaryRows(message.agentBoundaries):[]);setAgentBoundariesUnavailable(message.agentBoundariesUnavailable===true);
     if(message.agentActivitySchemaVersion!==1)return;const rows=agentTurnRows(message.agentTurns);setAgentTurns(rows);setAgentTurnsTruncated(message.agentTurnsTruncated===true||((Array.isArray(message.agentTurns)?message.agentTurns.length:0)>100));setAgentActivityUnavailable(message.agentActivityUnavailable===true);setAgentCaptureEnabled(message.agentCaptureEnabled===true);
    } else if (typeof message.sessionId === 'string' && message.sessionId !== viewedSessionRef.current) return;
   else if (message.type === 'older-events') {
    if (typeof message.sessionId !== 'string' || message.sessionId !== viewedSessionRef.current) return;
    const older = Array.isArray(message.events) ? message.events as EventRow[] : [];
    setOlderFocusRequest({restore:restoreOlderFocus.current});
    const currentId=selectedEventId.current;
    const merged=[...older,...eventsRef.current].sort((a,b)=>a.sequence-b.sequence);
    const keepIndex=currentId?merged.findIndex(item=>item.id===currentId):Math.max(0,older.length-1);
    setEvents(merged);setSelected(Math.max(0,keepIndex));
    setHasOlder(message.hasMore === true); setLoadingOlder(false);
    setHistoryAnnouncement(older.length ? `Loaded ${older.length} older ${older.length===1?'event':'events'}.` : 'No older events available.');
   } else if (message.type === 'history-focus' && typeof message.sessionId === 'string' && message.sessionId === viewedSessionRef.current && Number.isSafeInteger(message.sequence) && (message.sequence as number) >= 0 && Array.isArray(message.events)) {
    const rows=(message.events as unknown[]).filter((item):item is EventRow=>!!item&&typeof item==='object'&&typeof (item as EventRow).id==='string'&&Number.isSafeInteger((item as EventRow).sequence)&&Number.isFinite((item as EventRow).timestamp)&&typeof (item as EventRow).kind==='string').slice(-100).sort((a,b)=>a.sequence-b.sequence);
    const target=rows.findIndex(item=>item.sequence===message.sequence);if(((message.sequence as number)>0||message.requireTarget===true)&&target<0){setNotice({message:`History position #${message.sequence} is no longer available.`,error:true});return;}
    setNotice(undefined);checkpointRequestRef.current++;requestedContent.current=undefined;requestedComparison.current=undefined;setPendingSequence(undefined);setEvents(rows);setHasOlder(message.hasMore===true);setLoadingOlder(false);setPlaying(false);setComparison(undefined);setBaseSequence('');setCheckpointSequence(undefined);setCheckpointFiles([]);setCheckpointPath('');setCheckpointPage(undefined);setCheckpointLoading(false);
    setSelected(Math.max(0,target));setContent(rows.length?'Select a historical event to inspect its recorded contents.':'No recorded events in this session.');
   } else if (message.type === 'checkpoint-files' && typeof message.sessionId === 'string' && message.sessionId === viewedSessionRef.current && message.requestId === checkpointRequestRef.current && typeof message.sequence === 'number' && Array.isArray(message.files) && (message.offset ?? 0) === checkpointOffsetRef.current) {
    const offset=checkpointOffsetRef.current, files=message.files.filter((item):item is string=>typeof item==='string'&&item.length>0&&item.length<=4096).slice(0,250);
    setCheckpointSequence(message.sequence); setCheckpointFiles(files);setCheckpointPath('');
    setCheckpointPage(typeof message.checkpointId==='string'?{id:message.checkpointId,offset,nextOffset:typeof message.nextOffset==='number'&&Number.isSafeInteger(message.nextOffset)&&message.nextOffset>offset?message.nextOffset:undefined,snapshotKey:typeof message.snapshotKey==='string'?message.snapshotKey:undefined,omittedPaths:typeof message.omittedPaths==='number'?message.omittedPaths:0}:undefined);
    checkpointOffsetRef.current=-1;pendingCheckpointSession.current=undefined;setCheckpointLoading(false);
   } else if (message.type === 'content' && typeof message.sessionId === 'string' && message.sessionId === viewedSessionRef.current && typeof message.content === 'string' && typeof message.sequence === 'number' && typeof message.path === 'string' && requestedContent.current && requestedContent.current.requestId === message.requestId && requestedContent.current.sessionId === message.sessionId && requestedContent.current.sequence === message.sequence && requestedContent.current.path === message.path) setContent(message.content);
   else if (message.type === 'restore-result' && typeof message.message === 'string') setNotice({ message: message.message, error: false });
   else if (message.type === 'comparison' && typeof message.sessionId === 'string' && message.sessionId === viewedSessionRef.current && typeof message.before === 'string' && typeof message.after === 'string' && message.diff && typeof message.diff === 'object' && expectedComparison && expectedComparison.requestId === message.requestId && expectedComparison.sessionId === message.sessionId && expectedComparison.sequence === message.sequence && expectedComparison.baseSequence === message.baseSequence && expectedComparison.path === message.path && selectedEvent?.sequence === message.sequence) {
    setComparison({ before: message.before, after: message.after, diff: message.diff as Comparison['diff'], baseTimestamp: typeof message.baseTimestamp === 'number' ? message.baseTimestamp : 0, timestamp: typeof message.timestamp === 'number' ? message.timestamp : 0, path: typeof message.path === 'string' ? message.path : undefined });
   } else if (message.type === 'error' && typeof message.message === 'string') {
    if (message.requestType === 'load-older') {
     if (message.sessionId !== viewedSessionRef.current) return;
     setOlderFocusRequest({restore:restoreOlderFocus.current});
     setLoadingOlder(false); setHistoryAnnouncement('Older history could not be loaded.');
    }
    if (message.requestType === 'inspect' && (message.sessionId !== viewedSessionRef.current || message.requestId !== requestedContent.current?.requestId)) return;
    if (message.requestType === 'compare' && (message.sessionId !== viewedSessionRef.current || message.requestId !== requestedComparison.current?.requestId)) return;
    if (message.requestType === 'checkpoint') { if(message.requestId!==checkpointRequestRef.current)return;setCheckpointLoading(false);checkpointOffsetRef.current=-1; }
    setNotice({ message: message.message, error: true });
    if (message.requestType === 'inspect') setContent('Historical content is unavailable at this point.');
   }
   else if (message.type === 'select-sequence' && typeof message.sessionId === 'string' && message.sessionId === viewedSessionRef.current && message.requestId === checkpointRequestRef.current && typeof message.sequence === 'number') setPendingSequence(message.sequence);
  };
  window.addEventListener('message', receive); vscode.postMessage({ type: 'refresh' });
  return () => window.removeEventListener('message', receive);
 }, []);

 React.useEffect(() => { if (pendingSequence === undefined) return; const index = events.findIndex(item => item.sequence === pendingSequence); if (index >= 0) { setNotice(undefined);setSelected(index); setPendingSequence(undefined); } }, [pendingSequence, events]);
 React.useLayoutEffect(() => { eventsRef.current=events;selectedEventId.current = events[selected]?.id; selectedEventRef.current = events[selected]; }, [events, selected]);
 React.useLayoutEffect(() => {
  if(!pendingTimelineFocus.current)return;
  const element=document.getElementById(`event-${pendingTimelineFocus.current}`);
  if(element){pendingTimelineFocus.current=undefined;element.focus();}
 },[events,selected]);
 React.useLayoutEffect(() => {
  if (!olderFocusRequest) return;
  restoreOlderFocus.current = false;
  if (!olderFocusRequest.restore) return;
  // Restore focus only if the user has not moved it to another control while waiting.
  if (document.activeElement !== document.body && document.activeElement !== olderButton.current) return;
  if (olderButton.current) olderButton.current.focus();
  else if (events[selected]) document.getElementById(`event-${events[selected]!.id}`)?.focus();
 }, [olderFocusRequest]);
 React.useEffect(() => {
  const item = events[selected];
  setComparison(undefined); requestedComparison.current = undefined;
  if (!item?.path) { requestedContent.current = undefined; setComparison(undefined); if (item) setContent('This event has no recorded file contents.'); return; }
  requestFileContent(viewedSessionRef.current, item.sequence, item.path, false);
 }, [selected, events]);
 React.useEffect(() => { const interval = window.setInterval(() => setNow(Date.now()), 60_000); return () => window.clearInterval(interval); }, []);
 React.useEffect(() => {
  if (!playing) return;
  const timer = window.setInterval(() => setSelected(index => {
   if (index >= events.length - 1) { setPlaying(false); return index; }
   return index + 1;
  }), 700);
  return () => window.clearInterval(timer);
 }, [playing, events.length]);

 const current = events[selected];
 const timelineStart=Math.min(Math.floor(Math.max(0,selected)/TIMELINE_PAGE_SIZE)*TIMELINE_PAGE_SIZE,Math.max(0,events.length-TIMELINE_PAGE_SIZE));
 const timelineEnd=Math.min(events.length,timelineStart+TIMELINE_PAGE_SIZE);
 React.useLayoutEffect(() => {
  const item=events[selected];if(!item)return;
  const row=document.getElementById(`event-${item.id}`),list=row?.closest<HTMLElement>('.timeline');
  if(!row||!list)return;
  const bounds=list.getBoundingClientRect(),target=row.getBoundingClientRect();
  if(target.top<bounds.top)list.scrollTop-=bounds.top-target.top;
  else if(target.bottom>bounds.bottom)list.scrollTop+=target.bottom-bounds.bottom;
 },[events,selected]);
 const focusTimelineEvent=(index:number):void=>{
  const item=events[index];if(!item)return;
  setNotice(undefined);
  if(index===selected){document.getElementById(`event-${item.id}`)?.focus();return;}
  pendingTimelineFocus.current=item.id;setSelected(index);
 };
 const filteredTaskActivities=taskActivities.filter(run=>(taskOutcomeFilter==='all'||run.outcome===taskOutcomeFilter)&&(taskCategoryFilter==='all'||run.taskCategory===taskCategoryFilter));
 const taskActivityCounts=taskOutcomes.map(outcome=>({outcome,count:taskActivities.filter(run=>run.outcome===outcome).length}));
 const filteredDiagnosticObservations=diagnosticObservations.filter(item=>diagnosticSeverityFilter==='all'||item.diagnostics[diagnosticSeverityFilter]>0);
 const taskEventsForWindow=(run:TaskActivityRow):EventRow[]=>run.endedAt===undefined?[]:events.filter(item=>overlappingEventKinds.has(item.kind)&&item.timestamp>=run.startedAt&&item.timestamp<=run.endedAt!).sort((a,b)=>a.timestamp-b.timestamp||a.sequence-b.sequence);
 const candidates = current?.path ? events.filter(item => item.path === current.path && item.sequence < current.sequence) : [];
 const orderedCheckpoints = checkpoints.slice().sort((a, b) => a.sequence - b.sequence);
 const session = sessions.find(item => item.id === sessionId);
 const duration = session ? Math.max(0, (session.endedAt ?? now) - session.startedAt) : 0;
 const durationText = `${Math.floor(duration / 3_600_000)}h ${Math.floor(duration / 60_000) % 60}m`;
 const aligned = comparison ? alignDiff(comparison.before, comparison.after) : undefined;

 const onKeyDown = (event: React.KeyboardEvent<HTMLElement>): void => {
  const target = event.target as HTMLElement;
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (target.classList.contains('event-row') && ['ArrowUp','ArrowDown','Home','End'].includes(event.key)) {
   event.preventDefault(); const index=events.findIndex(item=>target.id===`event-${item.id}`);
   const next = event.key==='Home'?0:event.key==='End'?events.length-1:Math.max(0, Math.min(events.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
   focusTimelineEvent(next);return;
  }
  // Native controls, including disclosure summaries, retain their keyboard behavior.
  if (target!==event.currentTarget&&!target.classList.contains('timeline') || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key === 'ArrowUp') { event.preventDefault();setNotice(undefined); setSelected(index => Math.max(0, index - 1)); }
  if (event.key === 'ArrowDown') { event.preventDefault();setNotice(undefined); setSelected(index => Math.min(events.length - 1, index + 1)); }
  if (event.key === ' ') { event.preventDefault(); setPlaying(value => !value); }
 };
 const copyHistorical = async (): Promise<void> => {
  try { if (!navigator.clipboard) throw new Error('Clipboard access is unavailable in this webview'); await navigator.clipboard.writeText(content); setCopied(true); setNotice({ message: 'Historical contents copied to clipboard.', error: false }); window.setTimeout(() => setCopied(false), 1500); }
  catch { setCopied(false); setNotice({ message: 'Could not copy historical contents. Check webview clipboard permissions.', error: true }); }
 };

 return <main className="app" onKeyDown={onKeyDown}>
  <div style={{position:'absolute',width:1,height:1,overflow:'hidden',clipPath:'inset(50%)',whiteSpace:'nowrap'}} role="status" aria-live="polite" aria-atomic="true">{historyAnnouncement}</div>
  <header className="app-header">
   <div className="brand-mark" aria-hidden="true"><span /><span /><span /></div>
   <div className="brand-copy"><strong>Parallax</strong><span title={projectName}>{projectName}</span></div>
   <div className={`recording-state ${recording ? 'is-recording' : ''}`} role="status" aria-live="polite">
    <span className="status-dot" aria-hidden="true" />{recording ? 'Recording' : 'Paused'}
   </div>
   <button className="icon-button settings-button" title="Open Parallax settings" aria-label="Open Parallax settings" onClick={() => vscode.postMessage({ type: 'open-settings' })}>⚙</button>
  </header>

  <section className="session-bar" aria-label="History controls">
   <div className="field session-field"><label htmlFor="parallax-session">Session</label><select id="parallax-session" aria-label="Session" value={sessionId} onChange={event => { checkpointRequestRef.current++;pendingCheckpointSession.current=undefined;setCheckpointLoading(false);setCheckpointPage(undefined);setSessionId(event.target.value);checkpointCatalogRef.current=undefined;checkpointPageRequest.current++;setCheckpoints([]);setCheckpointPaging({hasMore:false,loading:false,limited:false}); vscode.postMessage({ type: 'open-session', sessionId: event.target.value }); }}>
    {sessions.map(item => <option key={item.id} value={item.id}>{new Date(item.startedAt).toLocaleString()} · {item.endedAt ? 'ended' : item.id === activeSessionId ? 'active here' : 'open or interrupted'}</option>)}
    {!sessions.length && <option value="">No sessions yet</option>}
   </select>
    {sessionPaging.hasMore&&<button className="text-button session-load-more" disabled={sessionPaging.loading} onClick={loadOlderSessions}>{sessionPaging.loading?'Loading sessions…':'Load older sessions'}</button>}
    {sessionPaging.limited&&<span role="status">Session list reached 5,000 entries.</span>}
   </div>
   <div className="session-summary"><span>{session ? `${events.length}${hasOlder ? '+' : ''} events loaded` : 'History ready'}</span>{recording && session && <span className="duration">{durationText}</span>}</div>
   <button className="record-button" aria-pressed={recording} onClick={() => vscode.postMessage({ type: 'recording', enabled: !recording })}><span aria-hidden="true">{recording ? 'Ⅱ' : '●'}</span>{recording ? 'Stop' : 'Start'}</button>
   <button className="icon-button refresh-button" title="Refresh history" aria-label="Refresh history" onClick={() => vscode.postMessage({ type: 'refresh' })}>↻</button>
  </section>

  {notice && <div className={`notice ${notice.error ? 'notice-error' : ''}`} role="status" aria-live="polite"><span>{notice.error ? '!' : '✓'}</span>{notice.message}<button aria-label="Dismiss notification" onClick={() => setNotice(undefined)}>×</button></div>}
  {catalogIncomplete && <div className="notice" role="status" aria-live="polite"><span>i</span>History catalog is still being indexed or has more entries than this view loads. Search results and lists may be incomplete.</div>}

  <section className="timeline-toolbar" aria-label="Timeline navigation">
   <div className="replay-controls">
    <button className="icon-button" aria-label="Previous event" title="Previous event (↑)" disabled={selected <= 0} onClick={() => {setNotice(undefined);setSelected(index => Math.max(0, index - 1));}}>‹</button>
    <button className="play-button" aria-label={playing ? 'Pause replay' : 'Play replay'} title="Play or pause (Space)" disabled={!events.length} onClick={() => setPlaying(value => !value)}>{playing ? 'Ⅱ' : '▶'}</button>
    <button className="icon-button" aria-label="Next event" title="Next event (↓)" disabled={selected >= events.length - 1} onClick={() => {setNotice(undefined);setSelected(index => Math.min(events.length - 1, index + 1));}}>›</button>
   </div>
   <input className="scrubber" aria-label="Replay position" type="range" min="0" max={Math.max(0, events.length - 1)} value={selected} disabled={!events.length} onChange={event => {setNotice(undefined);setSelected(Number(event.target.value));}} />
   <span className="position-label" aria-live="polite">{events.length ? `${selected + 1} / ${events.length}${hasOlder ? '+' : ''}` : '—'}</span>
  </section>

  <div className="workspace-grid">
   <section className="history-pane" aria-label="Development timeline">
    <div className="pane-heading"><div><h1>History</h1><span>{session ? `Started ${dateTime(session.startedAt)}` : 'Your project, over time'}</span></div>
     <div className="field checkpoint-field"><label htmlFor="parallax-checkpoint">Checkpoint</label><select id="parallax-checkpoint" aria-label="Checkpoint" value="" onChange={event => { if (event.target.value) openCheckpoint(event.target.value); }}><option value="">Jump to…</option>{orderedCheckpoints.map(item => <option key={item.id} value={item.id}>{item.name} · {dateTime(item.timestamp)}</option>)}</select>
      {checkpointPaging.hasMore&&<button className="text-button session-load-more" disabled={checkpointPaging.loading} onClick={loadOlderCheckpoints}>{checkpointPaging.loading?'Loading checkpoints…':'Load older checkpoints'}</button>}
      {checkpointPaging.limited&&<span role="status">Checkpoint list reached 5,000 entries.</span>}
      {sessionId&&<button className="text-button session-load-more" onClick={()=>vscode.postMessage({type:'browse-checkpoints',sessionId})}>Browse all checkpoints</button>}
     </div>
    </div>
    {checkpointSequence !== undefined && <div className="checkpoint-jump"><span>Checkpoint files</span><select aria-label="Checkpoint file" value={checkpointPath} onChange={event => { setCheckpointPath(event.target.value); if (event.target.value) requestFileContent(sessionId, checkpointSequence, event.target.value); }}><option value="">Choose a file…</option>{checkpointFiles.map(item => <option key={item} value={item}>{item}</option>)}</select>{checkpointPage&&checkpointPage.offset>0&&<button className="secondary-button" disabled={checkpointLoading} onClick={()=>loadCheckpointPage(Math.max(0,checkpointPage.offset-250))}>Previous files</button>}{checkpointPage?.nextOffset&&<button className="secondary-button" disabled={checkpointLoading} onClick={()=>loadCheckpointPage(checkpointPage.nextOffset!)}>Next files</button>}{!!checkpointPage?.omittedPaths&&<span>{checkpointPage.omittedPaths} path(s) exceed the display limit.</span>}</div>}
    {hasOlder && <button ref={olderButton} className="load-older" disabled={loadingOlder} onClick={event => { restoreOlderFocus.current=document.activeElement===event.currentTarget; setHistoryAnnouncement('Loading older history.'); setLoadingOlder(true); vscode.postMessage({ type: 'load-older', sessionId, beforeSequence: events[0]?.sequence ?? Number.MAX_SAFE_INTEGER }); }}>{loadingOlder ? <><span className="spinner" aria-hidden="true" />Loading older history…</> : 'Load older events'}</button>}
    {events.length>TIMELINE_PAGE_SIZE&&<div className="timeline-pages" role="group" aria-label="Timeline pages">
     <span>Showing {timelineStart+1}–{timelineEnd} of {events.length} loaded events</span>
     {timelineStart>0&&<button className="text-button" onClick={()=>focusTimelineEvent(timelineStart-1)}>Earlier events</button>}
     {timelineEnd<events.length&&<button className="text-button" onClick={()=>focusTimelineEvent(timelineEnd)}>Later events</button>}
    </div>}
    <div className="timeline" role={events.length?'listbox':undefined} aria-label={events.length?'Recorded events':undefined}>
     {events.slice(timelineStart,timelineEnd).map((item, offset) => {
      const index=timelineStart+offset;
      const previous = events[index - 1], newDate = index===timelineStart || !previous || dateLabel(previous.timestamp) !== dateLabel(item.timestamp);
      return <React.Fragment key={item.id}>
       {newDate && <div className="date-divider"><span>{dateLabel(item.timestamp)}</span></div>}
       <button id={`event-${item.id}`} role="option" aria-posinset={index + 1} aria-setsize={events.length} aria-selected={index === selected} tabIndex={index === selected ? 0 : -1} className={`event-row ${index === selected ? 'selected' : ''}`} onFocus={() => setPlaying(false)} onClick={() => { setNotice(undefined);setSelected(index); setPlaying(false); }}>
        <span className={`event-glyph glyph-${item.kind}`} aria-hidden="true">{eventIcon[item.kind] ?? '·'}</span>
        <span className="event-copy"><span className="event-title">{prettyKind[item.kind] ?? item.kind}</span><span className="event-path" title={item.oldPath ? `${item.oldPath} → ${item.path ?? ''}` : item.path ?? item.name}>{item.path ? fileName(item.path) : item.name ?? item.metadata?.repository ?? (item.oldPath ? `${fileName(item.oldPath)} → ${fileName(item.path)}` : item.kind === 'git-commit' ? item.metadata?.commit?.slice(0, 8) : item.kind)}</span></span>
        <time className="event-time" dateTime={new Date(item.timestamp).toISOString()} title={dateTime(item.timestamp)}>{shortTime(item.timestamp)}</time>
       </button>
      </React.Fragment>;
     })}
     {!events.length && <div className="empty-state"><div className="empty-mark" aria-hidden="true">◷</div><h2>{sessions.length ? 'No events in this session' : 'Start your development history'}</h2><p>{sessions.length ? 'Choose another session or refresh to check for new activity.' : 'Parallax keeps a local record of eligible text-file changes as you work.'}</p>{!recording && <button className="primary-button" onClick={() => vscode.postMessage({ type: 'recording', enabled: true })}>Start recording</button>}</div>}
    </div>
   </section>

   <section className="detail-pane" aria-label="Selected historical event">
    {current ? <>
     <div className="detail-heading"><div className="detail-kind"><span className={`event-glyph glyph-${current.kind}`} aria-hidden="true">{eventIcon[current.kind] ?? '·'}</span><span>{prettyKind[current.kind] ?? current.kind}</span></div><time dateTime={new Date(current.timestamp).toISOString()}>{dateTime(current.timestamp)}</time></div>
     <div className="file-heading"><div className="file-icon" aria-hidden="true">{current.path?.endsWith('.ts') ? 'TS' : current.path?.endsWith('.js') ? 'JS' : '▤'}</div><div className="file-heading-copy"><strong title={current.path ?? current.name}>{current.path ?? current.name ?? 'Workspace event'}</strong>{current.oldPath && <span>Renamed from {current.oldPath}</span>}</div></div>
     {current.path ? <div className="viewer-actions">
      <label className="field compare-field"><span>Compare from</span><select aria-label="Compare from" value={baseSequence} onChange={event => setBaseSequence(event.target.value)}><option value="">Choose a version…</option>{candidates.map(item => <option key={item.id} value={item.sequence}>{prettyKind[item.kind] ?? item.kind} · {dateTime(item.timestamp)}</option>)}{orderedCheckpoints.map(item => <option key={item.id} value={`c:${item.sequence}`}>{item.name} · {dateTime(item.timestamp)}</option>)}</select></label>
      <button className="secondary-button" disabled={!baseSequence} onClick={() => { const request = { requestId: ++fileRequestId.current, sessionId, baseSequence: Number(baseSequence.replace('c:', '')), sequence: current.sequence, path: current.path! }; requestedComparison.current = request; vscode.postMessage({ type: 'compare', ...request }); }}>Compare</button>
      <button className="text-button" disabled={!content || content.startsWith('Choose a session') || content.startsWith('Loading historical')} onClick={() => { void copyHistorical(); }}>{copied ? 'Copied' : 'Copy'}</button>
      <button className="text-button" onClick={() => vscode.postMessage({ type: 'open-history', sessionId, sequence: current.sequence, path: current.path })}>Open in Editor</button>
     </div> : <div className="event-metadata">{current.name && <span>{current.name}</span>}{current.metadata?.commit && <span>Commit <code>{current.metadata.commit.slice(0, 12)}</code></span>}{current.metadata?.ref && <span>Ref <code>{current.metadata.ref}</code></span>}{current.metadata?.repository && <span>Repository <code>{current.metadata.repository}</code></span>}</div>}
     {current.path && ['create','modify','save','delete','rename'].includes(current.kind) && <button className="text-button" disabled={!recording||current.sequence<3||current.sequence>5000} onClick={()=>vscode.postMessage({type:'bookmark-event',sessionId,eventId:current.id,sequence:current.sequence})}>Bookmark this point…</button>}
     {current.path && <div className="history-note"><span className="history-badge">HISTORICAL VERSION</span><span>Read-only · {dateTime(current.timestamp)}</span></div>}
     <div className="code-frame"><div className="code-toolbar"><span>{fileName(current.path) || 'Event details'}</span><span className="read-only-label">Recorded content</span></div><pre role="region" className="code-view" tabIndex={0} aria-label="Historical file contents"><code>{content}</code></pre></div>
     {current.path && <div className="restore-actions"><button className="restore-button" onClick={() => vscode.postMessage({ type: 'restore', sessionId, sequence: current.sequence, path: current.path })}>Preview file restore…</button><button className="secondary-button" onClick={() => vscode.postMessage({ type: 'restore-selected-hunks', sessionId, sequence: current.sequence, path: current.path })}>Choose changes to recover…</button><button className="text-button" onClick={() => vscode.postMessage({ type: 'restore-workspace', sessionId, sequence: current.sequence })}>Preview workspace restore…</button></div>}
     <details className="advanced-details"><summary>Event details</summary><dl>
      <div><dt>Sequence</dt><dd>{current.sequence}</dd></div><div><dt>Session</dt><dd>{session?.id.slice(0, 8) ?? '—'}</dd></div>
      {current.previousHash && <div><dt>Previous fingerprint</dt><dd><code>{current.previousHash}</code></dd></div>}{current.contentHash && <div><dt>Content fingerprint</dt><dd><code>{current.contentHash}</code></dd></div>}
     </dl></details>
     {comparison && aligned && <section className="comparison-panel" aria-label="Historical comparison"><div className="comparison-heading"><div><span className="eyebrow">Historical comparison</span><h2>{comparison.path ?? current.path}</h2></div><span className="change-count"><b>+{comparison.diff.added}</b> <b>−{comparison.diff.removed}</b></span></div>
      <div className="comparison-labels"><span><i className="diff-dot removed-dot" />Previous · {comparison.baseTimestamp ? dateTime(comparison.baseTimestamp) : 'Checkpoint'}</span><span><i className="diff-dot added-dot" />Selected · {comparison.timestamp ? dateTime(comparison.timestamp) : dateTime(current.timestamp)}</span></div>
      <div className="comparison"><DiffColumn title="Previous" lines={aligned.left} /><DiffColumn title="Selected" lines={aligned.right} /></div><details className="unified-details"><summary>View unified diff</summary><pre role="region" tabIndex={0} aria-label="Unified diff">{comparison.diff.patch}</pre></details>
     </section>}
    </> : <div className="empty-detail"><div className="empty-mark" aria-hidden="true">⌁</div><h2>Choose a point in history</h2><p>Select a file event to inspect its recorded version. Replay is read-only and never changes your workspace.</p></div>}
   </section>
   <aside className="workspace-extras" aria-label="Workspace tools and observations">
    <WorkspaceTools key={`tools:${sessionId}`} sessionId={sessionId} send={message=>vscode.postMessage(message)} />
    <WorkspaceOverview key={`overview:${sessionId}`} sessionId={sessionId} recording={recording} send={message=>vscode.postMessage(message)} />
    <UnifiedActivity key={sessionId} sessionId={sessionId} investigation={investigation} send={message=>vscode.postMessage(message)} />
    {taskActivityUnavailable&&<section className="task-activity-panel task-activity-unavailable" aria-label="Task activity observations"><div className="task-activity-heading"><div><h2>Task activity</h2><p>Session-linked observations</p></div></div><p role="status">Task activity is unavailable. File history remains available.</p></section>}
    {!taskActivityUnavailable&&taskActivities.length>0&&<section className="task-activity-panel" aria-label="Task activity observations">
     <div className="task-activity-heading"><div><h2>Task activity</h2><p>Observed in this history session</p></div><span>{taskActivities.length} linked</span></div>
     <div className="task-activity-summary" role="status">{taskActivityCounts.filter(item=>item.count>0).map(item=>`${item.count} ${taskOutcomeLabel(item.outcome).toLowerCase()}`).join(' · ')}</div>
     <div className="task-activity-filters">
      <label><span>Outcome</span><select aria-label="Filter task activity by outcome" value={taskOutcomeFilter} onChange={event=>setTaskOutcomeFilter(event.target.value as 'all'|TaskActivityOutcome)}><option value="all">All outcomes</option>{taskOutcomes.map(outcome=><option key={outcome} value={outcome}>{taskOutcomeLabel(outcome)}</option>)}</select></label>
      <label><span>Category</span><select aria-label="Filter task activity by category" value={taskCategoryFilter} onChange={event=>setTaskCategoryFilter(event.target.value as 'all'|TaskActivityRow['taskCategory'])}><option value="all">All categories</option>{taskCategories.map(category=><option key={category} value={category}>{category}</option>)}</select></label>
     </div>
     {taskActivitiesTruncated&&<p className="task-activity-limit">Showing the 100 newest linked tasks. Older records remain in Task Activity History.</p>}
     {!filteredTaskActivities.length&&<p className="task-activity-empty">No task activity matches these filters.</p>}
     <div className="task-activity-list">{filteredTaskActivities.map(run=>{
      const observed=taskEventsForWindow(run),visibleObserved=observed.slice(0,3);
      return <article className="task-activity-card" key={run.runId}>
       <div className="task-activity-card-heading"><strong>{run.taskCategory} task</strong><span className={`task-outcome task-outcome-${run.outcome}`}>{taskOutcomeLabel(run.outcome)}</span></div>
       <div className="task-activity-meta"><time dateTime={new Date(run.startedAt).toISOString()}>{dateTime(run.startedAt)}</time><span>{run.durationMs===undefined?'End not observed':`${(run.durationMs/1000).toFixed(1)} s`}{run.exitCode===undefined?'':` · exit ${run.exitCode}`}</span></div>
       <p className="task-activity-evidence">{taskOutcomeEvidence(run.outcome)}</p>
       {run.endedAt===undefined?<p className="task-activity-causality">No end time is available, so no overlapping event window is inferred.</p>:<div className="task-activity-window">
        <strong>Recorded file and Git events in this task window</strong><p className="task-activity-causality">Time overlap only; it does not show that the task caused a change.</p>
        {!observed.length?<p className="task-activity-empty">{hasOlder?'No matching events in the loaded history page. Load older events to inspect more history.':'No recorded file or Git events fall in this window.'}</p>:<div className="task-activity-links">{visibleObserved.map(item=><button className="task-event-link" key={item.id} aria-label={`Open ${prettyKind[item.kind]??item.kind} at ${dateTime(item.timestamp)}`} onClick={()=>{const index=events.findIndex(event=>event.id===item.id);if(index>=0){setPlaying(false);focusTimelineEvent(index);}}}><span>{prettyKind[item.kind]??item.kind}</span><span>{item.path??item.metadata?.repository??item.metadata?.commit?.slice(0,8)??item.kind}</span><time>{shortTime(item.timestamp)}</time></button>)}</div>}
        {observed.length>visibleObserved.length&&<p className="task-activity-limit">Showing 3 of {observed.length} overlapping events.</p>}
       </div>}
      </article>;
     })}</div>
    </section>}
    {diagnosticActivityUnavailable&&<section className="diagnostic-activity-panel diagnostic-activity-unavailable" aria-label="Diagnostic count observations"><div className="diagnostic-activity-heading"><div><h2>Diagnostic counts</h2><p>Session-linked local observations</p></div></div><p role="status">Diagnostic counts are unavailable. File history remains available.</p></section>}
    {!diagnosticActivityUnavailable&&diagnosticObservations.length>0&&<section className="diagnostic-activity-panel" aria-label="Diagnostic count observations">
     <div className="diagnostic-activity-heading"><div><h2>Diagnostic counts</h2><p>Counts sampled from changed diagnostic URIs</p></div><span>{diagnosticObservations.length} observations</span></div>
     <p className="diagnostic-activity-note">Counts contain no paths or messages. Zero counts do not establish that workspace diagnostics are resolved.</p>
     <label className="diagnostic-activity-filter"><span>Severity</span><select aria-label="Filter diagnostic observations by severity" value={diagnosticSeverityFilter} onChange={event=>setDiagnosticSeverityFilter(event.target.value as 'all'|DiagnosticSeverity)}><option value="all">All severities</option>{diagnosticSeverities.map(severity=><option key={severity} value={severity}>{severity[0]!.toUpperCase()+severity.slice(1)}</option>)}</select></label>
     {diagnosticObservationsTruncated&&<p className="diagnostic-activity-limit">Showing the 100 newest observations. Older records remain in local history.</p>}
     {!filteredDiagnosticObservations.length&&<p className="diagnostic-activity-empty">No diagnostic observations match this filter.</p>}
     <div className="diagnostic-activity-list">{filteredDiagnosticObservations.map(item=><article className="diagnostic-activity-card" key={item.observationId}>
      <div className="diagnostic-activity-meta"><time dateTime={new Date(item.observedAt).toISOString()}>{dateTime(item.observedAt)}</time><span>{item.sampledUris} URI{item.sampledUris===1?'':'s'} sampled</span></div>
      <p className="diagnostic-activity-counts">{diagnosticSeverities.map(severity=>`${item.diagnostics[severity]} ${severity}`).join(' · ')}</p>
      {item.sampledUris>0&&!diagnosticSeverities.some(severity=>item.diagnostics[severity]>0)&&<p className="diagnostic-activity-empty">No diagnostics were observed among the sampled URIs at this time.</p>}
      {item.truncated&&<p className="diagnostic-activity-limit">This sample reached a collection limit; counts are incomplete.</p>}
     </article>)}</div>
    </section>}
    <section className="agent-activity-panel" aria-label="Codex turn observations">
     <div className="agent-activity-heading"><div><h2>Codex turn observations</h2><p>Workspace-wide; unrelated to the selected history session</p></div><span>{agentTurns.length} observed</span></div>
     <p className="agent-activity-note">Only hook boundary times and states are shown. Timing overlap does not show that Codex caused a file change.</p>
     {agentActivityUnavailable&&<p className="agent-activity-empty" role="status">Agent activity storage is unavailable. File history remains available.</p>}
     {!agentActivityUnavailable&&!agentCaptureEnabled&&<p className="agent-activity-empty">Capture is off. Enable “Parallax: Black Box Agent Capture Enabled”, then run “Parallax: Copy Codex Hook Setup” and review/trust the copied hooks with <code>/hooks</code>.</p>}
     {!agentActivityUnavailable&&agentCaptureEnabled&&!agentTurns.length&&<p className="agent-activity-empty">No Codex turn boundaries have been observed in this workspace.</p>}
     {agentTurnsTruncated&&<p className="agent-activity-limit">Showing the 100 newest observations. Older records remain in local storage.</p>}
     {!!agentTurns.length&&<div className="agent-activity-list">{agentTurns.map((turn,index)=>{
      const label=turn.state==='open'?'Start observed; no end observed':turn.state==='stopped'?'Stop observed':turn.state==='interrupted'?'Interrupted':'Out of order; incomplete';
      return <article className="agent-activity-card" key={`${turn.startedAt}-${index}`}><div className="agent-activity-card-heading"><strong>{label}</strong><time dateTime={new Date(turn.startedAt).toISOString()}>{dateTime(turn.startedAt)}</time></div><p>{turn.durationMs===undefined?'End-to-end duration unavailable':`${(turn.durationMs/1000).toFixed(1)} s between hook observations`}</p></article>;
     })}</div>}
    </section>
    {(agentBoundaries.length>0||agentBoundariesUnavailable)&&<section className="agent-activity-panel" aria-label="Agent session and task boundaries">
     <div className="agent-activity-heading"><div><h2>Agent boundaries</h2><p>Workspace-wide provider observations</p></div><span>{agentBoundaries.length} observed</span></div>
     <p className="agent-activity-note">Boundary timing does not establish authorship of a file change.</p>
     {agentBoundariesUnavailable&&<p role="status">Some agent boundary storage is unavailable.</p>}
     <div className="agent-activity-list">{agentBoundaries.map((row,index)=><article className="agent-activity-card" key={`${row.provider}-${row.observedAt}-${index}`}>
      <div className="agent-activity-card-heading"><strong>{row.provider} · {row.kind.replace('-', ' ')}</strong><time dateTime={new Date(row.observedAt).toISOString()}>{dateTime(row.observedAt)}</time></div>
     </article>)}</div>
    </section>}
   </aside>
  </div>
 </main>;
}

function DiffColumn({ title, lines }: { title: string; lines: DiffLine[] }): React.JSX.Element {
 return <div className="diff-column"><div className="diff-column-title">{title}</div><pre role="region" tabIndex={0} aria-label={title + " diff"}>{lines.map((line, index) => <div className={`diff-line ${line.kind}`} key={index}><span className="line-number">{line.kind === 'empty' ? '' : index + 1}</span><span className="line-sign">{line.kind === 'added' ? '+' : line.kind === 'removed' ? '−' : ' '}</span><code>{line.text || ' '}</code></div>)}</pre></div>;
}

createRoot(document.getElementById('root')!).render(<App />);
