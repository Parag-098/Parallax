import { InspectionOperation, loadInspectionConfig } from './localInspection';

const operations=new Set(['storage-audit','sessions','events','search','verification','working-states','preview','historical-content','memory','knowledge','investigations','experiments','session-summary','recovery-preview','compare-states','checkpoints','storage','diagnostics']);
export async function inspectionArguments(argv:string[],mode:'cli'|'mcp'){
  const flags=new Map<string,string>();
  let index=0;
  while(index<argv.length&&argv[index]!.startsWith('--')){
    const key=argv[index++]!,value=argv[index++];
    if(!['--store','--workspace','--policy'].includes(key)||flags.has(key)||!value)throw new Error('Invalid inspection arguments');
    flags.set(key,value);
  }
  if(flags.size!==3)throw new Error('Supply --store, --workspace and --policy');
  const remaining=argv.slice(index);
  if(mode==='mcp'&&remaining.length||mode==='cli'&&(remaining.length<1||remaining.length>2||!operations.has(remaining[0]!)))
    throw new Error('Invalid inspection operation');
  let input:unknown={};
  if(mode==='cli'&&remaining[1]!==undefined){
    if(Buffer.byteLength(remaining[1],'utf8')>65536)throw new Error('Inspection input exceeds its limit');
    input=JSON.parse(remaining[1]) as unknown;
  }
  const config=await loadInspectionConfig(flags.get('--store')!,flags.get('--workspace')!,flags.get('--policy')!);
  return {config,operation:remaining[0] as InspectionOperation|undefined,input};
}
