import { createHash } from 'crypto';
import { AgentActivityStore } from './agentActivity';
import { DiagnosticActivityStore } from './diagnosticActivity';
import { DebugActivityStore } from './debugActivity';
import { CodexToolActivityStore } from './codexToolActivity';
import { HistoryStore } from './store';
import { TaskActivityStore } from './taskActivity';
import { TerminalActivityStore } from './terminalActivity';
import { VerificationStore } from './verification';
import { attributeMutation } from './mutationAttribution';
import type { AttributionEvidence } from './mutationAttribution';
import type { AgentBoundaryObservation, UnifiedBlackBoxCursor, UnifiedBlackBoxPage, UnifiedBlackBoxRow, UnifiedBlackBoxSource } from './workflowViewTypes';
export type { UnifiedBlackBoxCursor, UnifiedBlackBoxPage, UnifiedBlackBoxRow, UnifiedBlackBoxSource } from './workflowViewTypes';

export const UNIFIED_BLACK_BOX_MAX_HISTORY = 5000;
export const UNIFIED_BLACK_BOX_MAX_PAGE = 100;
export interface UnifiedBlackBoxRequest {
  history: Pick<HistoryStore, 'workspaceId' | 'getSession' | 'eventPage'>;
  verification: Pick<VerificationStore, 'workspaceId' | 'runs' | 'historyLinks'>;
  tasks: Pick<TaskActivityStore, 'workspaceId' | 'runs'>;
  terminals?: Pick<TerminalActivityStore, 'workspaceId' | 'runs'>;
  debug?: Pick<DebugActivityStore, 'workspaceId' | 'observations'>;
  codexTools?: Pick<CodexToolActivityStore, 'workspaceId' | 'observations'>;
  diagnostics: Pick<DiagnosticActivityStore, 'workspaceId' | 'observations'>;
  agents: Pick<AgentActivityStore, 'workspaceId' | 'turns'>;
  agentBoundaries?: {workspaceId:string; observations:()=>Promise<{items:readonly AgentBoundaryObservation[];incomplete:boolean}>};
  sessionId: string;
  isPathVisible: (path: string) => boolean;
  cursor?: UnifiedBlackBoxCursor;
  limit?: number;
  isCancelled?: () => boolean;
  attribution?: AttributionEvidence;
}

const compareText = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
const kindOrder: Record<UnifiedBlackBoxRow['kind'], number> = { history: 0, verification: 1, task: 2, terminal: 3, debug: 4, diagnostic: 5, agent: 6, 'codex-tool': 7, 'agent-boundary':8 };

/**
 * Assemble a display-only timeline. A cursor binds the complete bounded result
 * set so changes during paging require a refresh instead of shifting rows.
 * Agent turns have no Parallax session link and remain workspace observations.
 */
