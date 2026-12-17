import { performance } from 'perf_hooks';

export type CausalOutcome = 'pass' | 'target-failure' | 'other-failure' | 'inconclusive';
export interface CausalObservation { units: readonly string[]; outcome: CausalOutcome; }
export interface CausalMinimizationOptions {
  /** Optional dependency hints. Groups guide search and never constrain individual removals. */
  dependencyGroups?: readonly (readonly string[])[];
  maxCalls?: number;
  maxDurationMs?: number;
  isCancelled?: () => boolean;
  /** A monotonic clock, primarily for deterministic tests. */
  now?: () => number;
}
export type CausalMinimizationResult = {
  status: 'one-minimal' | 'inconclusive';
  units: readonly string[];
  reason?: 'cancelled' | 'deadline' | 'budget' | 'baseline' | 'reproduction' | 'unstable' | 'unknown-removal';
  observations: readonly CausalObservation[];
};
export type CausalOracle = (units: readonly string[], shouldStop: () => boolean) => Promise<CausalOutcome>;

const MAX_UNITS=128, MAX_CALLS=200, MAX_DURATION_MS=600_000;
const outcomes=new Set<CausalOutcome>(['pass','target-failure','other-failure','inconclusive']);

function limit(value:number|undefined,maximum:number):number {
  if(value===undefined)return maximum;
  if(!Number.isSafeInteger(value)||value<1||value>maximum)throw new Error('Invalid causal minimization limit');
  return value;
}

/**
 * Minimize opaque change IDs using a caller supplied, isolated experiment oracle.
 * The oracle owns hard timeouts, cancellation and cleanup for each invocation.
 */
export async function minimizeCausalChanges(
  input:readonly string[], oracle:CausalOracle, options:CausalMinimizationOptions={},
):Promise<CausalMinimizationResult> {
  if(!input.length||input.length>MAX_UNITS||new Set(input).size!==input.length||
    input.some(id=>typeof id!=='string'||!/^[-a-zA-Z0-9_.:]{1,128}$/.test(id)))throw new Error('Invalid causal change IDs');
  const maxCalls=limit(options.maxCalls,MAX_CALLS),duration=limit(options.maxDurationMs,MAX_DURATION_MS);
  const groups=options.dependencyGroups??[],grouped=groups.flat();
  if(groups.length>MAX_UNITS||grouped.length>input.length||new Set(grouped).size!==grouped.length||
    grouped.some(id=>!input.includes(id))||groups.some(group=>!group.length))throw new Error('Invalid causal dependency groups');
  const now=options.now??(()=>performance.now()),deadline=now()+duration;
  const observations:CausalObservation[]=[],cache=new Map<string,CausalOutcome>();
  let current=[...input],stop:CausalMinimizationResult['reason'];
  const shouldStop=():boolean=>{
    if(!stop&&options.isCancelled?.())stop='cancelled';
    if(!stop&&now()>=deadline)stop='deadline';
    return !!stop;
  };
  const result=(status:CausalMinimizationResult['status'],reason?:CausalMinimizationResult['reason']):CausalMinimizationResult=>
    ({status,units:[...current],...(reason?{reason}:{}),observations});
  const evaluate=async(units:readonly string[],fresh=false):Promise<CausalOutcome>=>{
    const key=JSON.stringify(units);
    if(!fresh&&cache.has(key))return cache.get(key)!;
    let previous:CausalOutcome|undefined;
    for(let repeat=0;repeat<2;repeat++){
      if(shouldStop())return 'inconclusive';
      if(observations.length>=maxCalls){stop='budget';return 'inconclusive';}
      let outcome:CausalOutcome;
      try{outcome=await oracle([...units],shouldStop);}catch{outcome='inconclusive';}
      if(!outcomes.has(outcome))outcome='inconclusive';
      observations.push({units:[...units],outcome});
      if(shouldStop())return 'inconclusive';
      if(outcome==='inconclusive'||previous!==undefined&&previous!==outcome){
        if(previous!==undefined&&previous!==outcome)stop='unstable';
        // Remember instability so a later visit cannot treat a flaky set as stable.
        if(!fresh)cache.set(key,'inconclusive');
        return 'inconclusive';
      }
      previous=outcome;
    }
    const confirmed=previous!;
    if(!fresh)cache.set(key,confirmed);
    return confirmed;
  };
  const baseline=await evaluate([]);
  if(stop||baseline!=='pass')return result('inconclusive',stop??'baseline');
  const full=await evaluate(current);
  if(stop||full!=='target-failure')return result('inconclusive',stop??'reproduction');

  // Try coherent groups and their complements first. The ordinary minimizer below
  // still splits every group, so incomplete import hints cannot hide interactions.
  for(const group of groups){
    const members=new Set(group);
    for(const complement of [false,true]){
      const candidate=current.filter(id=>complement?!members.has(id):members.has(id));
      if(!candidate.length||candidate.length===current.length)continue;
      const outcome=await evaluate(candidate);
      if(stop)return result('inconclusive',stop);
      if(outcome==='target-failure'){current=candidate;break;}
    }
  }

  let granularity=2;
  while(current.length>=2&&!shouldStop()){
    const count=Math.min(granularity,current.length),parts:string[][]=[];
    for(let i=0;i<count;i++)parts.push(current.slice(Math.floor(i*current.length/count),Math.floor((i+1)*current.length/count)));
    let reduced=false;
    for(const complement of [false,true]){
      for(const part of parts){
        const selected=new Set(part),candidate=complement?current.filter(id=>!selected.has(id)):part;
        const outcome=await evaluate(candidate);
        if(stop)break;
        if(outcome==='target-failure'){current=candidate;granularity=complement?Math.max(2,count-1):2;reduced=true;break;}
      }
      if(reduced||stop)break;
    }
    if(stop||reduced)continue;
    if(count===current.length)break;
    granularity=Math.min(current.length,count*2);
  }
  if(shouldStop())return result('inconclusive',stop);
  // A final pass proves each individual removal; unknown outcomes cannot prove minimality.
  for(let index=0;index<current.length;){
    const candidate=current.filter((_id,i)=>i!==index),outcome=await evaluate(candidate);
    if(stop)return result('inconclusive',stop);
    if(outcome==='target-failure'){current=candidate;index=0;continue;}
    // A different failure can prevent the selected test from running.
    if(outcome!=='pass')return result('inconclusive','unknown-removal');
    index++;
  }
  const final=await evaluate(current,true);
  if(stop||final!=='target-failure')return result('inconclusive',stop??'unstable');
  return result('one-minimal');
}
