import { HistoryStore } from './store';
import { VerificationStore } from './verification';

export interface DevelopmentSummary {
 sessionId:string;
 eventCounts:{created:number;modified:number;saved:number;deleted:number;renamed:number;checkpoints:number};
 verifications:{runId:string;profileId:string;status:string}[];
 checkpoints:{sequence:number;name:string}[];
 firstTimestamp?:number;lastTimestamp?:number;incomplete:boolean;
}

/** Summarize observed activity without inferring focus time or individual productivity. */
export async function summarizeDevelopmentSession(history:HistoryStore,verification:VerificationStore,sessionId:string,
 isCancelled:()=>boolean=()=>false,isPathVisible:(path:string)=>boolean=()=>true):Promise<DevelopmentSummary>{
 if(history.workspaceId!==verification.workspaceId)throw new Error('Summary sources belong to different workspaces');
 const session=await history.getSession(sessionId);
 if(!session||session.workspaceId!==history.workspaceId)throw new Error('History session is unavailable');
 const summary:DevelopmentSummary={sessionId,eventCounts:{created:0,modified:0,saved:0,deleted:0,renamed:0,checkpoints:0},
  verifications:[],checkpoints:[],incomplete:false};
 let before=Number.MAX_SAFE_INTEGER,count=0;
 while(count<=5000){
  if(isCancelled())throw new Error('Summary cancelled');
  const page=await history.eventPage(sessionId,before,Math.min(1000,5001-count));
  if(!page.length)break;
  for(const event of [...page].reverse()){
   if(event.workspaceId!==history.workspaceId||event.sessionId!==sessionId||event.sequence>=before)
    throw new Error('Invalid history summary evidence');
   before=event.sequence;count++;
   if(count>5000){summary.incomplete=true;break;}
   summary.firstTimestamp=Math.min(summary.firstTimestamp??event.timestamp,event.timestamp);
   summary.lastTimestamp=Math.max(summary.lastTimestamp??event.timestamp,event.timestamp);
   if(['create','modify','save','delete','rename'].includes(event.kind)&&
    (!event.path||!isPathVisible(event.path)||event.kind==='rename'&&(!event.oldPath||!isPathVisible(event.oldPath)))){summary.incomplete=true;continue;}
   if(event.kind==='create')summary.eventCounts.created++;
   else if(event.kind==='modify')summary.eventCounts.modified++;
   else if(event.kind==='save')summary.eventCounts.saved++;
   else if(event.kind==='delete')summary.eventCounts.deleted++;
   else if(event.kind==='rename')summary.eventCounts.renamed++;
   else if(event.kind==='checkpoint'){
    summary.eventCounts.checkpoints++;
    if(summary.checkpoints.length<100)summary.checkpoints.push({sequence:event.sequence,name:(event.name??'Checkpoint').slice(0,128)});
    else summary.incomplete=true;
   }
  }
  if(count>5000||page.length<1000)break;
 }
 if(count&&before>1)summary.incomplete=true;
 if(isCancelled())throw new Error('Summary cancelled');
 const runs=await verification.runs();
 summary.verifications=runs.filter(run=>run.sessionId===sessionId&&run.workspaceId===history.workspaceId)
  .slice(0,100).map(run=>({runId:run.runId,profileId:run.profileId,status:run.status}));
 if(runs.filter(run=>run.sessionId===sessionId).length>100)summary.incomplete=true;
 return summary;
}
