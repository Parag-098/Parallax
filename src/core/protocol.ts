import { isSnapshotKey } from './historicalReadProtocol';

/** Cheap shape validation at the extension/webview trust boundary. Handlers still validate IDs and paths against storage/workspace state. */
export function isWebviewMessage(value:unknown):value is Record<string,unknown>{
 if(!value||typeof value!=='object'||Array.isArray(value))return false;const message=value as Record<string,unknown>,type=message.type;
 if(typeof type!=='string')return false;
 if(type==='refresh')return true;
 if(type==='open-settings')return true;
 if(type==='browse-checkpoints')return typeof message.sessionId==='string'&&/^[\w-]{1,128}$/.test(message.sessionId);
 if(type==='load-checkpoints'){
  const before=message.before as Record<string,unknown>|undefined;
  return typeof message.sessionId==='string'&&/^[\w-]{1,128}$/.test(message.sessionId)&&Number.isSafeInteger(message.requestId)&&Number(message.requestId)>0&&
   !!before&&typeof before==='object'&&!Array.isArray(before)&&typeof before.timestamp==='number'&&Number.isFinite(before.timestamp)&&
   before.timestamp>=0&&before.timestamp<=8_640_000_000_000_000&&typeof before.id==='string'&&/^[\w-]{1,128}$/.test(before.id);
 }
 if(type==='load-sessions'){
  const before=message.before as Record<string,unknown>|undefined;
  return Number.isSafeInteger(message.requestId)&&Number(message.requestId)>0&&!!before&&typeof before==='object'&&!Array.isArray(before)&&
   typeof before.timestamp==='number'&&Number.isFinite(before.timestamp)&&before.timestamp>=0&&before.timestamp<=8_640_000_000_000_000&&
   typeof before.id==='string'&&/^[\w-]{1,128}$/.test(before.id);
 }
 if(type==='load-workspace-tools')return validSessionId(message.sessionId)&&Number.isSafeInteger(message.requestId)&&Number(message.requestId)>0;
 if(type==='workspace-tool-action'){
  if(!validSessionId(message.sessionId)||typeof message.action!=='string')return false;
  if(message.action==='create-experiment'||message.action==='add-note'||message.action==='manage-notes'||message.action==='export-memory'||message.action==='prune-memory'||message.action==='show-knowledge'||message.action==='show-project-knowledge'||message.action==='start-agent-task'||message.action==='review-agent-tasks')return message.id===undefined;
  if(['search-content','search-symbol','symbol-history','semantic-history','change-impact','dependency-graph','explain-memory','explain-architecture','export-bundle','import-bundle'].includes(message.action))return message.id===undefined;
  return message.action==='manage-experiment'&&typeof message.id==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(message.id);
 }
 if(type==='load-overview')return typeof message.sessionId==='string'&&message.sessionId.length<=128&&Number.isSafeInteger(message.requestId)&&Number(message.requestId)>0;
 if(type==='overview-action')return typeof message.action==='string'&&
  ['run-verification','create-checkpoint','search-history','manage-experiments','summarize-session','dependency-graph'].includes(message.action);
 if(type==='load-unified'){
  const cursor=message.cursor;
  return validSessionId(message.sessionId)&&Number.isSafeInteger(message.requestId)&&Number(message.requestId)>0&&
   (cursor===undefined||!!cursor&&typeof cursor==='object'&&!Array.isArray(cursor)&&
    typeof (cursor as Record<string,unknown>).fingerprint==='string'&&/^[a-f0-9]{64}$/.test(String((cursor as Record<string,unknown>).fingerprint))&&
    Number.isSafeInteger((cursor as Record<string,unknown>).offset)&&Number((cursor as Record<string,unknown>).offset)>0);
 }
 if(type==='investigate-run')return validSessionId(message.sessionId)&&typeof message.runId==='string'&&
  /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(message.runId);
 if(type==='review-regression-recovery'||type==='review-experimental-recovery'||type==='run-regression-experiment'||type==='explain-regression')return validSessionId(message.sessionId)&&typeof message.fingerprint==='string'&&/^[a-f0-9]{64}$/.test(message.fingerprint);
 if(type==='analyze-regression-impact')return validSessionId(message.sessionId)&&typeof message.fingerprint==='string'&&
  /^[a-f0-9]{64}$/.test(message.fingerprint)&&typeof message.changeId==='string'&&/^[a-f0-9]{64}$/.test(message.changeId);
 if(type==='load-older')return Number.isSafeInteger(message.beforeSequence)&&Number(message.beforeSequence)>=1&&validSessionId(message.sessionId);
 if(type==='recording')return typeof message.enabled==='boolean';
 if(type==='bookmark-event')return validSessionId(message.sessionId)&&typeof message.eventId==='string'&&
  /^[\w-]{1,128}$/.test(message.eventId)&&Number.isSafeInteger(message.sequence)&&Number(message.sequence)>=3&&Number(message.sequence)<=5000;
 if(type==='open-session')return typeof message.sessionId==='string'&&message.sessionId.length>0&&message.sessionId.length<=128;
 if(type==='open-checkpoint')return typeof message.checkpointId==='string'&&message.checkpointId.length>0&&message.checkpointId.length<=128&&Number.isSafeInteger(message.requestId)&&Number(message.requestId)>=1;
 if(type==='load-checkpoint-files')return typeof message.checkpointId==='string'&&message.checkpointId.length>0&&message.checkpointId.length<=128&&Number.isSafeInteger(message.requestId)&&Number(message.requestId)>=1&&Number.isSafeInteger(message.offset)&&Number(message.offset)>=0&&isSnapshotKey(message.snapshotKey);
 if(type==='inspect'||type==='restore'||type==='restore-selected-hunks'||type==='open-history')return (type!=='inspect'||validOptionalRequestId(message.requestId))&&Number.isSafeInteger(message.sequence)&&Number(message.sequence)>=0&&typeof message.path==='string'&&message.path.length>0&&message.path.length<=4096&&validSessionId(message.sessionId);
 if(type==='restore-workspace')return Number.isSafeInteger(message.sequence)&&Number(message.sequence)>=0&&validSessionId(message.sessionId);
 if(type==='compare')return validOptionalRequestId(message.requestId)&&Number.isSafeInteger(message.sequence)&&Number(message.sequence)>=0&&Number.isSafeInteger(message.baseSequence)&&Number(message.baseSequence)>=0&&typeof message.path==='string'&&message.path.length>0&&message.path.length<=4096&&validSessionId(message.sessionId);
 return false;
}
function validSessionId(value:unknown):value is string{return typeof value==='string'&&value.length>0&&value.length<=128;}
function validOptionalRequestId(value:unknown):boolean{return value===undefined||Number.isSafeInteger(value)&&Number(value)>0;}
