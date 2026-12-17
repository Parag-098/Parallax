import * as React from 'react';
import type { WorkspaceOverview as Overview } from '../core/workflowViewTypes';

const stateLabels:Record<Overview['state'],string>={
 'matches-passing':'Matches the latest passing endpoint',
 changed:'Changed since the latest passing endpoint',
 inconclusive:'Current state is inconclusive',
 'no-passing-run':'No complete passing endpoint recorded',
};
export function WorkspaceOverview({sessionId,recording,send}:{sessionId:string;recording:boolean;send:(message:unknown)=>void}):React.JSX.Element{
 const [overview,setOverview]=React.useState<Overview>(),[error,setError]=React.useState<string>(),[loading,setLoading]=React.useState(false);
 const request=React.useRef(0),inFlight=React.useRef(false);
 const load=()=>{if(inFlight.current)return;inFlight.current=true;setLoading(true);setError(undefined);send({type:'load-overview',sessionId,requestId:++request.current});};
 React.useLayoutEffect(()=>{
  const receive=(event:MessageEvent<unknown>)=>{
   if(!event.data||typeof event.data!=='object')return;
   const message=event.data as Record<string,unknown>;
   if(message.sessionId!==sessionId||message.requestId!==request.current)return;
   if(message.type==='overview-error'){inFlight.current=false;setLoading(false);setError('Workspace overview is unavailable.');}
   if(message.type==='workspace-overview'){
    const value=message.overview as Overview|undefined;
    if(!value||!value.storage||!Number.isSafeInteger(value.storage.bytes)||value.storage.bytes<0||typeof value.storage.incomplete!=='boolean'||
      !Object.hasOwn(stateLabels,value.state)||!Number.isSafeInteger(value.recentFailures)||value.recentFailures<0||
      value.latestVerification&&(typeof value.latestVerification.profileId!=='string'||typeof value.latestVerification.status!=='string')||
      value.lastPassing&&(typeof value.lastPassing.profileId!=='string'||!Number.isSafeInteger(value.lastPassing.startedAt)||
       value.lastPassing.startedAt<0||value.lastPassing.startedAt>8_640_000_000_000_000)){
     inFlight.current=false;setLoading(false);setError('Invalid workspace overview.');return;
    }
    inFlight.current=false;setOverview(value);setLoading(false);
   }
  };
  window.addEventListener('message',receive);return()=>window.removeEventListener('message',receive);
 },[sessionId]);
 const action=(name:string)=>send({type:'overview-action',action:name});
 return <details className="workspace-overview" onToggle={event=>{if(event.currentTarget.open&&!overview&&!loading&&!error)load();}}>
  <summary>Workspace overview</summary>
  <p>Recording · {recording?'active':'paused'}</p>
  <div className="activity-controls">
   <button className="secondary-button" disabled={loading} onClick={load}>Refresh overview</button>
   <button className="secondary-button" onClick={()=>action('run-verification')}>Run verification</button>
   <button className="secondary-button" onClick={()=>action('create-checkpoint')}>Create checkpoint</button>
   <button className="secondary-button" onClick={()=>action('search-history')}>Search history</button>
   <button className="secondary-button" disabled={!sessionId} onClick={()=>action('dependency-graph')}>Explore dependencies</button>
   <button className="secondary-button" disabled={!sessionId} onClick={()=>action('summarize-session')}>Summarize session</button>
  </div>
  {loading&&<p role="status">Loading workspace overview…</p>}
  {error&&<p role="status">{error}</p>}
  {overview&&<dl>
   <div><dt>Workspace state</dt><dd>{stateLabels[overview.state]}</dd></div>
   {overview.lastPassing&&<div><dt>Last passing profile</dt><dd>{overview.lastPassing.profileId} · {new Date(overview.lastPassing.startedAt).toLocaleString()}</dd></div>}
   {overview.latestVerification&&<div><dt>Latest verification</dt><dd>{overview.latestVerification.profileId} · {overview.latestVerification.status.replace(/-/g,' ')}</dd></div>}
   <div><dt>Failures in latest 20 runs</dt><dd>{overview.recentFailures}</dd></div>
   <div><dt>Local history storage</dt><dd>{(overview.storage.bytes/1024/1024).toFixed(2)} MiB{overview.storage.incomplete?' · incomplete scan':''}</dd></div>
  </dl>}
 </details>;
}
