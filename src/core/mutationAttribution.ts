import type { HistoryEvent } from './model';
import type { GenericAgentReport } from './genericAgentReports';
import type { AgentTurnSummary } from './agentActivity';
import type { ClaudeSessionBoundary } from './claudeSessionBoundaries';
import type { CopilotSessionBoundary } from './copilotSessionBoundaries';
import type { CursorSessionBoundary } from './cursorSessionBoundaries';
import type { ClineTaskBoundary } from './clineTaskBoundaries';
import type { ManualAgentTask, ManualTaskEnd } from './manualAgentTasks';
import type { MutationAttribution } from './mutationAttributionView';
export type { MutationAttribution } from './mutationAttributionView';
export { describeMutationAttribution } from './mutationAttributionView';

/** Observed operations and statements about authorship have separate evidence. */
interface Window { id: string; label: string; start: number; end: number; sessionId?: string }
export interface AttributionEvidence {
  reports: Map<string, string[]>;
  windows: Window[];
  incomplete: boolean;
}
const eventKey = (session: string, sequence: number, id: string, path: string): string =>
  JSON.stringify([session, sequence, id, path]);
const MAX_WINDOW = 60 * 60 * 1000;

/** Open or conflicting boundaries cannot establish an unbounded task interval. */
export function prepareMutationAttribution(input: {
  reports: readonly GenericAgentReport[];
  codex: readonly AgentTurnSummary[];
  claude: readonly ClaudeSessionBoundary[];
  copilot?: readonly CopilotSessionBoundary[];
  cursor?: readonly CursorSessionBoundary[];
  cline?: readonly ClineTaskBoundary[];
  manual: readonly { task: ManualAgentTask; end?: ManualTaskEnd }[];
  incomplete?: boolean;
}): AttributionEvidence {
  const reports = new Map<string, string[]>(), windows: Window[] = [];
  let incomplete = !!input.incomplete;
  const genericTasks = new Map<string, GenericAgentReport[]>();
  for (const report of input.reports) {
    if (report.kind !== 'change-reported') {
      const taskKey = report.agent + ':' + report.taskKey;
      const rows = genericTasks.get(taskKey) ?? [];
      rows.push(report); genericTasks.set(taskKey, rows);
      continue;
    }
    if (!report.evidence) { incomplete = true; continue; }
    const e = report.evidence, key = eventKey(e.sessionId, e.sequence, e.eventId, e.path);
    const label = report.agent + ':' + report.taskKey;
    const labels = reports.get(key) ?? [];
    if (!labels.includes(label)) labels.push(label);
    reports.set(key, labels);
  }
  const add = (id: string, label: string, start: number, end?: number, sessionId?: string): void => {
    if (!Number.isSafeInteger(start) || start < 0 || end !== undefined && (!Number.isSafeInteger(end) || end < start)) {
      incomplete = true; return;
    }
    windows.push({ id, label, start, end: end ?? start + MAX_WINDOW, ...(sessionId ? { sessionId } : {}) });
    if (end === undefined) incomplete = true;
  };
  // Generic task boundaries are reporter statements. A reused task key,
  // duplicate boundary or missing start cannot establish a unique interval.
  for (const [key, rows] of genericTasks) {
    const starts = rows.filter(row => row.kind === 'started');
    const ends = rows.filter(row => ['completed', 'failed', 'interrupted'].includes(row.kind));
    if (starts.length !== 1 || ends.length > 1) { incomplete = true; continue; }
    add('generic:' + key, 'Unverified task · ' + starts[0]!.agent, starts[0]!.observedAt, ends[0]?.observedAt);
  }
  for (const t of input.codex) add('codex:' + t.turnKey, 'Codex', t.startedAt, t.endedAt);
  for (const t of input.manual) {
    if (t.end && t.end.end.sessionId !== t.task.start.sessionId) { incomplete = true; continue; }
    add('manual:' + t.task.id, 'Manual task · ' + t.task.agent, t.task.startedAt, t.end?.endedAt, t.task.start.sessionId);
  }
  for (const [provider, label, boundaries] of [
    ['claude','Claude Code',input.claude], ['copilot','Copilot CLI',input.copilot ?? []],
    ['cursor','Cursor',(input.cursor ?? []).filter(row=>row.adapter==='cursor')],
    ['grok-terminal','Grok Build Terminal',(input.cursor ?? []).filter(row=>row.adapter==='grok-terminal')]
  ] as const) {
    const groups = new Map<string, Array<{kind:string;observedAt:number}>>();
    for (const row of boundaries) {
      const group = groups.get(row.sessionKey) ?? []; group.push(row); groups.set(row.sessionKey, group);
    }
    for (const [key, rows] of groups) {
      const starts = rows.filter(r => r.kind === 'session-started'), ends = rows.filter(r => r.kind === 'session-ended');
      if (starts.length !== 1 || ends.length > 1) { incomplete = true; continue; }
      add(provider + ':' + key, label, starts[0]!.observedAt, ends[0]?.observedAt);
    }
  }
  const cline = new Map<string,ClineTaskBoundary[]>();
  for (const row of input.cline ?? []) {
    const group=cline.get(row.taskKey) ?? [];group.push(row);cline.set(row.taskKey,group);
  }
  for (const [key, rows] of cline) {
    const ordered=[...rows].sort((a,b)=>a.observedAt-b.observedAt);
    let start:number|undefined;
    for (const row of ordered) {
      if (row.kind==='task-started'||row.kind==='task-resumed') {
        if(start!==undefined){incomplete=true;continue;}
        start=row.observedAt;
      } else if(start!==undefined) {
        add('cline:'+key,'Cline',start,row.observedAt);start=undefined;
      } else incomplete=true;
    }
    if(start!==undefined)add('cline:'+key,'Cline',start);
  }
  windows.sort((a,b) => b.start-a.start || a.id.localeCompare(b.id));
  if (windows.length > 500) { windows.length = 500; incomplete = true; }
  return { reports, windows, incomplete };
}

export function attributeMutation(event: HistoryEvent, evidence: AttributionEvidence): MutationAttribution | undefined {
  if (!event.path || !['create','modify','delete','rename','save'].includes(event.kind)) return undefined;
  const labels = evidence.reports.get(eventKey(event.sessionId,event.sequence,event.id,event.path)) ?? [];
  const reporters = labels.map(label => label.split(':',1)[0]!).sort();
  // A report and its own task boundary share the same reporter/task key.
  // Other windows have no established link to the report or the file event.
  const ownWindows = new Set(labels.map(label => 'generic:' + label));
  const overlapping = evidence.windows.filter(w => !ownWindows.has(w.id) &&
    (!w.sessionId || w.sessionId === event.sessionId) &&
    w.start <= event.timestamp && event.timestamp <= w.end).map(w => w.label);
  const recovery=event.metadata?.operation==='parallax-recovery'&&Object.keys(event.metadata).length===1&&
    (event.kind==='delete'&&event.contentHash===undefined||
      (event.kind==='create'||event.kind==='modify')&&typeof event.contentHash==='string'&&/^[a-f0-9]{64}$/.test(event.contentHash));
  const status = recovery ? 'observed' : labels.length > 1 || overlapping.length > 1 || labels.length > 0 && overlapping.length > 0 ? 'ambiguous'
    : labels.length === 1 ? 'reported' : overlapping.length === 1 ? 'temporal' : 'unknown';
  return { status, observation: event.kind === 'save' ? 'recorded-save' : 'file-event',
    reporters: reporters.slice(0,3), overlapping: overlapping.slice(0,3), incomplete: evidence.incomplete };
}
