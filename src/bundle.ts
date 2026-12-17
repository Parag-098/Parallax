import { loadInspectionConfig, loadInspectionPolicy, LocalInspection } from './core/localInspection';
import { inspectBundle, prepareBundle, readBundleFile, writeNewBundle } from './core/reproductionBundle';
import { createBundleWorkspace, previewBundleWorkspace } from './core/bundleWorkspace';
import { renderReproductionReport } from './core/reproductionReport';

async function main():Promise<void>{
  const [operation,...args]=process.argv.slice(2);
  const required:Record<string,string[]>={
    preview:['store','workspace','policy','selection'],
    export:['store','workspace','policy','selection','output','confirm'],
    inspect:['bundle','policy'],
    report:['bundle','policy'],
    import:['bundle','policy','store','output','confirm'],
    'workspace-preview':['bundle','policy','store','output'],
    'workspace-create':['bundle','policy','store','output','confirm'],
  };
  if(!operation||!Object.hasOwn(required,operation)||args.length!==required[operation]!.length*2)throw new Error('Invalid bundle arguments');
  const flags=new Map<string,string>();
  for(let i=0;i<args.length;i+=2){
    const key=args[i]!,value=args[i+1];
    if(!key.startsWith('--')||!required[operation]!.includes(key.slice(2))||flags.has(key.slice(2))||!value)throw new Error('Invalid bundle arguments');
    flags.set(key.slice(2),value);
  }
  let summary:ReturnType<typeof inspectBundle>;
  const policyFile=flags.get('policy')!;
  const unchanged=async(policy:{patterns:string[];rootPrefixes:string[]}):Promise<void>=>{
    if(JSON.stringify(await loadInspectionPolicy(policyFile))!==JSON.stringify({patterns:policy.patterns,rootPrefixes:policy.rootPrefixes}))
      throw new Error('Inspection policy changed');
  };
  if(operation==='preview'||operation==='export'){
    const config=await loadInspectionConfig(flags.get('store')!,flags.get('workspace')!,flags.get('policy')!);
    const selection=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readBundleFile(flags.get('selection')!,65536))) as unknown;
    const structured=selection!==null&&typeof selection==='object'&&!Array.isArray(selection)?selection as Record<string,unknown>:undefined;
    if(structured&&(!Object.hasOwn(structured,'versions')||Object.keys(structured).some(key=>!['versions','evidence'].includes(key))))
      throw new Error('Invalid bundle selection');
    const inspection=new LocalInspection(config);
    try{
      const prepared=await prepareBundle(inspection,config,structured?structured.versions:selection,structured?.evidence);summary=prepared.summary;
      if(operation==='export'){
        await unchanged(config);
        await writeNewBundle(flags.get('output')!,prepared.bytes,flags.get('confirm')!,config.directory);
      }
    }finally{inspection.dispose();}
  }else{
    const policy=await loadInspectionPolicy(flags.get('policy')!),bytes=await readBundleFile(flags.get('bundle')!);
    if(operation==='workspace-preview'||operation==='workspace-create'){
      const output=flags.get('output')!,store=flags.get('store')!;
      const preview=await previewBundleWorkspace(bytes,policy,output,store);
      if(operation==='workspace-create'){
        await unchanged(policy);
        await createBundleWorkspace(bytes,policy,output,store,flags.get('confirm')!);
      }
      process.stdout.write(JSON.stringify(preview)+'\n');return;
    }
    summary=inspectBundle(bytes,policy);
    if(operation==='report'){process.stdout.write(renderReproductionReport(summary));return;}
    if(operation==='import'){
      await unchanged(policy);
      await writeNewBundle(flags.get('output')!,bytes,flags.get('confirm')!,flags.get('store')!);
    }
  }
  process.stdout.write(JSON.stringify(summary)+'\n');
}
if(require.main===module)void main().catch(()=>{
  process.stderr.write('Parallax bundle operation failed. Check the selection, policy, evidence, destination and confirmation digest.\n');
  process.exitCode=1;
});
