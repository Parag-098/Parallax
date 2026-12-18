import { loadInspectionConfig, loadInspectionPolicy } from './core/localInspection';
import { importHistoryArchive, inspectHistoryArchive, prepareHistoryArchive, previewHistoryArchiveImport } from './core/historyArchive';
import { readBundleFile, writeNewBundle } from './core/reproductionBundle';
import { importHistorySidecarArchive, inspectHistorySidecarArchive, prepareHistorySidecarArchive, previewHistorySidecarImport } from './core/historySidecarArchive';

async function main():Promise<void>{
 const [operation,...args]=process.argv.slice(2);
 const required:Record<string,string[]>={
  'export-preview':['store','workspace','policy'],
  'selected-export-preview':['store','workspace','policy','sessions'],
  'selected-export':['store','workspace','policy','sessions','output','confirm'],
  'export':['store','workspace','policy','output','confirm'],
  'inspect':['store','workspace','policy','archive'],
  'import-preview':['store','workspace','policy','archive','output'],
  'import':['store','workspace','policy','archive','output','confirm'],
  'sidecar-export-preview':['store','workspace','policy','include'],
  'sidecar-export':['store','workspace','policy','include','output','confirm'],
  'sidecar-inspect':['store','workspace','policy','archive'],
  'sidecar-import-preview':['store','workspace','policy','archive','output'],
  'sidecar-import':['store','workspace','policy','archive','output','confirm']
 };
 if(!operation||!Object.prototype.hasOwnProperty.call(required,operation))throw new Error('Invalid operation');
 const expected=required[operation]!,flags=new Map<string,string>();
 if(args.length!==expected.length*2)throw new Error('Invalid arguments');
 for(let i=0;i<args.length;i+=2){
  const key=args[i]!,value=args[i+1];
  if(!key.startsWith('--')||!expected.includes(key.slice(2))||flags.has(key.slice(2))||!value)throw new Error('Invalid arguments');
  flags.set(key.slice(2),value);
 }
 const config=await loadInspectionConfig(flags.get('store')!,flags.get('workspace')!,flags.get('policy')!);
 const unchanged=async()=>{
  const policy=await loadInspectionPolicy(flags.get('policy')!);
  if(JSON.stringify(policy)!==JSON.stringify({patterns:config.patterns,rootPrefixes:config.rootPrefixes}))throw new Error('Policy changed');
 };
 let result:unknown;
 if(operation==='sidecar-export-preview'||operation==='sidecar-export'){
  const include=flags.get('include')!.split(',');
  if(include.some(item=>!['verification','verification-evidence','memory','causal','task-evidence','activity-evidence','generic-agent-reports'].includes(item))||new Set(include).size!==include.length||
   (include.includes('verification-evidence')||include.includes('causal'))&&!include.includes('verification')||
   (include.includes('task-evidence')||include.includes('activity-evidence'))&&!include.includes('memory'))throw new Error('Invalid sidecar selection');
  const prepared=await prepareHistorySidecarArchive(config,{verification:include.includes('verification'),memory:include.includes('memory'),
   verificationEvidence:include.includes('verification-evidence'),causal:include.includes('causal'),taskEvidence:include.includes('task-evidence'),activityEvidence:include.includes('activity-evidence'),
   genericAgentReports:include.includes('generic-agent-reports')});
  result=prepared.summary;
  if(operation==='sidecar-export'){await unchanged();await writeNewBundle(flags.get('output')!,prepared.bytes,flags.get('confirm')!,config.directory);}
 }else if(operation.startsWith('sidecar-')){
  const bytes=await readBundleFile(flags.get('archive')!);
  if(operation==='sidecar-inspect')result=inspectHistorySidecarArchive(bytes,config,config.workspaceId).summary;
  else if(operation==='sidecar-import-preview')result=await previewHistorySidecarImport(bytes,config,config.workspaceId,flags.get('output')!,config.directory);
  else{await unchanged();result=await importHistorySidecarArchive(bytes,config,config.workspaceId,flags.get('output')!,config.directory,flags.get('confirm')!);}
 }else if(operation==='selected-export-preview'||operation==='selected-export'){
  const sessions=flags.get('sessions')!.split(',');
  const prepared=await prepareHistoryArchive(config,()=>false,undefined,false,sessions);
  result={...prepared.summary,selectedSessionIds:[...sessions].sort(),sidecarsIncluded:false};
  if(operation==='selected-export'){
   await unchanged();await writeNewBundle(flags.get('output')!,prepared.bytes,flags.get('confirm')!,config.directory);
  }
 }else if(operation==='export-preview'||operation==='export'){
  const prepared=await prepareHistoryArchive(config);result=prepared.summary;
  if(operation==='export'){
   await unchanged();await writeNewBundle(flags.get('output')!,prepared.bytes,flags.get('confirm')!,config.directory);
  }
 }else{
  const bytes=await readBundleFile(flags.get('archive')!);
  if(operation==='inspect')result=inspectHistoryArchive(bytes,config,config.workspaceId).summary;
  else if(operation==='import-preview')result=await previewHistoryArchiveImport(bytes,config,config.workspaceId,flags.get('output')!,config.directory);
  else{
   await unchanged();
   result=await importHistoryArchive(bytes,config,config.workspaceId,flags.get('output')!,config.directory,flags.get('confirm')!);
  }
 }
 process.stdout.write(JSON.stringify(result)+'\n');
}
if(require.main===module)void main().catch(()=>{
 process.stderr.write('Parallax history archive operation stopped. Check the policy, history completeness, destination and confirmation.\n');
 process.exitCode=1;
});