export async function readUnifiedBlackBoxPage(request: UnifiedBlackBoxRequest): Promise<UnifiedBlackBoxPage> {
  const { history, verification, tasks, terminals, debug, codexTools, diagnostics, agents, sessionId, isPathVisible, cursor } = request;
  const limit = request.limit ?? 100;
  const check = (): void => { if (request.isCancelled?.()) throw new Error('Timeline request cancelled'); };
  if (!/^[\w-]{1,128}$/.test(sessionId) || !Number.isSafeInteger(limit) || limit < 1 || limit > UNIFIED_BLACK_BOX_MAX_PAGE ||
      cursor && (!/^[a-f0-9]{64}$/.test(cursor.fingerprint) || !Number.isSafeInteger(cursor.offset) || cursor.offset < 1)) {
    throw new Error('Invalid timeline request');
  }
  for (const source of [verification, tasks, diagnostics, agents, ...(terminals ? [terminals] : []), ...(debug ? [debug] : []), ...(codexTools ? [codexTools] : []), ...(request.agentBoundaries?[request.agentBoundaries]:[])]) {
    if (source.workspaceId !== history.workspaceId) throw new Error('Timeline sources belong to different workspaces');
  }
  check();
  const session = await history.getSession(sessionId);
  check();
  if (!session || session.workspaceId !== history.workspaceId || session.id !== sessionId) throw new Error('Timeline session is unavailable');

  const rows: UnifiedBlackBoxRow[] = [];
  const unavailable: UnifiedBlackBoxSource[] = [];
  let incomplete = false;
  const collect = async (source: UnifiedBlackBoxSource, read: () => Promise<UnifiedBlackBoxRow[]>): Promise<void> => {
    check();
    try { const items = await read(); check(); rows.push(...items); }
    catch { check(); unavailable.push(source); }
  };
  await collect('history', async () => {
    const events = [];
    let before = Number.MAX_SAFE_INTEGER;
    while (events.length <= UNIFIED_BLACK_BOX_MAX_HISTORY) {
      check();
      const count = Math.min(1000, UNIFIED_BLACK_BOX_MAX_HISTORY + 1 - events.length);
      const page = await history.eventPage(sessionId, before, count);
      if (page.length > count) throw new Error('Invalid history page');
      let previous = -1;
      for (const event of page) {
        if (event.workspaceId !== history.workspaceId || event.sessionId !== sessionId ||
            !/^[\w-]{1,128}$/.test(event.id) || !Number.isSafeInteger(event.timestamp) || event.timestamp < 0 ||
            event.timestamp > 8_640_000_000_000_000 || (event.path?.length ?? 0) > 4096 || (event.oldPath?.length ?? 0) > 4096 ||
            !Number.isSafeInteger(event.sequence) || event.sequence < 0 || event.sequence >= before || event.sequence <= previous) {
          throw new Error('Invalid history order');
        }
        previous = event.sequence;
      }
      events.push(...page.slice().reverse());
      if (!page.length || page.length < count || page[0]!.sequence === 0) break;
      before = page[0]!.sequence;
    }
    if (events.length > UNIFIED_BLACK_BOX_MAX_HISTORY) { incomplete = true; events.length = UNIFIED_BLACK_BOX_MAX_HISTORY; }
    // Retention and missing records may leave a gap even when the scan cap
    // was not reached. Excluded records still count toward this check.
    if (events.length && events[events.length - 1]!.sequence > 1) incomplete = true;
    for (let index = 1; index < events.length; index++) {
      if (events[index - 1]!.sequence - events[index]!.sequence !== 1) incomplete = true;
    }
    return events.filter(event => (!event.path || isPathVisible(event.path)) && (!event.oldPath || isPathVisible(event.oldPath)))
      .map(event => ({ kind: 'history' as const, scope: 'session' as const, id: `history:${event.sequence}:${event.id}`,
        timestamp: event.timestamp, sequence: event.sequence, eventKind: event.kind,
        ...(request.attribution ? { attribution: attributeMutation(event,request.attribution) } : {}),
        ...(event.path ? { path: event.path } : {}), ...(event.oldPath ? { oldPath: event.oldPath } : {}) }));
  });
  await collect('verification', async () => {
    const [runs, links] = await Promise.all([verification.runs(), verification.historyLinks()]);
    const byRun = new Map(links.filter(link => link.workspaceId === history.workspaceId && link.sessionId === sessionId)
      .sort((a, b) => (a.phase === 'after' ? 1 : 0) - (b.phase === 'after' ? 1 : 0)).map(link => [link.runId, link]));
    return runs.filter(run => run.workspaceId === history.workspaceId && run.sessionId === sessionId)
      .map(run => {
        const link = byRun.get(run.runId);
        return { kind: 'verification' as const, scope: 'session' as const, id: `verification:${run.runId}`,
          timestamp: run.startedAt, runId: run.runId, profileId: run.profileId, status: run.status, result: run.result,
          ...(link ? { sequence: link.sequence, phase: link.phase } : {}) };
      });
  });
  await collect('tasks', async () => (await tasks.runs())
    .filter(run => run.workspaceId === history.workspaceId && run.sessionId === sessionId)
    .map(run => ({ kind: 'task' as const, scope: 'session' as const, id: `task:${run.runId}`, timestamp: run.startedAt,
      runId: run.runId, category: run.taskCategory, outcome: run.outcome, ...(run.endedAt !== undefined ? { endedAt: run.endedAt } : {}) })));
  if (terminals) await collect('terminals', async () => (await terminals.runs())
    .filter(run => run.workspaceId === history.workspaceId && run.sessionId === sessionId)
    .map(run => ({ kind: 'terminal' as const, scope: 'session' as const, id: `terminal:${run.runId}`,
      timestamp: run.startedAt, runId: run.runId, outcome: run.outcome,
      ...(run.endedAt !== undefined ? { endedAt: run.endedAt } : {}), ...(run.exitCode !== undefined ? { exitCode: run.exitCode } : {}) })));
  if (debug) await collect('debug', async () => (await debug.observations())
    .filter(item => item.workspaceId === history.workspaceId && item.sessionId === sessionId)
    .map(item => ({ kind: 'debug' as const, scope: 'session' as const, id: `debug:${item.observationId}`,
      timestamp: item.observedAt, runId: item.runId, phase: item.phase })));
  await collect('diagnostics', async () => (await diagnostics.observations())
    .filter(item => item.workspaceId === history.workspaceId && item.sessionId === sessionId)
    .map(item => {
      if (item.truncated) incomplete = true;
      return { kind: 'diagnostic' as const, scope: 'session' as const, id: `diagnostic:${item.observationId}`,
        timestamp: item.observedAt, observationId: item.observationId, diagnostics: { ...item.diagnostics },
        sampledUris: item.sampledUris, truncated: item.truncated };
    }));
  if (codexTools) await collect('codex-tools', async () => (await codexTools.observations())
    .filter(item => item.workspaceId === history.workspaceId && item.observedAt >= session.startedAt &&
      (session.endedAt === undefined || item.observedAt <= session.endedAt))
    .map(item => ({ kind: 'codex-tool' as const, scope: 'workspace' as const, id: `codex-tool:${item.observationId}`,
      timestamp: item.observedAt, category: item.category })));
  await collect('agents', async () => (await agents.turns())
    .filter(turn => turn.startedAt >= session.startedAt && (session.endedAt === undefined || turn.startedAt <= session.endedAt))
    .map(turn => ({ kind: 'agent' as const, scope: 'workspace' as const, id: `agent:${turn.providerSessionKey}:${turn.turnKey}`,
      timestamp: turn.startedAt, turnKey: turn.turnKey, state: turn.state, ...(turn.endedAt !== undefined ? { endedAt: turn.endedAt } : {}) })));
  if(request.agentBoundaries)await collect('agent-boundaries',async()=>{
    const result=await request.agentBoundaries!.observations();
    if(result.incomplete)unavailable.push('agent-boundaries');
    return result.items.filter(item=>item.observedAt>=session.startedAt&&(session.endedAt===undefined||item.observedAt<=session.endedAt))
     .map(item=>({kind:'agent-boundary' as const,scope:'workspace' as const,id:'agent-boundary:'+item.provider+':'+item.observationId,
       timestamp:item.observedAt,provider:item.provider,boundary:item.kind}));
  });
  check();
  rows.sort((a, b) => b.timestamp - a.timestamp || kindOrder[a.kind] - kindOrder[b.kind] ||
    (a.kind === 'history' && b.kind === 'history' ? b.sequence - a.sequence : 0) || compareText(a.id, b.id));
  // Source failures are listed in a fixed order for stable cursor fingerprints.
  const fingerprint = createHash('sha256').update(JSON.stringify([history.workspaceId, sessionId, rows, incomplete, unavailable])).digest('hex');
  if (cursor && (cursor.fingerprint !== fingerprint || cursor.offset >= rows.length)) throw new Error('Timeline changed; refresh before paging');
  const offset = cursor?.offset ?? 0, end = Math.min(offset + limit, rows.length);
  return { rows: rows.slice(offset, end), ...(end < rows.length ? { next: { fingerprint, offset: end } } : {}),
    incomplete: incomplete || unavailable.length > 0, unavailable };
}
