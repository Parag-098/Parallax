import type { Checkpoint } from './model';
import type { HistoryCatalogCursor, HistoryCatalogPage } from './store';

/** Fetch a single bounded page, rejecting stale or nonadvancing catalog cursors. */
export async function checkpointBrowserPage(
 read:(before:HistoryCatalogCursor|undefined)=>Promise<HistoryCatalogPage<Checkpoint>>,
 sessionId:string,before?:HistoryCatalogCursor,
):Promise<HistoryCatalogPage<Checkpoint>>{
 const page=await read(before);
 if(!page.complete)throw new Error('Checkpoint catalog changed or is incomplete. Refresh and retry.');
 if(page.items.length>100||page.items.some(item=>item.sessionId!==sessionId))
  throw new Error('Invalid checkpoint catalog page');
 const next=page.nextCursor;
 if(page.hasMore&&(!next||!page.items.length||next.id!==page.items.at(-1)!.id||
  next.timestamp!==page.items.at(-1)!.timestamp||before&&
  !(next.timestamp<before.timestamp||next.timestamp===before.timestamp&&next.id>before.id)))
  throw new Error('Checkpoint catalog did not advance');
 return page;
}
