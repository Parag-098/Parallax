import * as React from 'react';
import type { UnifiedBlackBoxCursor, UnifiedBlackBoxPage, UnifiedBlackBoxRow, RegressionInvestigation, ExperimentViewResult } from '../core/workflowViewTypes';
import { describeMutationAttribution } from '../core/mutationAttributionView';

interface Props {
 sessionId:string;
 investigation?:RegressionInvestigation;
 send:(message:unknown)=>void;
}

function description(row:UnifiedBlackBoxRow):string{
 switch(row.kind){
  case 'history':return `${row.eventKind}${row.path?' · '+row.path:''}`;
  case 'verification':return `${row.profileId} · ${row.status.replace(/-/g,' ')}`;
  case 'task':return `${row.category} · ${row.outcome}`;
  case 'terminal':return `Shell execution · ${row.outcome}`;
  case 'debug':return `Debug session · ${row.phase}`;
  case 'codex-tool':return `Codex tool observation · ${row.category}`;
  case 'agent-boundary':return `${row.provider} · ${row.boundary.replace('-', ' ')}`;
  case 'diagnostic':return `${row.diagnostics.error} errors · ${row.diagnostics.warning} warnings`;
  case 'agent':return `Agent turn · ${row.state}`;
 }
}

export function UnifiedActivity({sessionId,investigation,send}:Props):React.JSX.Element|null{
 const [page,setPage]=React.useState<UnifiedBlackBoxPage>();
 const [loading,setLoading]=React.useState(false),[error,setError]=React.useState<string>();
 const [previous,setPrevious]=React.useState<(UnifiedBlackBoxCursor|undefined)[]>([]);
 const [experiment,setExperiment]=React.useState<ExperimentViewResult>();
 const [unitLabels,setUnitLabels]=React.useState<string[]>([]);
 const cursor=React.useRef<UnifiedBlackBoxCursor|undefined>(undefined),request=React.useRef(0);
 const load=(next?:UnifiedBlackBoxCursor):void=>{
  setLoading(true);setError(undefined);cursor.current=next;
  send({type:'load-unified',sessionId,requestId:++request.current,...(next?{cursor:next}:{})});
 };
 React.useEffect(()=>{
  const receive=(event:MessageEvent<unknown>):void=>{
   if(!event.data||typeof event.data!=='object')return;
   const message=event.data as Record<string,unknown>;
   if(message.type==='unified-reset'&&message.sessionId===sessionId){
    request.current++;cursor.current=undefined;setPage(undefined);setPrevious([]);setLoading(false);setError(undefined);return;
   }
   if(message.sessionId!==sessionId||message.requestId!==request.current)return;
   if(message.type==='unified-error'){setLoading(false);setError(typeof message.message==='string'?message.message:'Activity is unavailable');}
   if(message.type==='unified-page'&&message.page&&typeof message.page==='object'){
    const value=message.page as UnifiedBlackBoxPage;
    if(!Array.isArray(value.rows)||value.rows.length>100||!Array.isArray(value.unavailable)||
      value.rows.some(row=>!row||!Number.isSafeInteger(row.timestamp)||row.timestamp<0||row.timestamp>8_640_000_000_000_000)){
     setLoading(false);setError('Activity response is invalid');return;
    }
    setPage(value);setLoading(false);
   }
  };
  window.addEventListener('message',receive);return()=>window.removeEventListener('message',receive);
 },[sessionId]);
 React.useEffect(()=>{
  setExperiment(undefined);
  const receive=(event:MessageEvent<unknown>):void=>{
   if(!event.data||typeof event.data!=='object')return;
   const message=event.data as Record<string,unknown>;
   if(message.type==='unified-reset'&&message.sessionId===sessionId){setExperiment(undefined);setUnitLabels([]);return;}
   if(message.type==='regression-experiment-reset'&&message.sessionId===sessionId&&message.fingerprint===investigation?.fingerprint){setExperiment(undefined);setUnitLabels([]);return;}
   if(message.type==='regression-experiment'&&message.sessionId===sessionId&&message.fingerprint===investigation?.fingerprint&&
    message.result&&typeof message.result==='object'){
    setExperiment(message.result as ExperimentViewResult);
    setUnitLabels(Array.isArray(message.unitLabels)&&message.unitLabels.length<=128?message.unitLabels.filter((label):label is string=>typeof label==='string'&&label.length<=4200):[]);
   }
  };
  window.addEventListener('message',receive);return()=>window.removeEventListener('message',receive);
 },[sessionId,investigation?.fingerprint]);
 if(!sessionId)return null;
 return <div className="activity-workflows">
  {investigation&&investigation.sessionId===sessionId&&<section className="activity-card" aria-label="Regression investigation">
   <h2>Regression investigation</h2>
   <p>{investigation.profileId} · passing #{investigation.passingSequence} to failing #{investigation.failingSequence}</p>
   <p>These are observed file differences. Verification links use the same profile ID. Changes have not been established as causes.</p>
   {investigation.profileMatch!=='same'&&<p role="status">{investigation.profileMatch==='different'?'The verification configuration changed between runs.':'The verification configuration could not be compared.'} Review the profiles before recovering files.</p>}
   {investigation.excludedChanges>0&&<p>{investigation.excludedChanges} excluded change(s) omitted.</p>}
   <ul className="activity-list">{investigation.changes.map(change=><li key={change.id}>
    <span>{change.kind} · {change.path}</span>
    {change.attribution&&<small>{describeMutationAttribution(change.attribution)}</small>}
    {change.beforeHash&&<button className="secondary-button" onClick={()=>send({type:'open-history',sessionId,sequence:investigation.passingSequence,path:change.path})}>Passing</button>}
    {change.afterHash&&<button className="secondary-button" onClick={()=>send({type:'open-history',sessionId,sequence:investigation.failingSequence,path:change.path})}>Failing</button>}
    {/\.(ts|tsx|js|jsx)$/i.test(change.path)&&<button className="secondary-button" onClick={()=>send({type:'analyze-regression-impact',sessionId,fingerprint:investigation.fingerprint,changeId:change.id})}>Impact</button>}
   </li>)}</ul>
   {!!investigation.changes.length&&<button className="secondary-button" onClick={()=>send({type:'review-regression-recovery',sessionId,fingerprint:investigation.fingerprint})}>Review selective recovery</button>}
   <button className="secondary-button" onClick={()=>send({type:'explain-regression',sessionId,fingerprint:investigation.fingerprint})}>Explain evidence with local AI</button>
   {investigation.profileMatch==='same'&&investigation.changes.length>0&&investigation.changes.length<=128&&investigation.excludedChanges===0&&
    <button className="secondary-button" onClick={()=>send({type:'run-regression-experiment',sessionId,fingerprint:investigation.fingerprint})}>Run isolated experiment</button>}
   {experiment&&<div role="status"><p>{experiment.status==='one-minimal'?'A repeatable set of changes reproduced the full candidate’s failure signature.':'Experiment inconclusive.'} {experiment.observations.length} executions observed. {experiment.reason?`Reason · ${experiment.reason}.`:''}</p>
    {experiment.status==='one-minimal'&&<ul>{unitLabels.map((label,index)=><li key={index}>{label}</li>)}</ul>}
    {experiment.cleanup!=='complete'&&<p>Cleanup is {experiment.cleanup}. Inspect the notification before running another experiment.</p>}
    <p>Results apply to the selected test and observed failure category in the isolated environment. Workspace test code can influence or falsify outcomes. Review the proposed changes before applying recovery.</p>
    {experiment.status==='one-minimal'&&experiment.cleanup==='complete'&&<button className="secondary-button" onClick={()=>send({type:'review-experimental-recovery',sessionId,fingerprint:investigation.fingerprint})}>Review experimentally supported recovery</button>}
   </div>}
  </section>}
  <details className="activity-card" onToggle={event=>{if(event.currentTarget.open&&!page&&!loading&&!error)load();}}>
   <summary>Development activity</summary>
   <p>Recorded events and observations in time order. Timing alone does not establish causation.</p>
   <div className="activity-controls">
    <button className="secondary-button" disabled={loading} onClick={()=>{setPrevious([]);load();}}>Refresh activity</button>
    <button className="secondary-button" disabled={loading||!previous.length} onClick={()=>{
     const prior=previous.at(-1);setPrevious(p=>p.slice(0,-1));load(prior);
    }}>Previous</button>
    <button className="secondary-button" disabled={loading||!page?.next} onClick={()=>{
     if(!page?.next)return;const prior=cursor.current;setPrevious(p=>[...p,prior]);load(page.next);
    }}>Next</button>
   </div>
   {loading&&<p role="status">Loading activity…</p>}
   {error&&<p role="status">{error}. Refresh to try again.</p>}
   {page?.incomplete&&<p role="status">Some activity is unavailable or outside the history limit. {page.unavailable.join(', ')}</p>}
   {page&&!page.rows.length&&<p>No observations are available for this session.</p>}
   <ul className="activity-list">{page?.rows.map(row=><li key={row.id}>
    <time dateTime={new Date(row.timestamp).toISOString()}>{new Date(row.timestamp).toLocaleString()}</time>
    <span>{description(row)}{row.scope==='workspace'?' · workspace observation':''}</span>
    {row.kind==='history'&&row.attribution&&<small>{describeMutationAttribution(row.attribution)}</small>}
    {row.kind==='history'&&row.path&&<button className="secondary-button" onClick={()=>send({type:'open-history',sessionId,sequence:row.sequence,path:row.path})}>Open</button>}
    {row.kind==='verification'&&row.status==='failed'&&<button className="secondary-button" onClick={()=>send({type:'investigate-run',sessionId,runId:row.runId})}>Investigate</button>}
   </li>)}</ul>
  </details>
 </div>;
}
