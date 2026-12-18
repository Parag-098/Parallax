import type { EventKind } from './model';
import type { MutationAttribution } from './mutationAttributionView';

/** Data shared with the webview. This module has no runtime dependencies. */
export interface RegressionChange {
  id:string; path:string; kind:'added'|'removed'|'modified'; beforeHash?:string; afterHash?:string; attribution?:MutationAttribution;
}
export interface RegressionInvestigation {
  schemaVersion:1; fingerprint:string; sessionId:string; profileId:string;
  passingRunId:string; failingRunId:string; passingSequence:number; failingSequence:number;
  profileMatch:'same'|'different'|'unknown'; changes:RegressionChange[]; excludedChanges:number;
}
export interface UnifiedBlackBoxCursor { fingerprint:string; offset:number; }
export type UnifiedBlackBoxSource = 'history'|'verification'|'tasks'|'terminals'|'debug'|'codex-tools'|'diagnostics'|'agents'|'agent-boundaries';
export interface AgentBoundaryObservation {
  observationId:string; provider:'Claude Code'|'Copilot CLI'|'Cline'|'Cursor'|'Grok Build Terminal'; kind:string; observedAt:number;
}
interface RowBase { id:string; timestamp:number; scope:'session'|'workspace'; }
export type UnifiedBlackBoxRow =
  | (RowBase & { kind:'history'; scope:'session'; sequence:number; eventKind:EventKind; path?:string; oldPath?:string; attribution?:MutationAttribution })
  | (RowBase & { kind:'verification'; scope:'session'; runId:string; profileId:string; status:'passed-same-endpoints'|'failed'|'stale'|'inconclusive'; result:string; sequence?:number; phase?:'before'|'after' })
  | (RowBase & { kind:'task'; scope:'session'; runId:string; category:string; outcome:'passed'|'failed'|'cancelled'|'unknown'|'incomplete'; endedAt?:number })
  | (RowBase & { kind:'terminal'; scope:'session'; runId:string; outcome:'passed'|'failed'|'unknown'|'incomplete'; endedAt?:number; exitCode?:number })
  | (RowBase & { kind:'debug'; scope:'session'; runId:string; phase:'started'|'terminated' })
  | (RowBase & { kind:'codex-tool'; scope:'workspace'; category:'shell'|'edit'|'mcp'|'other' })
  | (RowBase & { kind:'agent-boundary'; scope:'workspace'; provider:AgentBoundaryObservation['provider']; boundary:string })
  | (RowBase & { kind:'diagnostic'; scope:'session'; observationId:string; diagnostics:{error:number;warning:number;information:number;hint:number}; sampledUris:number; truncated:boolean })
  | (RowBase & { kind:'agent'; scope:'workspace'; turnKey:string; state:'open'|'stopped'|'interrupted'|'incomplete'; endedAt?:number });
export interface UnifiedBlackBoxPage {
  rows:UnifiedBlackBoxRow[]; next?:UnifiedBlackBoxCursor; incomplete:boolean; unavailable:UnifiedBlackBoxSource[];
}
export interface ExperimentViewResult {
  status:'one-minimal'|'inconclusive'; units:readonly string[]; reason?:string;
  observations:readonly {units:readonly string[];outcome:string}[];
  cleanup:'complete'|'unknown'|'incomplete'; cleanupPath?:string;
}
export interface WorkspaceOverview {
 storage:{bytes:number;entries:number;incomplete:boolean};
 state:'matches-passing'|'changed'|'inconclusive'|'no-passing-run';
 latestVerification?:{runId:string;profileId:string;status:string};
 lastPassing?:{profileId:string;startedAt:number};
 recentFailures:number;
}
