import type { HistoryCatalogCursor, HistoryCatalogPage } from './store';

/** Traverse bounded, ordered catalog pages without trusting a repeated cursor. */
export async function collectCatalogPages<T>(
 fetchPage:(limit:number,before?:HistoryCatalogCursor,isCancelled?:()=>boolean)=>Promise<HistoryCatalogPage<T>>,
 maximum:number, isCancelled?:()=>boolean
):Promise<{items:T[];complete:boolean;hasMore:boolean}>{
 if(!Number.isSafeInteger(maximum)||maximum<1||maximum>10_000)throw new Error('Invalid catalog traversal limit');
 const items:T[]=[];let cursor:HistoryCatalogCursor|undefined,complete=true,hasMore=true;
 for(let pageNumber=0;pageNumber<100&&items.length<maximum;pageNumber++){
  if(isCancelled?.())return{items:[],complete:false,hasMore:true};
  const page=await fetchPage(Math.min(1000,maximum-items.length),cursor,isCancelled);
  if(isCancelled?.())return{items:[],complete:false,hasMore:true};
  complete=complete&&page.complete;hasMore=page.hasMore;
  items.push(...page.items.slice(0,maximum-items.length));
  if(!hasMore)return{items,complete,hasMore:false};
  const next=page.nextCursor;
  if(!next||!page.items.length||cursor&&(next.timestamp>cursor.timestamp||next.timestamp===cursor.timestamp&&next.id<=cursor.id))
   return{items,complete:false,hasMore:true};
  cursor=next;
 }
 return{items,complete:false,hasMore};
}
