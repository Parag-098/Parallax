import { HistoryStore, HistoryCatalogCursor } from './store';
import { VerificationStore } from './verification';

export interface DailyDevelopmentSummary {
 date:string; start:number; end:number; incomplete:boolean; scannedEvents:number;
 counts:Record<'create'|'modify'|'save'|'delete'|'rename'|'checkpoint',number>;
 verificationCounts:Record<'passed-same-endpoints'|'failed'|'stale'|'inconclusive',number>;
 recent:{sessionId:string;sequence:number;timestamp:number;kind:string;path?:string}[];
}

/** Interpret a calendar date in the extension host's local timezone, including DST. */
export function localDayBounds(date:string):{start:number;end:number}{
 if(!/^20\d\d-\d\d-\d\d$/.test(date))throw new Error('Enter a date as YYYY-MM-DD');
 const [year,month,day]=date.split('-').map(Number) as [number,number,number];
 const start=new Date(year,month-1,day),end=new Date(year,month-1,day+1);
 if(start.getFullYear()!==year||start.getMonth()!==month-1||start.getDate()!==day)
  throw new Error('Invalid calendar date');
 return {start:start.getTime(),end:end.getTime()};
}

/** Bounded, evidence-based daily totals across recorded sessions. */
export async function summarizeDevelopmentDay(history:HistoryStore,verification:VerificationStore,date:string,
 isCancelled:()=>boolean=()=>false,isVisible:(path:string)=>boolean=()=>true):Promise<DailyDevelopmentSummary>{
 if(history.workspaceId!==verification.workspaceId)throw new Error('Summary sources belong to different workspaces');
 const {start,end}=localDayBounds(date);
 const summary:DailyDevelopmentSummary={date,start,end,incomplete:false,scannedEvents:0,
  counts:{create:0,modify:0,save:0,delete:0,rename:0,checkpoint:0},
  verificationCounts:{'passed-same-endpoints':0,failed:0,stale:0,inconclusive:0},recent:[]};
 const check=()=>{if(isCancelled())throw new Error('Daily summary cancelled');};
 let cursor:HistoryCatalogCursor|undefined,sessionCount=0;
 do{
  check();const page=await history.sessionsPage(100,cursor,isCancelled);
  if(!page.complete)summary.incomplete=true;
  for(const session of page.items){
   check();sessionCount++;
   if(session.workspaceId!==history.workspaceId)throw new Error('Invalid summary session');
   let before=Number.MAX_SAFE_INTEGER;
   while(summary.scannedEvents<5000){
    check();const size=Math.min(500,5000-summary.scannedEvents),events=await history.eventPage(session.id,before,size);
    for(const event of [...events].reverse()){
     check();
     if(event.workspaceId!==history.workspaceId||event.sessionId!==session.id||event.sequence>=before)
      throw new Error('Invalid daily summary evidence');
     before=event.sequence;summary.scannedEvents++;
     if(event.timestamp<start||event.timestamp>=end)continue;
     if(event.path&&!isVisible(event.path)||event.kind==='rename'&&(!event.oldPath||!isVisible(event.oldPath))){
      summary.incomplete=true;continue;
     }
     if(!Object.hasOwn(summary.counts,event.kind))continue;
     const kind=event.kind as keyof typeof summary.counts;summary.counts[kind]++;
     summary.recent.push({sessionId:session.id,sequence:event.sequence,timestamp:event.timestamp,kind,...(event.path?{path:event.path}:{})});
     summary.recent.sort((a,b)=>b.timestamp-a.timestamp||a.sessionId.localeCompare(b.sessionId)||b.sequence-a.sequence);
     if(summary.recent.length>100)summary.recent.pop();
    }
    if(events.length<size)break;
   }
   if(summary.scannedEvents>=5000){summary.incomplete=true;break;}
  }
  if(summary.scannedEvents>=5000||sessionCount>=200){if(page.hasMore||sessionCount>=200)summary.incomplete=true;break;}
  cursor=page.hasMore?page.nextCursor:undefined;
  if(page.hasMore&&!cursor){summary.incomplete=true;break;}
 }while(cursor);
 check();
 const runs=await verification.runs();
 for(const run of runs){
  check();if(run.workspaceId!==history.workspaceId||!run.sessionId||run.startedAt<start||run.startedAt>=end)continue;
  summary.verificationCounts[run.status]++;
 }
 return summary;
}
