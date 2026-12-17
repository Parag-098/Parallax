import { createHistoricalPathVisibility } from './historicalPathAccess';
import { HistorySearchCancelledError } from './historySearch';
import { HistoryStore } from './store';

export type ConfigurationKind='dependency'|'configuration'|'migration';
export interface ConfigurationChange {
  sessionId:string;sequence:number;timestamp:number;path:string;kind:ConfigurationKind;
  change:'baseline'|'create'|'modify'|'delete'|'rename';oldPath?:string;
}
export function configurationKind(name:string):ConfigurationKind|undefined {
  const file=name.toLowerCase().split('/').at(-1)??'';
  if(/(^|\/)(migrations?|alembic\/versions|db\/migrate)\/.+\.(sql|py|[cm]?[jt]s|rb)$/i.test(name))return 'migration';
  if(/^(package(-lock)?\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lock|bun\.lockb|pyproject\.toml|poetry\.lock|uv\.lock|requirements(?:[-.][\w.-]+)?\.txt|cargo\.(toml|lock)|go\.(mod|sum)|gemfile(?:\.lock)?|composer\.(json|lock))$/.test(file))return 'dependency';
  if(/^(?:tsconfig(?:\.[\w.-]+)?\.json|jsconfig(?:\.[\w.-]+)?\.json|(?:eslint|prettier|vite|webpack|jest|vitest|babel)\.config\.[\w]+|\.?(?:eslintrc|prettierrc|babelrc)(?:\.[\w.-]+)?|\.editorconfig|\.npmrc|dockerfile|docker-compose(?:\.[\w.-]+)?\.ya?ml|compose(?:\.[\w.-]+)?\.ya?ml)$/.test(file))return 'configuration';
  if(/(^|\/)\.vscode\/(settings|tasks|launch|extensions)\.json$/i.test(name))return 'configuration';
  return undefined;
}

/** Local metadata only. Content is opened through the separately validated historical reader. */
export async function listConfigurationHistory(store:HistoryStore,options:{
  patterns:string[];rootPrefixes:string[];isCancelled?:()=>boolean;
}):Promise<{changes:ConfigurationChange[];incomplete:boolean}>{
  const visible=createHistoricalPathVisibility(options.patterns,options.rootPrefixes);
  const check=()=>{if(options.isCancelled?.())throw new HistorySearchCancelledError();};
  const changes:ConfigurationChange[]=[];
  let incomplete=false,remaining=25000,baselineBudget=16*1024*1024;
  const sessions=await store.sessionsPage(100,undefined,options.isCancelled);check();
  if(!sessions.complete||sessions.hasMore)incomplete=true;
  for(const session of sessions.items){
    check();
    const end=(await store.eventPage(session.id,Number.MAX_SAFE_INTEGER,1))[0]?.sequence;
    if(end===undefined)continue;
    const append=(change:ConfigurationChange)=>{
      changes.push(change);
      if(changes.length>200){
        changes.sort((a,b)=>b.timestamp-a.timestamp||b.sequence-a.sequence);
        changes.pop();incomplete=true;
      }
    };
    const initial=await store.eventPage(session.id,3,3);check();
    const baseline=initial.find(event=>event.sequence===2&&event.kind==='workspace-baseline'&&event.workspaceId===store.workspaceId);
    if(baseline&&initial.some(event=>event.sequence===1&&event.kind==='session-start'&&event.workspaceId===store.workspaceId)){
      const allowance=Math.min(4*1024*1024,baselineBudget);
      let snapshot:Awaited<ReturnType<HistoryStore['getSnapshotAt']>>;
      if(allowance>0){
        try{snapshot=await store.getSnapshotAt(session.id,2,allowance,5000);baselineBudget-=snapshot?.byteLength??0;}
        catch{check();baselineBudget-=allowance;incomplete=true;}
      }
      check();
      if(!snapshot||snapshot.snapshot.sequence!==2||snapshot.snapshot.inventoryComplete===false||snapshot.snapshot.omissionsTruncated)incomplete=true;
      if(snapshot?.snapshot.sequence===2)for(const name of Object.keys(snapshot.snapshot.files)){
        const kind=configurationKind(name);
        if(kind&&visible(name))append({sessionId:session.id,sequence:2,timestamp:baseline.timestamp,path:name,kind,change:'baseline'});
      }
    }else incomplete=true;
    let after=2;
    while(after<end&&remaining>0){
      check();const through=Math.min(end,after+Math.min(512,remaining));
      const events=await store.eventsBetween(session.id,after,through,512);check();
      if(events.length!==through-after)incomplete=true;
      for(const event of events){
        if(event.workspaceId!==store.workspaceId||event.sessionId!==session.id){incomplete=true;continue;}
        if(!['create','modify','delete','rename'].includes(event.kind)||!event.path||!visible(event.path))continue;
        if(event.kind==='rename'&&(!event.oldPath||!visible(event.oldPath)))continue;
        const kind=configurationKind(event.path)??(event.oldPath?configurationKind(event.oldPath):undefined);
        if(kind)append({sessionId:session.id,sequence:event.sequence,timestamp:event.timestamp,path:event.path,kind,
          change:event.kind as ConfigurationChange['change'],...(event.oldPath?{oldPath:event.oldPath}:{})});
      }
      remaining-=through-after;after=through;
    }
    if(after<end){incomplete=true;break;}
  }
  changes.sort((a,b)=>b.timestamp-a.timestamp||b.sequence-a.sequence);
  return {changes,incomplete};
}
