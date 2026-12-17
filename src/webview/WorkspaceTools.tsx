import * as React from 'react';

type Experiment = {
 id:string;name:string;phase:'before'|'after';status:'ready'|'archived'|'staging'|'deleting';createdAt:number;
 verification?:{profileId:string;status:string;durationMs?:number};
};
type Note = {id:string;text:string;createdAt:number;evidence:string;category:string};
type Tools = {experiments:Experiment[];notes:Note[];unavailableNotes:number;moreNotes:boolean};
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const timestamp=(value:unknown):value is number=>Number.isSafeInteger(value)&&Number(value)>=0&&Number(value)<=8_640_000_000_000_000;
const label=(value:unknown,max:number):value is string=>typeof value==='string'&&value.length>0&&value.length<=max;
function validTools(value:unknown):value is Tools{
 if(!value||typeof value!=='object')return false;
 const t=value as Tools;
 return Array.isArray(t.experiments)&&t.experiments.length<=8&&t.experiments.every(e=>e&&typeof e==='object'&&
  uuid.test(e.id)&&label(e.name,64)&&['before','after'].includes(e.phase)&&['ready','archived','staging','deleting'].includes(e.status)&&timestamp(e.createdAt)&&
  (e.verification===undefined||!!e.verification&&label(e.verification.profileId,128)&&label(e.verification.status,64)&&
   (e.verification.durationMs===undefined||timestamp(e.verification.durationMs))))&&
  Array.isArray(t.notes)&&t.notes.length<=30&&t.notes.every(n=>n&&typeof n==='object'&&uuid.test(n.id)&&label(n.text,1000)&&
   timestamp(n.createdAt)&&label(n.evidence,256)&&label(n.category,32))&&Number.isSafeInteger(t.unavailableNotes)&&t.unavailableNotes>=0&&typeof t.moreNotes==='boolean';
}

