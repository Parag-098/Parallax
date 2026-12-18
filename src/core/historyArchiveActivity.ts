import { DebugObservation, validateDebugObservation } from './debugActivity';
import { TerminalActivityEntry, summarizeTerminalActivity, validateTerminalActivityEntry } from './terminalActivity';

type SessionBounds={session:{startedAt:number;endedAt?:number}};

/** Index only activity whose start belongs to a recorded session. */
export function archiveActivityIndex(terminals:readonly TerminalActivityEntry[],debug:readonly DebugObservation[],
 sessions:ReadonlyMap<string,SessionBounds>,workspaceId:string){
 const inSession=(id:string,time:number)=>{const session=sessions.get(id)?.session;
  return !!session&&time>=session.startedAt&&(session.endedAt===undefined||time<=session.endedAt);};
 for(const row of terminals){validateTerminalActivityEntry(row);if(row.workspaceId!==workspaceId)throw new Error('Foreign terminal activity');}
 const terminalRuns=new Map(summarizeTerminalActivity(terminals).filter(run=>run.endedAt!==undefined&&
  inSession(run.sessionId,run.startedAt)).map(run=>[run.runId,run]));
 const starts=new Map<string,DebugObservation>(),ends=new Set<string>(),observations=new Map<string,DebugObservation>();
 for(const row of debug){
  validateDebugObservation(row);
  if(row.workspaceId!==workspaceId||observations.has(row.observationId))throw new Error('Duplicate or foreign debug activity');
  observations.set(row.observationId,row);
  if(row.phase==='started'){
   if(starts.has(row.runId))throw new Error('Duplicate debug start');
   starts.set(row.runId,row);
  }else{
   const start=starts.get(row.runId);
   if(!start||ends.has(row.runId)||start.sessionId!==row.sessionId||start.observedAt>row.observedAt)
    throw new Error('Unmatched debug termination');
   ends.add(row.runId);
  }
 }
 const debugLinks=new Map([...observations].filter(([,row])=>{
  const start=starts.get(row.runId);return !!start&&inSession(start.sessionId,start.observedAt);
 }));
 return {terminalRuns,debugLinks,starts};
}
