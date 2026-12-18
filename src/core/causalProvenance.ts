import { isRestorePathExcluded } from './excludes';
import { assertSafeRestorePath, restorePathKey } from './pathSafety';
import { HistoryStore } from './store';
import { canonicalManifestFingerprint, VerificationState } from './verification';

/**
 * Prove the lineage of every endpoint file before reading any content.
 * Later snapshots cannot establish whether a rename crossed an exclusion.
 * Callers must first verify single-root endpoint links. A literal @hex
 * directory is a valid path in a single-root workspace.
 */
export async function assertCausalEndpointProvenance(history:HistoryStore,sessionId:string,sequence:number,
  expected:VerificationState,patterns:string[],isCancelled:()=>boolean=()=>false):Promise<void>{
  const check=()=>{if(isCancelled())throw new Error('Causal experiment cancelled or deadline exceeded');};
  check();
  if(!expected.complete||expected.omitted!==0||!Number.isSafeInteger(sequence)||sequence<2||
    !Array.isArray(patterns)||patterns.some(p=>typeof p!=='string'))throw new Error('Incomplete causal endpoint');
  const events=await history.eventsBetween(sessionId,0,sequence,5000);
  check();
  if(events.length!==sequence||events[0]?.kind!=='session-start'||events[1]?.kind!=='workspace-baseline')
    throw new Error('Causal endpoint requires the original event prefix');
  for(let i=0;i<events.length;i++){
    check();
    const event=events[i]!;
    if(event.workspaceId!==history.workspaceId||event.sessionId!==sessionId||event.sequence!==i+1)
      throw new Error('Causal endpoint history is incomplete');
  }
  let baseline;
  for await(const candidate of history.snapshotCandidates(sessionId,2,8*1024*1024,2,5000)){
    check();
    if(candidate.sequence===2&&candidate.inventoryComplete&&
      !candidate.omissionsTruncated&&!candidate.omittedPaths?.length){baseline=candidate;break;}
  }
  if(!baseline)throw new Error('Causal endpoint requires a complete initial baseline');
  const state=new Map<string,{hash:string;visible:boolean}>();
  const visible=(name:string):boolean=>{
    assertSafeRestorePath(name);
    return !isRestorePathExcluded(name,patterns);
  };
  const validHash=(hash:string):void=>{if(!/^[a-f0-9]{64}$/.test(hash))throw new Error('Invalid causal content reference');};
  for(const [name,hash] of Object.entries(baseline.files)){
    check();
    validHash(hash);state.set(name,{hash,visible:visible(name)});
  }
  for(const event of events.slice(2)){
    check();
    if(!['create','modify','save','delete','rename'].includes(event.kind))continue;
    if(event.kind!=='rename'&&event.oldPath!==undefined)throw new Error('Unexpected causal old path');
    if(event.kind==='rename'){
      if(!event.oldPath||!event.path)throw new Error('Incomplete causal rename');
      const oldVisible=visible(event.oldPath),newVisible=visible(event.path),prior=state.get(event.oldPath);
      if(!prior)throw new Error('Causal rename source is unavailable');
      if(event.contentHash&&event.contentHash!==prior.hash||event.previousHash&&event.previousHash!==prior.hash)
        throw new Error('Causal rename version is unavailable');
      state.delete(event.oldPath);
      state.set(event.path,{hash:prior.hash,visible:prior.visible&&oldVisible&&newVisible});
      continue;
    }
    if(!event.path)throw new Error('Incomplete causal file event');
    const allowed=visible(event.path),prior=state.get(event.path);
    if(event.kind==='delete'){state.delete(event.path);continue;}
    if(event.contentHash){
      validHash(event.contentHash);
      if(!prior&&event.kind!=='create')throw new Error('Causal file origin is unavailable');
      if(event.previousHash&&prior?.hash!==event.previousHash)throw new Error('Causal previous version is unavailable');
      state.set(event.path,{hash:event.contentHash,visible:allowed&&(prior?.visible??true)});
    }else throw new Error('Causal file content is unavailable');
    if(state.size>5000)throw new Error('Causal endpoint exceeds its file limit');
  }
  const aliases=new Set<string>(),files:[string,string][]=[];
  for(const [name,item] of state){
    check();
    if(!item.visible||!visible(name))throw new Error('Causal endpoint includes excluded content or an excluded origin');
    const key=restorePathKey(name);if(aliases.has(key))throw new Error('Causal endpoint contains path aliases');aliases.add(key);
    files.push([name,item.hash]);
  }
  if(files.length!==expected.files||canonicalManifestFingerprint(Object.fromEntries(files))!==expected.fingerprint)
    throw new Error('Causal endpoint provenance does not match the verified manifest');
}