export function WorkspaceTools({sessionId,send}:{sessionId:string;send:(message:unknown)=>void}):React.JSX.Element{
 const [tools,setTools]=React.useState<Tools>(),[loading,setLoading]=React.useState(false),[error,setError]=React.useState(false);
 const request=React.useRef(0),pending=React.useRef(false),attempted=React.useRef(false),dirty=React.useRef(false);
 const load=()=>{
  if(!sessionId||pending.current)return;
  pending.current=true;attempted.current=true;setLoading(true);setError(false);
  send({type:'load-workspace-tools',sessionId,requestId:++request.current});
 };
 React.useLayoutEffect(()=>{
  const receive=(event:MessageEvent<unknown>)=>{
   if(!event.data||typeof event.data!=='object')return;
   const m=event.data as Record<string,unknown>;
   if(m.sessionId!==sessionId)return;
   if(m.type==='workspace-tools-changed'){dirty.current=true;if(!pending.current){dirty.current=false;load();}return;}
   if(m.requestId!==request.current||!pending.current)return;
   if(m.type!=='workspace-tools'&&m.type!=='workspace-tools-error')return;
   pending.current=false;setLoading(false);
   if(dirty.current){dirty.current=false;load();return;}
   if(m.type==='workspace-tools'&&validTools(m.tools)){setTools(m.tools);setError(false);}
   else{setTools(undefined);setError(true);}
  };
  window.addEventListener('message',receive);return()=>window.removeEventListener('message',receive);
 },[sessionId]);
 const action=(name:string,id?:string)=>send({type:'workspace-tool-action',sessionId,action:name,...(id?{id}:{})});
 const toggle=(event:React.SyntheticEvent<HTMLDetailsElement>)=>{if(event.currentTarget.open&&!attempted.current)load();};
 const refresh=<button className="secondary-button" disabled={!sessionId||loading} onClick={load}>Refresh</button>;
 const status=!sessionId?<p role="status">Select a history session to view workspace tools.</p>:
  loading?<p role="status">Loading workspace tools…</p>:error?<p role="status">Workspace tools are unavailable. Refresh to retry.</p>:null;
 return <>
  <details className="workspace-overview">
   <summary>Reproduction Bundles</summary>
   <p>Export selected recorded files or create a new workspace from a reviewed bundle.</p>
   <div className="activity-controls">
    <button className="secondary-button" disabled={!sessionId} onClick={()=>action('export-bundle')}>Export bundle</button>
    <button className="secondary-button" disabled={!sessionId} onClick={()=>action('import-bundle')}>Create workspace from bundle</button>
   </div>
  </details>
  <details className="workspace-overview">
   <summary>Manual Agent Tasks</summary>
   <p>Record user-reported task boundaries and compare the checkpoints around a task.</p>
   <div className="activity-controls">
    <button className="secondary-button" disabled={!sessionId} onClick={()=>action('start-agent-task')}>Start task</button>
    <button className="secondary-button" disabled={!sessionId} onClick={()=>action('review-agent-tasks')}>Review or finish tasks</button>
   </div>
  </details>
  <details className="workspace-overview" onToggle={toggle}>
   <summary>Experiment Lab</summary>
   <p>Manage local experiment copies and review changes before merging.</p>
   <div className="activity-controls">{refresh}<button className="secondary-button" disabled={!sessionId} onClick={()=>action('create-experiment')}>Create experiment</button></div>
   {status}
   {tools&&!tools.experiments.length&&<p>No managed experiments for this workspace.</p>}
   {tools&&<ul className="workspace-tool-list">{tools.experiments.map(e=><li key={e.id}>
    <strong>{e.name}</strong><span>{e.phase} · {e.status} · {new Date(e.createdAt).toLocaleString()}</span>
    <span>{e.verification?`Latest verification · ${e.verification.profileId} · ${e.verification.status}${e.verification.durationMs===undefined?'':` · ${(e.verification.durationMs/1000).toFixed(1)}s`}`:'No recorded verification'}</span>
    <button className="secondary-button" onClick={()=>action('manage-experiment',e.id)}>Manage {e.name}</button>
   </li>)}</ul>}
  </details>
  <details className="workspace-overview" onToggle={toggle}>
   <summary>Development Memory</summary>
   <p>Local notes linked to available recorded evidence.</p>
   <div className="activity-controls">{refresh}
    <button className="secondary-button" disabled={!sessionId} onClick={()=>action('add-note')}>Add evidence-linked note</button>
    <button className="secondary-button" disabled={!sessionId} onClick={()=>action('show-knowledge')}>Review automatic summary</button>
    <button className="secondary-button" disabled={!sessionId} onClick={()=>action('show-project-knowledge')}>Review project knowledge</button>
    <button className="secondary-button" disabled={!sessionId} onClick={()=>action('explain-memory')}>Explain memory with local AI</button>
    <button className="secondary-button" disabled={!sessionId} onClick={()=>action('manage-notes')}>Manage notes</button>
    <button className="secondary-button" disabled={!sessionId} onClick={()=>action('export-memory')}>Export memory</button>
    <button className="secondary-button" disabled={!sessionId} onClick={()=>action('prune-memory')}>Prune memory</button>
   </div>
   {status}
   {tools&&!tools.notes.length&&<p>No notes with available evidence to display.</p>}
   {tools&&<ul className="workspace-tool-list">{tools.notes.map(n=><li key={n.id}>
    <span>{n.text}</span><span>{n.category} · {n.evidence} · {new Date(n.createdAt).toLocaleString()}</span>
   </li>)}</ul>}
   {tools&&tools.unavailableNotes>0&&<p>{tools.unavailableNotes} unavailable or excluded notes omitted.</p>}
   {tools?.moreNotes&&<p>Showing the 30 newest notes. Use Manage notes to browse the rest.</p>}
  </details>
  <details className="workspace-overview">
   <summary>Code Intelligence</summary>
   <p>Explore recorded source and syntax-level dependencies.</p>
   <div className="activity-controls">
    <button className="secondary-button" disabled={!sessionId} onClick={()=>action('explain-architecture')}>Explain architecture with local AI</button>
    {([['Search historical content','search-content'],['Search symbols','search-symbol'],['Symbol history','symbol-history'],['Trace semantic history','semantic-history'],
      ['Analyze change impact','change-impact'],['Explore dependency graph','dependency-graph']] as const).map(([title,name])=>
      <button key={name} className="secondary-button" disabled={!sessionId} onClick={()=>action(name)}>{title}</button>)}
   </div>
  </details>
  <details className="workspace-overview">
   <summary>Settings and Privacy</summary>
   <p>Configure recording, exclusions, verification, storage and optional integrations in VS Code settings.</p>
   <button className="secondary-button" onClick={()=>send({type:'open-settings'})}>Open Parallax settings</button>
  </details>
 </>;
}
