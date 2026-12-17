import { AgentActivityStore } from './agentActivity';
import { ClaudeSessionBoundaryStore } from './claudeSessionBoundaries';
import { CopilotSessionBoundaryStore } from './copilotSessionBoundaries';
import { CursorSessionBoundaryStore } from './cursorSessionBoundaries';
import { ClineTaskBoundaryStore } from './clineTaskBoundaries';
import { GenericAgentReportStore } from './genericAgentReports';
import { ManualAgentTaskStore } from './manualAgentTasks';
import { attributeMutation, prepareMutationAttribution } from './mutationAttribution';
import type { AttributionEvidence, MutationAttribution } from './mutationAttribution';
import type { HistoryStore } from './store';
import type { RegressionChange } from './workflowViewTypes';

/** Each optional source can fail independently. Missing evidence never becomes an author claim. */
export async function readMutationAttribution(history: HistoryStore, blackBoxDirectory: string): Promise<AttributionEvidence> {
  const id = history.workspaceId, root = history.storageDirectory;
  const [reports, codex, claude, copilot, cursor, cline, manual] = await Promise.allSettled([
    new GenericAgentReportStore(root,id).entries(),
    new AgentActivityStore(blackBoxDirectory,id).turns(),
    new ClaudeSessionBoundaryStore(blackBoxDirectory,id).entries(),
    new CopilotSessionBoundaryStore(root,id).entries(),
    new CursorSessionBoundaryStore(root,id).entries(),
    new ClineTaskBoundaryStore(root,id).entries(),
    new ManualAgentTaskStore(root,id).list()
  ]);
  return prepareMutationAttribution({
    reports:reports.status==='fulfilled'?reports.value:[],
    codex:codex.status==='fulfilled'?codex.value:[],
    claude:claude.status==='fulfilled'?claude.value:[],
    copilot:copilot.status==='fulfilled'?copilot.value:[],
    cursor:cursor.status==='fulfilled'?cursor.value:[],
    cline:cline.status==='fulfilled'?cline.value:[],
    manual:manual.status==='fulfilled'?manual.value:[],
    incomplete:[reports,codex,claude,copilot,cursor,cline,manual].some(result=>result.status==='rejected')
  });
}

/** Attach display evidence to the last matching recorded mutation in the investigated interval. */
export async function regressionMutationAttribution(history: HistoryStore, blackBoxDirectory: string,
  sessionId: string, before: number, after: number, changes: readonly RegressionChange[],
  visible: (path:string)=>boolean): Promise<Record<string,MutationAttribution>> {
  const evidence=await readMutationAttribution(history,blackBoxDirectory);
  const pending=new Map(changes.filter(c=>visible(c.path)).map(c=>[c.path,c]));
  const result:Record<string,MutationAttribution>={};
  let cursor=after+1, remaining=5000;
  while(cursor>before+1&&remaining>0&&pending.size){
    const page=await history.eventPage(sessionId,cursor,Math.min(1000,remaining));
    if(!page.length)break;
    for(let i=page.length-1;i>=0;i--){
      const event=page[i]!;
      if(event.sequence<=before||!event.path)continue;
      if(event.oldPath&&!visible(event.oldPath))continue;
      const change=pending.get(event.path);
      if(!change||!['create','modify','delete','rename','save'].includes(event.kind))continue;
      // A matching endpoint prevents attribution to an unrelated intermediate version.
      if(change.afterHash ? event.contentHash!==change.afterHash : event.kind!=='delete')continue;
      const attribution=attributeMutation(event,evidence);
      if(attribution){result[change.id]=attribution;pending.delete(event.path);}
    }
    const next=page[0]!.sequence;
    if(next>=cursor)break;
    cursor=next;remaining-=page.length;
  }
  return result;
}
