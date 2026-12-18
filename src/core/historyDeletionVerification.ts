import { inspectHistoryArchive } from './historyArchive';
import { inspectHistorySidecarArchive } from './historySidecarArchive';
import type { InspectionConfig } from './localInspection';
import { canonicalManifestFingerprint, summarizeVerificationEntries, validateVerificationEntry,
 validateVerificationHistoryLink, VerificationEntry, VerificationHistoryLink } from './verification';
import { validateVerificationEvidence, VerificationEvidence } from './verificationEvidence';
import { replayContentReferences } from './reconstruct';
import { containsLikelySecret } from './secretDetection';

export const VERIFICATION_FILES=['verification/verification-v1.jsonl',
 'verification/verification-history-links-v1.jsonl','verification/verification-evidence-v1.jsonl'] as const;
export const isDeletionVerificationFile=(name:string)=>VERIFICATION_FILES.some(file=>file===name);
const render=(rows:unknown[])=>Buffer.from(rows.map(row=>JSON.stringify(row)+'\n').join(''));
function rows<T>(bytes:Buffer|undefined,limit:number,validate:(v:unknown)=>asserts v is T):T[]{
 if(!bytes)return [];
 if(bytes.length>8*1024*1024)throw new Error('Verification sidecar exceeds its limit');
 const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
 if(text&&!text.endsWith('\n'))throw new Error('Incomplete verification sidecar');
 const lines=text?text.slice(0,-1).split('\n'):[];
 if(lines.length>limit||lines.some(line=>!line))throw new Error('Invalid verification sidecar rows');
 return lines.map(line=>{const value:unknown=JSON.parse(line);validate(value);
  if(JSON.stringify(value)!==line)throw new Error('Noncanonical verification sidecar');return value;});
}

/** Partition only fully linked runs. The original bytes remain the recovery source. */
export function planDeletionVerification(files:ReadonlyMap<string,Buffer>,archiveBytes:Buffer,config:InspectionConfig){
 for(const name of files.keys())if(!isDeletionVerificationFile(name))throw new Error('Unsupported verification sidecar');
 if(!files.size)return {runIds:[] as string[],after:new Map<string,Buffer>()};
 const entries=rows<VerificationEntry>(files.get(VERIFICATION_FILES[0]),5000,validateVerificationEntry);
 const links=rows<VerificationHistoryLink>(files.get(VERIFICATION_FILES[1]),10000,validateVerificationHistoryLink);
 const evidence=rows<VerificationEvidence>(files.get(VERIFICATION_FILES[2]),2500,validateVerificationEvidence);
 if([...entries,...links,...evidence].some(row=>row.workspaceId!==config.workspaceId))throw new Error('Foreign verification sidecar');
 const runs=summarizeVerificationEntries(entries),byRun=new Map(runs.map(run=>[run.runId,run]));
 const byLink=new Map<string,VerificationHistoryLink>(),seenEvidence=new Set<string>();
 for(const link of links){
  const run=byRun.get(link.runId),key=link.runId+':'+link.phase;
  if(!run?.sessionId||link.sessionId!==run.sessionId||link.rootCount!==1||byLink.has(key))
   throw new Error('Ambiguous verification history link');
  byLink.set(key,link);
 }
 for(const item of evidence){
  if(!byRun.get(item.runId)?.endedAt||seenEvidence.has(item.runId))throw new Error('Unlinked verification evidence');
  seenEvidence.add(item.runId);
 }
 for(const run of runs){
  const before=byLink.get(run.runId+':before'),after=byLink.get(run.runId+':after');
  if(!run.sessionId||!run.endedAt||!run.before.complete||run.before.omitted||!run.after?.complete||run.after.omitted||
   !before||!after||before.sequence>after.sequence||before.fingerprint!==run.before.fingerprint||
   after.fingerprint!==run.after.fingerprint||containsLikelySecret(run.profileId))
   throw new Error('Verification run lacks exact session endpoints');
 }
 const archive=inspectHistoryArchive(archiveBytes,config,config.workspaceId).archive;
 const sessions=new Map(archive.sessions.map(session=>[session.session.id,session]));
 const selected=new Set(runs.filter(run=>run.sessionId&&sessions.has(run.sessionId)).map(run=>run.runId));
 let budget=5_000_000;
 for(const run of runs){
  if(!selected.has(run.runId))continue;
  const session=sessions.get(run.sessionId!)!;
  for(const phase of ['before','after'] as const){
   const link=byLink.get(run.runId+':'+phase)!,state=phase==='before'?run.before:run.after!;
   if(link.sequence<session.baseline.sequence||link.sequence>session.events.length||
    (budget-=session.events.length)<0)throw new Error('Verification endpoint exceeds history validation bounds');
   const refs=replayContentReferences(session.events,link.sequence,session.baseline.files,session.baseline.sequence);
   if([...refs.keys()].some(name=>/^@[a-f0-9]{12}\//i.test(name))||refs.size!==state.files||
    canonicalManifestFingerprint(Object.fromEntries(refs))!==state.fingerprint)
    throw new Error('Verification endpoint does not match history');
  }
 }
 const chosenEntries=entries.filter(row=>selected.has(row.runId)),chosenLinks=links.filter(row=>selected.has(row.runId));
 const chosenEvidence=evidence.filter(row=>selected.has(row.runId));
 if(selected.size){
  const envelope=Buffer.from(JSON.stringify({schemaVersion:3,kind:'parallax-history-sidecars',
   history:JSON.parse(archiveBytes.toString('utf8')) as unknown,verification:{entries:chosenEntries,links:chosenLinks,evidence:chosenEvidence},
   memory:null,omitted:{verification:0,memory:0}}));
  inspectHistorySidecarArchive(envelope,config,config.workspaceId);
 }
 const after=new Map<string,Buffer>();
 for(const [name] of files){
  const kept=name===VERIFICATION_FILES[0]?entries:name===VERIFICATION_FILES[1]?links:evidence;
  after.set(name,render(kept.filter(row=>!selected.has(row.runId))));
 }
 return {runIds:[...selected].sort(),after};
}
