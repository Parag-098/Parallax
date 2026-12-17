import { parentPort, workerData } from 'node:worker_threads';
import { refreshSemanticRenameSelection, semanticRenameRecoverySelections } from './semanticRenameRecovery';

try {
 const input=workerData as {current:Record<string,string>;historical:Record<string,string>;target:string;
  selectionId?:string;live?:Record<string,string>};
 const result=input.selectionId
  ?[refreshSemanticRenameSelection(input.current,input.historical,input.target,input.selectionId,input.live??{})]
  :semanticRenameRecoverySelections(input.current,input.historical,input.target);
 parentPort?.postMessage({ok:true,result});
}catch(error){parentPort?.postMessage({ok:false,error:error instanceof Error?error.message:'Semantic recovery failed'});}
