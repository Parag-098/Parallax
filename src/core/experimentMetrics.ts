import { diffLines } from 'diff';
import { UnsupportedWorkspaceTextError } from './workspaceSelectiveRecovery';

export interface ExperimentTextMetrics {
  addedLines:number;
  removedLines:number;
  dependencyChanges:number;
  inspectedFiles:number;
  incomplete:boolean;
  dependencyIncomplete:boolean;
}

type Change={path:string};
type ReadSide=(name:string)=>Promise<string|undefined>;
const MAX_FILE_BYTES=64*1024,MAX_TOTAL_BYTES=2*1024*1024,MAX_FILES=100;
const DEPENDENCY_KEYS=['dependencies','devDependencies','peerDependencies','optionalDependencies'] as const;

function dependencies(text:string|undefined):Map<string,string>{
  if(text===undefined)return new Map();
  const value:unknown=JSON.parse(text);
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Invalid package manifest');
  const result=new Map<string,string>();
  for(const key of DEPENDENCY_KEYS){
    const group=(value as Record<string,unknown>)[key];
    if(group===undefined)continue;
    if(!group||typeof group!=='object'||Array.isArray(group))throw new Error('Invalid dependency group');
    for(const [name,version] of Object.entries(group)){
      if(typeof version!=='string')throw new Error('Invalid dependency version');
      result.set(key+'\\0'+name,version);
    }
  }
  return result;
}

/** Counts describe reviewed text and package.json declarations only. Reads must verify their expected hashes. */
export async function measureExperimentTextChanges(
  changes:readonly Change[],readBefore:ReadSide,readAfter:ReadSide,
):Promise<ExperimentTextMetrics>{
  const result:ExperimentTextMetrics={addedLines:0,removedLines:0,dependencyChanges:0,inspectedFiles:0,
    incomplete:false,dependencyIncomplete:false};
  let bytes=0,attempts=0;
  for(const change of changes){
    if(attempts++>=MAX_FILES||bytes>=MAX_TOTAL_BYTES){result.incomplete=true;result.dependencyIncomplete=true;break;}
    let before:string|undefined,after:string|undefined;
    try{[before,after]=await Promise.all([readBefore(change.path),readAfter(change.path)]);}
    catch(error){
      if(!(error instanceof UnsupportedWorkspaceTextError))throw error;
      result.incomplete=true;result.dependencyIncomplete=true;continue;
    }
    const oldText=before??'',newText=after??'';
    const size=Buffer.byteLength(oldText)+Buffer.byteLength(newText);
    const manifest=/(^|\/)package\.json$/i.test(change.path);
    if(Buffer.byteLength(oldText)>MAX_FILE_BYTES||Buffer.byteLength(newText)>MAX_FILE_BYTES||size>MAX_TOTAL_BYTES-bytes){
      result.incomplete=true;if(manifest)result.dependencyIncomplete=true;
      bytes+=Math.min(size,MAX_TOTAL_BYTES-bytes);continue;
    }
    bytes+=size;result.inspectedFiles++;
    const diff=diffLines(oldText,newText,{maxEditLength:1000,timeout:100});
    if(!diff){result.incomplete=true;}else for(const part of diff){
      if(part.added)result.addedLines+=part.count??0;
      if(part.removed)result.removedLines+=part.count??0;
    }
    if(manifest){
      try{
        const a=dependencies(before),b=dependencies(after);
        for(const key of new Set([...a.keys(),...b.keys()]))if(a.get(key)!==b.get(key))result.dependencyChanges++;
      }catch{result.dependencyIncomplete=true;}
    }
  }
  return result;
}
