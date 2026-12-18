import { loadInspectionConfig, loadInspectionPolicy } from './core/localInspection';
import { manageRecordedCheckpoint } from './core/managedCheckpoint';
import { manageExperimentArchive } from './core/managedExperimentArchive';
import { manageMemory } from './core/managedMemory';
import { readBundleFile } from './core/reproductionBundle';
import { compactStorage } from './core/storageCompaction';
import { manageStorageGarbageCollection } from './core/storageGarbageCollection';
import { manageGenericAgentReport } from './core/genericAgentReports';
import { deleteHistorySessions, restoreDeletedHistory } from './core/historySessionDeletion';

async function main():Promise<void>{
 const [operation,...args]=process.argv.slice(2);
 const genericReport=operation==='agent-report-preview'||operation==='agent-report';
 const experimentOperations=['experiment-archive-preview','experiment-archive','experiment-restore-preview','experiment-restore'];
 const experiment=experimentOperations.includes(operation??'');
 const memoryOperations=['memory-add-preview','memory-add','memory-remove-preview','memory-remove'];
 const memory=memoryOperations.includes(operation??'');
 const compaction=operation==='storage-compact-preview'||operation==='storage-compact';
 const deletion=operation==='storage-delete-preview'||operation==='storage-delete';
 const deletionRestore=operation==='storage-delete-restore-preview'||operation==='storage-delete-restore';
 const gc=/^storage-(quarantine|restore|purge)(-preview)?$/.exec(operation??'');
 const required=deletion?['store','workspace','policy','backup','sessions']:deletionRestore?['store','workspace','policy','backup']:
  genericReport?['store','workspace','policy','request']:gc?['store','workspace','policy','quarantine']:compaction?['store','workspace','policy','output']:
  memory?['store','workspace','policy',operation!.startsWith('memory-add')?'request':'id']:
  experiment?['store','workspace','policy','experiment']:['store','workspace','policy','session','sequence','name'];
 if(operation==='agent-report'||operation==='checkpoint-create'||operation==='experiment-archive'||operation==='experiment-restore'||operation==='memory-add'||operation==='memory-remove'||operation==='storage-compact'||operation==='storage-delete'||operation==='storage-delete-restore'||gc&&!gc[2])required.push('confirm');
 else if(operation!=='checkpoint-preview'&&!genericReport&&!experiment&&!memory&&!compaction&&!gc&&!deletion&&!deletionRestore)throw new Error('Unknown management operation');
 if(args.length!==required.length*2)throw new Error('Invalid management arguments');
 const flags=new Map<string,string>();
 for(let i=0;i<args.length;i+=2){
  const key=args[i]!,value=args[i+1];
  if(!key.startsWith('--')||!required.includes(key.slice(2))||flags.has(key.slice(2))||!value)
   throw new Error('Invalid management arguments');
  flags.set(key.slice(2),value);
 }
 const config=await loadInspectionConfig(flags.get('store')!,flags.get('workspace')!,flags.get('policy')!,false,deletionRestore);
 if(deletion||deletionRestore){
  const ensurePolicy=async()=>{
   const policy=await loadInspectionPolicy(flags.get('policy')!);
   if(JSON.stringify(policy)!==JSON.stringify({patterns:config.patterns,rootPrefixes:config.rootPrefixes}))throw new Error('Inspection policy changed');
  };
  const result=deletion?await deleteHistorySessions(config,flags.get('backup')!,flags.get('sessions')!.split(','),flags.get('confirm'),ensurePolicy):
   await restoreDeletedHistory(config,flags.get('backup')!,flags.get('confirm'),ensurePolicy);
  process.stdout.write(JSON.stringify({schemaVersion:1,operation,...result})+'\n');return;
 }
 if(genericReport){
  const input:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readBundleFile(flags.get('request')!,4096)));
  const ensurePolicy=async()=>{
   const policy=await loadInspectionPolicy(flags.get('policy')!);
   if(JSON.stringify(policy)!==JSON.stringify({patterns:config.patterns,rootPrefixes:config.rootPrefixes}))throw new Error('Inspection policy changed');
  };
  const result=await manageGenericAgentReport(config,input,flags.get('confirm'),ensurePolicy);
  process.stdout.write(JSON.stringify({schemaVersion:1,operation,...result})+'\n');return;
 }
 if(gc){
  const ensurePolicy=async()=>{
   const policy=await loadInspectionPolicy(flags.get('policy')!);
   if(JSON.stringify(policy)!==JSON.stringify({patterns:config.patterns,rootPrefixes:config.rootPrefixes}))throw new Error('Inspection policy changed');
  };
  const result=await manageStorageGarbageCollection(config,flags.get('quarantine')!,
   gc[1] as 'quarantine'|'restore'|'purge',flags.get('confirm'),ensurePolicy);
  process.stdout.write(JSON.stringify({...result,schemaVersion:1,operation})+'\n');return;
 }
 if(compaction){
  const ensurePolicy=async()=>{
   const policy=await loadInspectionPolicy(flags.get('policy')!);
   if(JSON.stringify(policy)!==JSON.stringify({patterns:config.patterns,rootPrefixes:config.rootPrefixes}))throw new Error('Inspection policy changed');
  };
  const result=await compactStorage(config,flags.get('output')!,flags.get('confirm'),()=>false,ensurePolicy);
  process.stdout.write(JSON.stringify({schemaVersion:1,operation,...result})+'\n');return;
 }
 if(memory){
  const add=operation!.startsWith('memory-add');
  const input=add?JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await readBundleFile(flags.get('request')!,65536))) as unknown:flags.get('id')!;
  const ensurePolicy=async()=>{
   const policy=await loadInspectionPolicy(flags.get('policy')!);
   if(JSON.stringify(policy)!==JSON.stringify({patterns:config.patterns,rootPrefixes:config.rootPrefixes}))throw new Error('Inspection policy changed');
  };
  if(flags.has('confirm'))await ensurePolicy();
  const result=await manageMemory(config,add?'add':'remove',input,flags.get('confirm'),flags.has('confirm')?ensurePolicy:undefined);
  process.stdout.write(JSON.stringify({schemaVersion:1,operation,...result})+'\n');return;
 }
 if(experiment){
  const result=await manageExperimentArchive(config,flags.get('experiment')!,operation!.startsWith('experiment-archive'),flags.get('confirm'));
  process.stdout.write(JSON.stringify({schemaVersion:1,operation,...result})+'\n');return;
 }
 const sequence=flags.get('sequence')!;
 if(!/^\d+$/.test(sequence))throw new Error('Invalid sequence');
 const result=await manageRecordedCheckpoint(config,{sessionId:flags.get('session')!,sequence:Number(sequence),name:flags.get('name')!},
  operation==='checkpoint-create'?flags.get('confirm'):undefined);
 process.stdout.write(JSON.stringify({schemaVersion:1,operation,...result})+'\n');
}
if(require.main===module)void main().catch(()=>{
 process.stderr.write('Parallax management operation stopped. Check the preview, confirmation and storage lock.\n');
 process.exitCode=1;
});
