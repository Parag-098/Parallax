import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as path from 'path';
import { isWebviewMessage } from '../src/core/protocol';
import { JSDOM } from 'jsdom';

describe('Parallax webview interaction',()=>{
 it('browses checkpoints from a keyboard-focusable control and opens only a matching session response',async()=>{
  const dom=new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>',{url:'vscode-webview://test/',runScripts:'outside-only',pretendToBeVisual:true});
  const {window}=dom,messages:Record<string,unknown>[]=[];
  Object.assign(window,{acquireVsCodeApi:()=>({postMessage:(message:Record<string,unknown>)=>messages.push(message)})});
  const send=(data:unknown)=>window.dispatchEvent(new window.MessageEvent('message',{data}));
  const wait=async(predicate:()=>boolean)=>{const deadline=Date.now()+3000;while(Date.now()<deadline){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,10));}throw new Error('Timed out waiting for checkpoint browser');};
  try{
   window.eval(await fs.readFile(path.join(process.cwd(),'media','main.js'),'utf8'));
   await wait(()=>messages.some(message=>message.type==='refresh'));
   send({type:'history',events:[],sessions:[{id:'s1',startedAt:1}],checkpoints:[],viewedSessionId:'s1',recording:false});
   await wait(()=>!![...window.document.querySelectorAll('button')].find(button=>button.textContent==='Browse all checkpoints'));
   const button=[...window.document.querySelectorAll('button')].find(button=>button.textContent==='Browse all checkpoints')!;
   assert.ok(button.tabIndex>=0);button.focus();assert.equal(window.document.activeElement,button);
   // JSDOM does not synthesize the native button click for Enter.
   button.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));button.click();
   const request=messages.find(message=>message.type==='browse-checkpoints');
   assert.ok(request);assert.equal(request.sessionId,'s1');assert.equal(isWebviewMessage(request),true);
   assert.equal(isWebviewMessage({...request,sessionId:'../escape'}),false);
   send({type:'browse-checkpoint-selected',sessionId:'other',checkpointId:'cp-old'});
   send({type:'browse-checkpoint-selected',sessionId:'s1',checkpointId:'../escape'});
   await new Promise(resolve=>setTimeout(resolve,30));
   assert.equal(messages.some(message=>message.type==='open-checkpoint'),false);
   send({type:'browse-checkpoint-selected',sessionId:'s1',checkpointId:'cp-old'});
   await wait(()=>messages.some(message=>message.type==='open-checkpoint'&&message.checkpointId==='cp-old'));
   assert.equal(isWebviewMessage(messages.find(message=>message.type==='open-checkpoint')),true);
  }finally{window.close();}
 });
 it('shows causal hunk labels and limitations only for the matching investigation',async()=>{
  const dom=new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>',{url:'vscode-webview://test/',runScripts:'outside-only',pretendToBeVisual:true}),messages:Record<string,unknown>[]=[];
  Object.assign(dom.window,{acquireVsCodeApi:()=>({postMessage:(message:Record<string,unknown>)=>messages.push(message)})});
  const {window}=dom,script=await fs.readFile(path.join(process.cwd(),'media','main.js'),'utf8');window.eval(script);
  const send=(data:Record<string,unknown>):void=>{window.dispatchEvent(new window.MessageEvent('message',{data}));};
  const wait=async(predicate:()=>boolean):Promise<void>=>{const until=Date.now()+3000;while(Date.now()<until){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,10));}throw new Error('Timed out waiting for causal experiment rendering');};
  try{
   await wait(()=>messages.some(message=>message.type==='refresh'));
   send({type:'history',events:[],hasMore:false,sessions:[{id:'s1',startedAt:1000}],checkpoints:[],viewedSessionId:'s1',recording:false});
   const investigation={schemaVersion:1,fingerprint:'investigation-1',sessionId:'s1',profileId:'tests',passingRunId:'pass',failingRunId:'fail',passingSequence:1,failingSequence:2,profileMatch:'same',changes:[{id:'change-1',kind:'modify',path:'src/a.ts',beforeHash:'a'.repeat(64),afterHash:'b'.repeat(64)}],excludedChanges:0};
   send({type:'regression-state',sessionId:'s1',investigation});
   await wait(()=>window.document.querySelector('[aria-label="Regression investigation"]')!==null);
   const panel=window.document.querySelector('[aria-label="Regression investigation"]')!;
   const result={status:'one-minimal',units:['hunk-1','hunk-2'],observations:[{units:['hunk-1'],outcome:'failed'}],cleanup:'complete'};
   send({type:'regression-experiment',sessionId:'s1',fingerprint:'stale',result,unitLabels:['stale hunk']});
   await new Promise(resolve=>setTimeout(resolve,30));assert.doesNotMatch(panel.textContent??'',/stale hunk/);
   send({type:'regression-experiment',sessionId:'s1',fingerprint:'investigation-1',result,unitLabels:['src/a.ts · hunk 1','src/a.ts · hunk 2']});
   await wait(()=>panel.textContent?.includes('src/a.ts · hunk 2')===true);
   assert.match(panel.textContent??'',/Workspace test code can influence or falsify outcomes/);
   const review=[...panel.querySelectorAll('button')].find(button=>button.textContent==='Review experimentally supported recovery');assert.ok(review);
   review.dispatchEvent(new window.MouseEvent('click',{bubbles:true}));
   assert.ok(messages.some(message=>message.type==='review-experimental-recovery'&&message.sessionId==='s1'&&message.fingerprint==='investigation-1'));
   send({type:'regression-experiment-reset',sessionId:'s1',fingerprint:'investigation-1'});
   await wait(()=>!panel.textContent?.includes('src/a.ts · hunk 2'));
  }finally{dom.window.close();}
 });
 it('keeps the selected timeline position when a requested search sequence is unavailable',async()=>{
  const dom=new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>',{url:'vscode-webview://test/',runScripts:'outside-only',pretendToBeVisual:true}),messages:Record<string,unknown>[]=[];Object.assign(dom.window,{acquireVsCodeApi:()=>({postMessage:(message:Record<string,unknown>)=>messages.push(message)})});
  const {window}=dom,script=await fs.readFile(path.join(process.cwd(),'media','main.js'),'utf8');window.eval(script);
  const send=(data:Record<string,unknown>):void=>{window.dispatchEvent(new window.MessageEvent('message',{data}));},wait=async(predicate:()=>boolean):Promise<void>=>{const until=Date.now()+3000;while(Date.now()<until){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,10));}throw new Error('Timed out waiting for history focus handling');};
  try{
   const zero={id:'event-zero',sequence:0,timestamp:500,kind:'session-start'},one={id:'event-one',sequence:1,timestamp:1000,kind:'create',path:'src/a.ts'};await wait(()=>messages.some(message=>message.type==='refresh'));send({type:'history',events:[zero,one],hasMore:false,sessions:[{id:'s1',startedAt:1000}],checkpoints:[],viewedSessionId:'s1',recording:false});await wait(()=>window.document.getElementById('event-event-one')!==null);
   send({type:'history-focus',sessionId:'s1',sequence:0,requireTarget:true,events:[zero],hasMore:false});await wait(()=>window.document.querySelector('.event-row.selected')?.id==='event-event-zero');
   send({type:'history-focus',sessionId:'s1',sequence:1,requireTarget:true,events:[one],hasMore:false});await wait(()=>window.document.querySelector('.event-row.selected')?.id==='event-event-one');
   send({type:'history-focus',sessionId:'s1',sequence:99,requireTarget:true,events:[{id:'event-other',sequence:2,timestamp:2000,kind:'modify',path:'src/b.ts'}],hasMore:false});await wait(()=>window.document.querySelector('.notice')?.textContent?.includes('History position #99 is no longer available.')===true);assert.strictEqual(window.document.querySelector('.event-row.selected')?.id,'event-event-one');assert.strictEqual(window.document.getElementById('event-other'),null);
  }finally{dom.window.close();}
 });

 it('filters session-linked task observations and navigates without claiming causation',async()=>{
  const dom=new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>',{url:'vscode-webview://test/',runScripts:'outside-only',pretendToBeVisual:true}),messages:Record<string,unknown>[]=[];Object.assign(dom.window,{acquireVsCodeApi:()=>({postMessage:(message:Record<string,unknown>)=>messages.push(message)})});const {window}=dom,script=await fs.readFile(path.join(process.cwd(),'media','main.js'),'utf8');window.eval(script);
  const send=(data:Record<string,unknown>):void=>{window.dispatchEvent(new window.MessageEvent('message',{data}));},wait=async(predicate:()=>boolean):Promise<void>=>{const until=Date.now()+3000;while(Date.now()<until){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,10));}throw new Error('Timed out waiting for task activity rendering');};
  try{
   await wait(()=>messages.some(message=>message.type==='refresh'));
   const events=[{id:'task-observed-file',sequence:1,timestamp:1500,kind:'modify',path:'src/main.ts'},{id:'task-outside-window',sequence:2,timestamp:5000,kind:'git-commit',metadata:{commit:'abcdef123456'}}],tasks=[{runId:'00000000-0000-4000-8000-000000000001',sessionId:'s1',taskCategory:'npm',startedAt:1000,endedAt:2000,durationMs:1000,outcome:'failed',exitCode:1},{runId:'00000000-0000-4000-8000-000000000002',sessionId:'s1',taskCategory:'typescript',startedAt:2500,outcome:'incomplete'},{runId:'00000000-0000-4000-8000-000000000003',sessionId:'other-session',taskCategory:'gulp',startedAt:1000,endedAt:2000,durationMs:1000,outcome:'passed',exitCode:0},{runId:'00000000-0000-4000-8000-000000000004',sessionId:'s1',taskCategory:'npm',startedAt:8640000000000001,outcome:'incomplete'}];
   send({type:'history',taskActivitySchemaVersion:1,events,taskActivities:tasks,taskActivitiesTruncated:false,taskActivityUnavailable:false,hasMore:false,sessions:[{id:'s1',startedAt:0}],checkpoints:[],viewedSessionId:'s1',recording:false});await wait(()=>window.document.querySelectorAll('.task-activity-card').length===2);
   const panel=window.document.querySelector('[aria-label="Task activity observations"]')!;assert.strictEqual(panel.querySelectorAll('.task-activity-card').length,2,'tasks without the selected session link are omitted');assert.match(panel.textContent??'',/Time overlap only; it does not show that the task caused a change/);assert.match(panel.textContent??'',/No end time is available, so no overlapping event window is inferred/);
   const categoryFilter=panel.querySelector('[aria-label="Filter task activity by category"]') as HTMLSelectElement;categoryFilter.value='typescript';categoryFilter.dispatchEvent(new window.Event('change',{bubbles:true}));await wait(()=>panel.querySelectorAll('.task-activity-card').length===1);assert.match(panel.textContent??'',/typescript task/);categoryFilter.value='all';categoryFilter.dispatchEvent(new window.Event('change',{bubbles:true}));await wait(()=>panel.querySelectorAll('.task-activity-card').length===2);
   const outcomeFilter=panel.querySelector('[aria-label="Filter task activity by outcome"]') as HTMLSelectElement;outcomeFilter.value='failed';outcomeFilter.dispatchEvent(new window.Event('change',{bubbles:true}));await wait(()=>panel.querySelectorAll('.task-activity-card').length===1);assert.match(panel.textContent??'',/npm task/);assert.doesNotMatch(panel.textContent??'',/typescript task/);
   const eventLink=panel.querySelector('.task-event-link') as HTMLButtonElement;assert.ok(eventLink);eventLink.dispatchEvent(new window.MouseEvent('click',{bubbles:true}));await wait(()=>window.document.querySelector('.event-row.selected')?.id==='event-task-observed-file');await wait(()=>messages.some(message=>message.type==='inspect'&&message.sequence===1&&message.path==='src/main.ts'));
   send({type:'history',taskActivitySchemaVersion:1,events,taskActivities:[],taskActivityUnavailable:true,taskActivitiesTruncated:false,hasMore:false,sessions:[{id:'s1',startedAt:0}],checkpoints:[],viewedSessionId:'s1',recording:false});await wait(()=>window.document.body.textContent?.includes('Task activity is unavailable. File history remains available.')===true);assert.strictEqual(window.document.querySelectorAll('.event-row').length,2,'a corrupt task sidecar state does not remove history events');
  }finally{dom.window.close();}
 });

 it('filters bounded diagnostic count observations by selected session and severity',async()=>{
  const dom=new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>',{url:'vscode-webview://test/',runScripts:'outside-only',pretendToBeVisual:true}),messages:Record<string,unknown>[]=[];Object.assign(dom.window,{acquireVsCodeApi:()=>({postMessage:(message:Record<string,unknown>)=>messages.push(message)})});const {window}=dom,script=await fs.readFile(path.join(process.cwd(),'media','main.js'),'utf8');window.eval(script);
  const send=(data:Record<string,unknown>):void=>{window.dispatchEvent(new window.MessageEvent('message',{data}));},wait=async(predicate:()=>boolean):Promise<void>=>{const until=Date.now()+3000;while(Date.now()<until){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,10));}throw new Error('Timed out waiting for diagnostic activity rendering');};
  try{
   await wait(()=>messages.some(message=>message.type==='refresh'));const good={observationId:'00000000-0000-4000-8000-000000000011',sessionId:'s1',observedAt:1000,sampledUris:2,diagnostics:{error:2,warning:1,information:0,hint:0},truncated:false},zero={observationId:'00000000-0000-4000-8000-000000000012',sessionId:'s1',observedAt:2000,sampledUris:1,diagnostics:{error:0,warning:0,information:0,hint:0},truncated:false},other={...good,observationId:'00000000-0000-4000-8000-000000000013',sessionId:'s2',diagnostics:{error:0,warning:0,information:0,hint:99}},overLimit={...good,observationId:'00000000-0000-4000-8000-000000000014',diagnostics:{error:5001,warning:0,information:0,hint:0}},withPath={...good,observationId:'00000000-0000-4000-8000-000000000015',path:'private/diagnostic.ts'};
   send({type:'history',events:[{id:'file-history',sequence:1,timestamp:1000,kind:'modify',path:'src/a.ts'}],diagnosticActivitySchemaVersion:1,diagnosticObservations:[good,zero,other,overLimit,withPath],diagnosticObservationsTruncated:false,diagnosticActivityUnavailable:false,hasMore:false,sessions:[{id:'s1',startedAt:0}],checkpoints:[],viewedSessionId:'s1',recording:false});await wait(()=>window.document.querySelectorAll('.diagnostic-activity-card').length===2);
   const panel=window.document.querySelector('[aria-label="Diagnostic count observations"]')!;assert.strictEqual(panel.querySelectorAll('.diagnostic-activity-card').length,2,'only valid observations from the selected session render');assert.match(panel.textContent??'',/Zero counts do not establish that workspace diagnostics are resolved/);assert.match(panel.textContent??'',/No diagnostics were observed among the sampled URIs at this time/);
   const filter=panel.querySelector('[aria-label="Filter diagnostic observations by severity"]') as HTMLSelectElement;filter.value='error';filter.dispatchEvent(new window.Event('change',{bubbles:true}));await wait(()=>panel.querySelectorAll('.diagnostic-activity-card').length===1);assert.match(panel.textContent??'',/2 error/);
   send({type:'history',events:[{id:'file-history',sequence:1,timestamp:1000,kind:'modify',path:'src/a.ts'}],diagnosticActivitySchemaVersion:1,diagnosticObservations:[],diagnosticActivityUnavailable:true,diagnosticObservationsTruncated:false,hasMore:false,sessions:[{id:'s1',startedAt:0}],checkpoints:[],viewedSessionId:'s1',recording:false});await wait(()=>window.document.body.textContent?.includes('Diagnostic counts are unavailable. File history remains available.')===true);assert.strictEqual(window.document.querySelectorAll('.event-row').length,1,'an unavailable diagnostic sidecar does not hide file history');
  }finally{dom.window.close();}
 });

 it('renders Codex boundary observations workspace-wide and independently of history sessions',async()=>{
  const dom=new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>',{url:'vscode-webview://test/',runScripts:'outside-only',pretendToBeVisual:true}),messages:Record<string,unknown>[]=[];Object.assign(dom.window,{acquireVsCodeApi:()=>({postMessage:(message:Record<string,unknown>)=>messages.push(message)})});const {window}=dom,script=await fs.readFile(path.join(process.cwd(),'media','main.js'),'utf8');window.eval(script);
  const send=(data:Record<string,unknown>):void=>{window.dispatchEvent(new window.MessageEvent('message',{data}));},wait=async(predicate:()=>boolean):Promise<void>=>{const until=Date.now()+3000;while(Date.now()<until){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,10));}throw new Error('Timed out waiting for Codex activity rendering');};
  try{
   await wait(()=>messages.some(message=>message.type==='refresh'));const valid=[{startedAt:1000,endedAt:2000,durationMs:1000,state:'stopped'},{startedAt:3000,endedAt:3500,durationMs:500,state:'interrupted'},{startedAt:4000,state:'open'}],invalid=[{startedAt:5000,state:'stopped',turnKey:'RAW_PROVIDER_ID'},{startedAt:-1,state:'open'},{startedAt:6000,endedAt:5000,durationMs:-100,state:'stopped'}];
   send({type:'history',events:[{id:'first-file',sequence:1,timestamp:1200,kind:'modify',path:'src/a.ts'}],agentActivitySchemaVersion:1,agentTurns:[...valid,...invalid],agentCaptureEnabled:true,agentTurnsTruncated:false,agentActivityUnavailable:false,hasMore:false,sessions:[{id:'s1',startedAt:0}],checkpoints:[],viewedSessionId:'s1',recording:false});
   await wait(()=>window.document.querySelectorAll('.agent-activity-card').length===3);const panel=window.document.querySelector('[aria-label="Codex turn observations"]')!;assert.match(panel.textContent??'',/Workspace-wide; unrelated to the selected history session/);assert.match(panel.textContent??'',/Timing overlap does not show that Codex caused a file change/);assert.match(panel.textContent??'',/Stop observed/);assert.match(panel.textContent??'',/Interrupted/);assert.match(panel.textContent??'',/Start observed; no end observed/);assert.doesNotMatch(panel.textContent??'',/RAW_PROVIDER_ID/);
   send({type:'history',events:[],agentActivitySchemaVersion:1,agentTurns:valid,agentCaptureEnabled:true,hasMore:false,sessions:[{id:'s2',startedAt:10}],checkpoints:[],viewedSessionId:'s2',recording:false});await wait(()=>window.document.querySelectorAll('.agent-activity-card').length===3);assert.match(panel.textContent??'',/unrelated to the selected history session/);
   send({type:'agent-activity',agentActivitySchemaVersion:1,agentTurns:[{startedAt:7000,state:'incomplete'}],agentCaptureEnabled:false});await wait(()=>window.document.querySelectorAll('.agent-activity-card').length===1);assert.match(panel.textContent??'',/Capture is off/);assert.match(panel.textContent??'',/Out of order; incomplete/);
   send({type:'history',events:[{id:'file-history',sequence:2,timestamp:2000,kind:'create'}],agentActivitySchemaVersion:1,agentTurns:[],agentActivityUnavailable:true,hasMore:false,sessions:[{id:'s2',startedAt:10}],checkpoints:[],viewedSessionId:'s2',recording:false});await wait(()=>window.document.body.textContent?.includes('Agent activity storage is unavailable. File history remains available.')===true);assert.strictEqual(window.document.querySelectorAll('.event-row').length,1,'an unavailable agent sidecar does not remove file history');
  }finally{dom.window.close();}
 });

 it('renders history and sends session, paging, inspection, comparison, replay, checkpoint, restore, and recording requests',async()=>{
  const dom=new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>',{url:'vscode-webview://test/',runScripts:'outside-only',pretendToBeVisual:true}),messages:Record<string,unknown>[]=[];
  const {window}=dom;Object.assign(window,{acquireVsCodeApi:()=>({postMessage:(message:Record<string,unknown>)=>messages.push(message)})});
  const script=await fs.readFile(path.join(process.cwd(),'media','main.js'),'utf8');window.eval(script);
  const send=(data:Record<string,unknown>):void=>{window.dispatchEvent(new window.MessageEvent('message',{data}));};
   const wait=async(predicate:()=>boolean):Promise<void>=>{const until=Date.now()+3000;while(Date.now()<until){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,10));}throw new Error(`Timed out waiting for webview render; messages=${JSON.stringify(messages)}; selected=${window.document.querySelector('.event-row.selected')?.outerHTML??'none'}`);};
  const click=(button:Element):void=>{button.dispatchEvent(new window.MouseEvent('click',{bubbles:true}));};
  try{
   await wait(()=>messages.some(message=>message.type==='refresh'));
   const events=[{id:'one',sequence:1,timestamp:1000,kind:'create',path:'src/a.ts'},{id:'two',sequence:2,timestamp:2000,kind:'modify',path:'src/a.ts'}];
   send({type:'history',events,hasMore:true,sessions:[{id:'s1',startedAt:1000},{id:'s2',startedAt:500}],checkpoints:[{id:'cp',name:'before fix',sequence:1,timestamp:1000}],viewedSessionId:'s1',activeSessionId:'s1',recording:true});
   await wait(()=>window.document.querySelectorAll('.event-row').length===2);assert.match(window.document.body.textContent??'',/Recording/);assert.match(window.document.body.textContent??'',/HISTORICAL VERSION/);
   click(window.document.querySelector('.settings-button')!);assert.ok(messages.some(message=>message.type==='open-settings'));
   const selected=window.document.querySelector('.event-row.selected');assert.ok(selected);await wait(()=>messages.some(m=>m.type==='inspect'&&m.sequence===2));
   const inspectRequest=messages.filter(m=>m.type==='inspect'&&m.sequence===2).at(-1)!;
   send({type:'error',requestType:'inspect',requestId:Number(inspectRequest.requestId)-1,sessionId:'s1',message:'stale read error'});
   send({type:'content',requestId:Number(inspectRequest.requestId)-1,sessionId:'s1',sequence:2,path:'src/a.ts',content:'stale contents'});
   send({type:'content',requestId:inspectRequest.requestId,sessionId:'s1',sequence:2,path:'src/a.ts',content:'new contents'});await wait(()=>window.document.body.textContent?.includes('new contents')===true);
   assert.ok(!window.document.body.textContent?.includes('stale read error'));assert.ok(!window.document.body.textContent?.includes('stale contents'));
   const compareSelect=window.document.querySelector('.compare-field select') as HTMLSelectElement;compareSelect.value='1';compareSelect.dispatchEvent(new window.Event('change',{bubbles:true}));click([...window.document.querySelectorAll('button')].find(button=>button.textContent==='Compare')!);await wait(()=>messages.some(m=>m.type==='compare'&&m.baseSequence===1&&m.sequence===2));
   const compareRequest=messages.filter(m=>m.type==='compare').at(-1)!;
   send({type:'comparison',requestId:compareRequest.requestId,sessionId:'s1',before:'old',after:'new',diff:{patch:'-old\n+new',added:1,removed:1},baseTimestamp:1000,timestamp:2000,baseSequence:1,sequence:2,path:'src/a.ts'});await wait(()=>window.document.body.textContent?.includes('Historical comparison')===true);
   click(window.document.querySelector('[aria-label="Previous event"]')!);await wait(()=>messages.some(m=>m.type==='inspect'&&m.sequence===1));click(window.document.querySelector('[aria-label="Next event"]')!);await wait(()=>messages.filter(m=>m.type==='inspect'&&m.sequence===2).length>1);
   click([...window.document.querySelectorAll('button')].find(button=>button.textContent==='Open in Editor')!);assert.ok(messages.some(m=>m.type==='open-history'&&m.sessionId==='s1'&&m.sequence===2&&m.path==='src/a.ts'));
   click([...window.document.querySelectorAll('button')].find(button=>button.textContent?.includes('Load older events'))!);assert.ok(messages.some(m=>m.type==='load-older'&&m.sessionId==='s1'&&m.beforeSequence===1));send({type:'older-events',sessionId:'s1',events:[{id:'zero',sequence:0,timestamp:0,kind:'session-start'}],hasMore:false});await wait(()=>window.document.querySelectorAll('.event-row').length===3);click(window.document.getElementById('event-zero')!);await wait(()=>window.document.querySelector('.code-view')?.textContent?.includes('no recorded file contents')===true); send({type:'history-focus',sessionId:'s1',sequence:1,events:[events[0]],hasMore:false});await wait(()=>window.document.querySelector('.event-row.selected')?.id==='event-one');
   const selects=[...window.document.querySelectorAll('select')],sessionSelect=selects[0]!;Object.defineProperty(sessionSelect,'value',{value:'s2',writable:true});sessionSelect.dispatchEvent(new window.Event('change',{bubbles:true}));assert.ok(messages.some(m=>m.type==='open-session'&&m.sessionId==='s2'));
   send({type:'history',events:[{id:'other',sequence:1,timestamp:500,kind:'create',path:'other.ts'}],hasMore:false,sessions:[{id:'s1',startedAt:1000},{id:'s2',startedAt:500}],checkpoints:[{id:'cp',name:'before fix',sequence:1,timestamp:1000}],viewedSessionId:'s2',activeSessionId:'s1',recording:false});await wait(()=>window.document.body.textContent?.includes('Paused')===true);
   send({type:'content',sessionId:'s1',sequence:1,path:'other.ts',content:'stale session content'});send({type:'older-events',sessionId:'s1',events:[{id:'stale',sequence:0,timestamp:0,kind:'modify',path:'wrong.ts'}],hasMore:false});await new Promise(resolve=>setTimeout(resolve,30));assert.ok(!window.document.body.textContent?.includes('stale session content'));assert.strictEqual(window.document.getElementById('event-stale'),null);assert.ok(messages.some(m=>m.type==='inspect'&&m.sessionId==='s2'&&m.sequence===1));
   const checkpointSelect=[...window.document.querySelectorAll('select')].find(select=>select.getAttribute('aria-label')==='Checkpoint')!;Object.defineProperty(checkpointSelect,'value',{value:'cp',writable:true});checkpointSelect.dispatchEvent(new window.Event('change',{bubbles:true}));const checkpointRequest=messages.find(m=>m.type==='open-checkpoint'&&m.checkpointId==='cp');assert.ok(checkpointRequest&&Number.isSafeInteger(checkpointRequest.requestId));send({type:'checkpoint-files',sessionId:'s2',requestId:Number(checkpointRequest.requestId)-1,sequence:1,files:['stale.ts']});send({type:'checkpoint-files',sessionId:'s2',requestId:checkpointRequest.requestId,checkpointId:'cp',offset:0,nextOffset:250,snapshotKey:'1:'+'a'.repeat(64),omittedPaths:2,sequence:1,files:['valid.ts']});await wait(()=>window.document.querySelector('[aria-label="Checkpoint file"]')?.textContent?.includes('valid.ts')===true);assert.ok(!window.document.querySelector('[aria-label="Checkpoint file"]')?.textContent?.includes('stale.ts'));
   await wait(()=>[...window.document.querySelectorAll('button')].some(button=>button.textContent==='Next files'));
   click([...window.document.querySelectorAll('button')].find(button=>button.textContent==='Next files')!);
   const nextPage=messages.filter(m=>m.type==='load-checkpoint-files').at(-1)!;
   assert.strictEqual(nextPage.offset,250);assert.strictEqual(nextPage.checkpointId,'cp');
   send({type:'checkpoint-files',requestId:checkpointRequest.requestId,checkpointId:'cp',sessionId:'s2',sequence:1,offset:250,snapshotKey:'1:'+'a'.repeat(64),omittedPaths:2,files:['later.ts']});
   await wait(()=>window.document.querySelector('[aria-label="Checkpoint file"]')?.textContent?.includes('later.ts')===true);
   assert.ok(!window.document.querySelector('[aria-label="Checkpoint file"]')?.textContent?.includes('valid.ts'));
   click([...window.document.querySelectorAll('button')].find(button=>button.textContent==='Previous files')!);
   assert.strictEqual(messages.filter(m=>m.type==='load-checkpoint-files').at(-1)?.offset,0);
   send({type:'checkpoint-files',requestId:checkpointRequest.requestId,checkpointId:'cp',sessionId:'s2',sequence:1,offset:0,snapshotKey:'1:'+'a'.repeat(64),omittedPaths:2,files:['valid.ts']});
   await wait(()=>window.document.querySelector('[aria-label="Checkpoint file"]')?.textContent?.includes('valid.ts')===true);
   click([...window.document.querySelectorAll('button')].find(button=>button.textContent?.startsWith('Preview file restore'))!);assert.ok(messages.some(m=>m.type==='restore'&&m.sessionId==='s2'&&m.path==='other.ts'));click([...window.document.querySelectorAll('button')].find(button=>button.textContent?.startsWith('Choose changes to recover'))!);assert.ok(messages.some(m=>m.type==='restore-selected-hunks'&&m.sessionId==='s2'&&m.path==='other.ts'&&m.sequence===1));click([...window.document.querySelectorAll('button')].find(button=>button.textContent?.startsWith('Preview workspace restore'))!);assert.ok(messages.some(m=>m.type==='restore-workspace'&&m.sessionId==='s2'&&m.sequence===1));
   click(window.document.querySelector('.record-button')!);assert.ok(messages.some(m=>m.type==='recording'&&m.enabled===true));
   send({type:'history',events:[{id:'s2-file',sequence:1,timestamp:1000,kind:'create',path:'other.ts'}],hasMore:false,sessions:[{id:'s1',startedAt:1000},{id:'s2',startedAt:500}],checkpoints:[{id:'other-cp',sessionId:'s1',name:'other session',sequence:1,timestamp:1000}],viewedSessionId:'s2',recording:false});
   await wait(()=>window.document.querySelector('[aria-label="Checkpoint"]')?.textContent?.includes('other session')===true);
   const otherCheckpoint=window.document.querySelector('[aria-label="Checkpoint"]') as HTMLSelectElement;
   Object.defineProperty(otherCheckpoint,'value',{value:'other-cp',writable:true});otherCheckpoint.dispatchEvent(new window.Event('change',{bubbles:true}));
   const otherRequest=messages.filter(m=>m.type==='open-checkpoint').at(-1)!;
   send({type:'history',events:[{id:'s1-file',sequence:1,timestamp:1000,kind:'create',path:'first.ts'}],hasMore:false,sessions:[{id:'s1',startedAt:1000},{id:'s2',startedAt:500}],checkpoints:[{id:'other-cp',sessionId:'s1',name:'other session',sequence:1,timestamp:1000}],viewedSessionId:'s1',recording:false});
   await wait(()=>window.document.getElementById('event-s1-file')!==null);
   send({type:'checkpoint-files',requestId:otherRequest.requestId,checkpointId:'other-cp',sessionId:'s1',sequence:1,offset:0,files:['first.ts'],omittedPaths:0});
   await wait(()=>window.document.querySelector('[aria-label="Checkpoint file"]')?.textContent?.includes('first.ts')===true);
  }finally{dom.window.close();}
 });
});
