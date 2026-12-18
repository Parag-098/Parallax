import type { InspectionConfig } from './localInspection';
import { decodeGenericAgentSlot, GenericAgentReport } from './genericAgentReports';
import { inspectHistorySidecarArchive } from './historySidecarArchive';

export const isDeletionGenericFile=(name:string)=>/^generic-agent-reports-v1\/(?:0|[1-9][0-9]{0,3})\.json$/.test(name)&&
 Number(name.slice(name.lastIndexOf('/')+1,-5))<2000;

export const deletionGenericReport=decodeGenericAgentSlot;

/** Reuse the portable validator for exact event identity, visibility and privacy. */
export function validateDeletionGeneric(reports:GenericAgentReport[],archiveBytes:Buffer,config:InspectionConfig):void{
 if(!reports.length)return;
 const envelope=Buffer.from(JSON.stringify({schemaVersion:7,kind:'parallax-history-sidecars',
  history:JSON.parse(archiveBytes.toString('utf8')) as unknown,verification:null,memory:null,
  tasks:[],terminals:[],debug:[],genericAgentReports:reports,omitted:{verification:0,memory:0,genericAgentReports:0}}));
 inspectHistorySidecarArchive(envelope,config,config.workspaceId);
}
