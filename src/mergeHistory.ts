import { loadInspectionConfig, loadInspectionPolicy } from './core/localInspection';
import { mergeHistoryArchives } from './core/historyArchiveMerge';
import { mergeActiveHistory, recoverActiveHistory } from './core/activeHistoryMerge';
import { readBundleFile } from './core/reproductionBundle';

async function main():Promise<void>{
 const [operation,...args]=process.argv.slice(2);
 if(!['preview','create','active-preview','active-apply','active-recover-preview','active-recover'].includes(operation??''))throw new Error('Invalid merge operation');
 const recovery=operation==='active-recover-preview'||operation==='active-recover';
 const active=operation==='active-preview'||operation==='active-apply'||recovery;
 const applying=operation==='create'||operation==='active-apply'||operation==='active-recover';
 const required=['store','workspace','policy',...(recovery?[]:['archive']),...(!active?['output']:[]),...(applying?['confirm']:[])];
 if(args.length!==required.length*2)throw new Error('Invalid merge arguments');
 const flags=new Map<string,string>();
 for(let i=0;i<args.length;i+=2){
  const key=args[i]!,value=args[i+1];
  if(!key.startsWith('--')||!required.includes(key.slice(2))||flags.has(key.slice(2))||!value)throw new Error('Invalid merge arguments');
  flags.set(key.slice(2),value);
 }
 const config=await loadInspectionConfig(flags.get('store')!,flags.get('workspace')!,flags.get('policy')!,recovery);
 const archive=recovery?undefined:await readBundleFile(flags.get('archive')!);
 if(applying){
  const policy=await loadInspectionPolicy(flags.get('policy')!);
  if(JSON.stringify(policy)!==JSON.stringify({patterns:config.patterns,rootPrefixes:config.rootPrefixes}))throw new Error('Inspection policy changed');
 }
 const result=recovery?await recoverActiveHistory(config,flags.get('confirm')):
  active?await mergeActiveHistory(config,archive!,flags.get('confirm')):
  await mergeHistoryArchives(config,archive!,flags.get('output')!,flags.get('confirm'));
 process.stdout.write(JSON.stringify(result)+'\n');
}
if(require.main===module)void main().catch(()=>{
 process.stderr.write('History merge stopped. Check closed source history, archive, policy, destination and confirmation.\n');
 process.exitCode=1;
});
