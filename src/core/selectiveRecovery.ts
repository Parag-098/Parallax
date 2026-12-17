import { applyPatch, formatPatch, structuredPatch, type StructuredPatch } from 'diff';
import { hashContent } from './content';

export const MAX_SELECTIVE_RECOVERY_CONTENT_BYTES=2*1024*1024;
export const MAX_SELECTIVE_RECOVERY_HUNKS=256;
const PATCH_TIMEOUT_MS=2000;

export interface SelectiveRecoveryHunk {
 index:number;
 oldStart:number;
 oldLines:number;
 newStart:number;
 newLines:number;
 added:number;
 removed:number;
}

export interface SelectiveRecoveryPlan {
 sourceHash:string;
 patch:StructuredPatch;
 hunks:SelectiveRecoveryHunk[];
}

export interface SelectiveRecoveryPreview {
 patch:string;
 added:number;
 removed:number;
}

/** Build a bounded textual patch from the exact current file to one historical version. */
export async function createSelectiveRecoveryPlan(current:string,historical:string):Promise<SelectiveRecoveryPlan>{
 if(Buffer.byteLength(current,'utf8')>MAX_SELECTIVE_RECOVERY_CONTENT_BYTES||Buffer.byteLength(historical,'utf8')>MAX_SELECTIVE_RECOVERY_CONTENT_BYTES)throw new Error('Selective recovery is limited to files up to 2 MiB.');
 if(current===historical)throw new Error('The current file already matches the selected historical version.');
 const patch=await new Promise<StructuredPatch>((resolve,reject)=>{
  structuredPatch('current','historical',current,historical,undefined,undefined,{context:1,timeout:PATCH_TIMEOUT_MS,callback:value=>value?resolve(value):reject(new Error('Selective recovery could not calculate this diff within its time limit.'))});
 });
 if(!patch.hunks.length)throw new Error('No textual changes are available to select.');
 if(patch.hunks.length>MAX_SELECTIVE_RECOVERY_HUNKS)throw new Error(`Selective recovery is limited to ${MAX_SELECTIVE_RECOVERY_HUNKS} hunks per file.`);
 const hunks=patch.hunks.map((hunk,index)=>{let added=0,removed=0;for(const line of hunk.lines){if(line.startsWith('+'))added++;else if(line.startsWith('-'))removed++;}return{index,oldStart:hunk.oldStart,oldLines:hunk.oldLines,newStart:hunk.newStart,newLines:hunk.newLines,added,removed};});
 return{sourceHash:hashContent(current),patch,hunks};
}

/** Apply only selected hunks, requiring the exact source and exact patch context. */
export function applySelectiveRecoveryHunks(current:string,plan:SelectiveRecoveryPlan,indices:readonly number[]):string{
 if(hashContent(current)!==plan.sourceHash)throw new Error('The current file no longer matches the selective recovery plan. Refresh the preview.');
 const patch=selectPatchHunks(plan,indices);
 const proposed=applyPatch(current,patch,{fuzzFactor:0,autoConvertLineEndings:false});
 if(proposed===false)throw new Error('A selected historical change conflicts with the current file. No changes were applied.');
 if(proposed===current)throw new Error('The selected historical changes do not change the current file.');
 return proposed;
}

/** Format the already-calculated selected patch without running another unbounded diff. */
export function createSelectiveRecoveryPreview(plan:SelectiveRecoveryPlan,indices:readonly number[],path:string):SelectiveRecoveryPreview{
 const selectedIndices=new Set(indices),selected=selectPatchHunks(plan,indices);let omittedDelta=0;
 const patchHunks=plan.patch.hunks.flatMap((hunk,index)=>{if(selectedIndices.has(index))return[{...hunk,newStart:hunk.newStart-omittedDelta}];omittedDelta+=hunk.newLines-hunk.oldLines;return[];});
 const patch=formatPatch({...selected,hunks:patchHunks,oldFileName:path,newFileName:path});let added=0,removed=0;
 for(const hunk of plan.hunks)if(indices.includes(hunk.index)){added+=hunk.added;removed+=hunk.removed;}
 return{patch,added,removed};
}

function selectPatchHunks(plan:SelectiveRecoveryPlan,indices:readonly number[]):StructuredPatch{
 if(!indices.length)throw new Error('Choose at least one historical change to recover.');
 const unique=new Set(indices);if(unique.size!==indices.length||indices.some(index=>!Number.isSafeInteger(index)||index<0||index>=plan.patch.hunks.length))throw new Error('The selected recovery hunks are invalid.');
 const selected=new Set(indices);return{...plan.patch,hunks:plan.patch.hunks.filter((_hunk,index)=>selected.has(index))};
}
