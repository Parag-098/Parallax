import { createHash } from 'crypto';
import { ExperimentWorkspaceManager, ManagedExperimentWorkspace } from './experimentWorkspaces';
import type { InspectionConfig } from './localInspection';

/** Archive or restore catalog metadata without changing any experiment files. */
export async function manageExperimentArchive(config:InspectionConfig,id:string,archived:boolean,confirmation?:string){
  if(typeof archived!=='boolean'||confirmation!==undefined&&!/^[a-f0-9]{64}$/.test(confirmation))
    throw new Error('Invalid experiment archive request');
  const manager=new ExperimentWorkspaceManager(config.directory);
  const targetStatus=archived?'archived':'ready';
  const describe=(item:ManagedExperimentWorkspace,ownershipKey:string)=>{
    if(item.workspaceId!==config.workspaceId||!['ready','archived'].includes(item.status)||item.status===targetStatus)
      throw new Error('Experiment is unavailable or already in the requested state');
    // Bind the reviewed state to this exact store and target, including its private location.
    const digest=createHash('sha256').update(JSON.stringify([item.workspaceId,item.id,item.root,item.runId,
      item.phase,item.fingerprint,item.createdAt,item.status,item.name??null,ownershipKey,targetStatus])).digest('hex');
    return {id:item.id,status:item.status,targetStatus,fingerprint:item.fingerprint,confirmation:digest};
  };
  const inspected=await manager.inspect(id),preview=describe(inspected.workspace,inspected.ownershipKey);
  if(confirmation===undefined)return preview;
  if(preview.confirmation!==confirmation)throw new Error('Experiment changed since preview');
  let reviewed:ReturnType<typeof describe>|undefined;
  const updated=await manager.setArchived(id,archived,(current,ownershipKey)=>{
    reviewed=describe(current,ownershipKey);
    if(reviewed.confirmation!==confirmation)throw new Error('Experiment changed since preview');
  });
  if(!reviewed||updated.status!==targetStatus)throw new Error('Experiment archive state could not be confirmed');
  return {id:updated.id,status:updated.status,targetStatus,fingerprint:updated.fingerprint,changed:true};
}
