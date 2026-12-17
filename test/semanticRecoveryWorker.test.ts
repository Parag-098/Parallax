import { strict as assert } from 'assert';
import { semanticRecoverySources, runSemanticRecoveryWorker } from '../src/core/changeImpact';
import { hashContent } from '../src/core/content';
import { HistoryStore } from '../src/core/store';

describe('semantic recovery history and worker',()=>{
 it('loads visible verified endpoints and rechecks a selection in the worker',async()=>{
  const old={'src/core.ts':'export function older() { return 1; }\n',
   'src/use.ts':"import { older as run } from './core';\nrun();\n",
   'private/hidden.txt':'private notes'};
  const next={'src/core.ts':'export function newer() { return 1; }\n',
   'src/use.ts':"import { newer as run } from './core';\nrun();\n"};
  const contents=new Map([...Object.values(old),...Object.values(next)].map(text=>[hashContent(text),text]));
  const files=Object.fromEntries(Object.entries(old).map(([name,text])=>[name,hashContent(text)]));
  const events=[{sequence:1,kind:'session-start'},{sequence:2,kind:'workspace-baseline'},
   ...Object.entries(next).map(([path,text],i)=>({sequence:i+3,kind:'modify',path,contentHash:hashContent(text)}))];
  const reads:string[]=[];
  const history={async eventsBetween(_id:string,_from:number,to:number){return events.filter(e=>e.sequence<=to);},
   async *snapshotCandidates(){yield {sequence:2,files,inventoryComplete:true};},
   async getContentBounded(hash:string,max:number){reads.push(hash);const text=contents.get(hash)!;
    return Buffer.byteLength(text)>max?{tooLarge:true,byteLength:Buffer.byteLength(text)}:{text,byteLength:Buffer.byteLength(text)};}
  } as unknown as HistoryStore;
  // The fixture uses the same session/workspace identity checks as recorded events.
  Object.assign(history,{workspaceId:'workspace'});
  for(const event of events)Object.assign(event,{sessionId:'session',workspaceId:'workspace'});
  const sources=await semanticRecoverySources(history,'session',2,4,'src/core.ts',['private/**'],()=>false);
  assert.equal(sources.current['private/hidden.txt'],undefined);
  assert.ok(!reads.includes(hashContent(old['private/hidden.txt'])));
  const [choice]=await runSemanticRecoveryWorker({...sources,target:'src/core.ts'},()=>false);assert.ok(choice);
  const live=Object.fromEntries(choice.files.map(file=>[file.path,file.base]));
  const [refreshed]=await runSemanticRecoveryWorker({...sources,target:'src/core.ts',selectionId:choice.id,live},()=>false);
  assert.equal(refreshed?.files.length,2);
  await assert.rejects(runSemanticRecoveryWorker({...sources,target:'src/core.ts'},()=>true),/cancelled/);
  const snapshot=history.snapshotCandidates.bind(history);
  history.snapshotCandidates=async function* (...args:Parameters<HistoryStore['snapshotCandidates']>){
   for await(const item of snapshot(...args))yield {...item,files:{...item.files,'private/hidden.ts':hashContent('hidden source')}};
  };
  await assert.rejects(semanticRecoverySources(history,'session',2,4,'src/core.ts',['private/**'],()=>false),/Complete visible history/);
  assert.ok(!reads.includes(hashContent('hidden source')));
 });
});
