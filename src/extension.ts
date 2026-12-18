import * as vscode from 'vscode';
import { showParallaxOnboarding } from './onboarding';
import { auditContentStorage } from './core/contentStorageAudit';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs/promises';
import { randomUUID } from 'crypto';
import { contentQuotaBytes, HistoryStore } from './core/store';
import { HistoryEventInput, HistoryEventSequencer } from './core/eventSequencer';
import { inventoryWorkspace } from './core/inventory';
import { readBoundedWorkspaceFile, workspaceFileMetadata, WorkspaceFileError } from './core/boundedWorkspaceFile';
import { isLinuxExperimentWorkspace, isNativeWorkspaceUri } from './core/nativeWorkspaceUri';
import { HistoryEvent, Session, Snapshot } from './core/model';
import { decodeUtf8Text, hashContent, isSupportedText } from './core/content';
import { containsLikelySecret } from './core/secretDetection';
import { isExcluded, isExcludedDirectory, isRestorePathExcluded, visibleRename } from './core/excludes';
import { replayContentReferences } from './core/reconstruct';
import { HistoricalFileReader } from './core/historicalFileReader';
import { WorkspaceReferenceCancelledError, WorkspaceReferenceReader } from './core/workspaceReferenceReader';
import { createHistoricalPathVisibility, isHistoricalPathVisible } from './core/historicalPathAccess';
import { asGitApi, GitAwareness, type GitTransition } from './core/git';
import { compareText } from './core/diff';
import { InterruptedRestoreFile, inspectRestoreArtifacts, prepareRecoveryContents, planInterruptedWorkspaceRestore, readRestoreCurrentFile, removeRestoreBackupFile, removeRestoreTemporaryFile, restoreBackupDirectoryPath, restoreExecutionContextMatches, restoreFile, restoreTemporaryPath, restoreWorkspaceGroups, RestoreExecutionContext, WorkspaceRestoreEntry } from './core/restore';
import { disposeWindowsWorkspaceRestores } from './core/windowsWorkspaceRestorePool';
import { deleteHistorySessions, restoreDeletedHistory } from './core/historySessionDeletion';
import { isHistoryDeletionBackupLocation, validHistoryDeletionBackupName, verifyHistoryDeletionLocations } from './core/historyDeletionUiPolicy';
import { RestoreJournal, RestoreJournalStore } from './core/restoreJournal';
import { SerialQueue, settleAll } from './core/serial';
import { isWebviewMessage } from './core/protocol';
import { extensionSettingsQuery } from './core/extensionSettings';
import { VerificationStore, VerificationHistoryLink, VerificationRunStarted, VerificationRunCompleted, RecoveryVerificationReference, matchesRecoveryVerificationReference, canonicalManifestFingerprint, createVerificationState, verificationStateRelation } from './core/verification';
import { parseVerificationProfiles, resolveVerificationWorkingDirectory, verificationProfileFingerprint } from './core/verificationExecution';
import { attachVerificationMutations, runVerificationWithEvidence } from './core/verificationEvidence';
import { watchVerificationMutations } from './verificationMutationWatch';
import { collectVerificationManifest, verificationInventoryOmissions } from './core/verificationManifest';
import { assertVerifiedWorkspaceLineage, isVerifiedWorkspacePath, locateVerifiedWorkspacePaths, verificationRootPrefixes, verifiedRecoveryPaths } from './core/verifiedWorkspaceLocator';
import { compareWithLastKnownWorkingState, LastKnownWorkingState, latestPassingState, VerificationManifestPathDiff } from './core/lastKnownWorkingState';
import { isManagedLastKnownWorkingStatePreviewRoot, LAST_KNOWN_WORKING_STATE_PREVIEW_MARKER, LastKnownWorkingStatePreviewMarker, parseLastKnownWorkingStatePreviewMarker, readLastKnownWorkingStatePreviewChildMarker, readLastKnownWorkingStatePreviewMarker, workspaceRecordingEnabled } from './core/lastKnownWorkingStatePreview';
import { CausalMaterializationError, materializeVerificationEndpoint } from './core/causalRewind';
import { materializeVerifiedMultiRootPreview } from './core/verifiedWorkspaceMaterialization';
import { TaskActivityStore, TaskActivityStarted, TaskOutcome, normalizeTaskCategory, taskActivityForSession, taskOutcomeFromExitCode } from './core/taskActivity';
import { DiagnosticActivityStore, DiagnosticObservation, DiagnosticUriCandidateWindow, MAX_DIAGNOSTICS_PER_OBSERVATION, MAX_DIAGNOSTICS_PER_URI, diagnosticActivityForSession } from './core/diagnosticActivity';
import { AgentActivityStore, AgentTurnSummary, agentActivityForWorkspace } from './core/agentActivity';
import { codexHookSetupSnippet } from './core/codexHookSetup';
import { claudeHookSetupSnippet } from './core/claudeHookSetup';
import { copilotHookSetupSnippet } from './core/copilotHookSetup';
import { clineHookSetupFiles } from './core/clineHookSetup';
import { cursorHookSetupSnippet } from './core/cursorHookSetup';
import { grokTerminalHookSetupSnippet } from './core/grokTerminalHookSetup';
import { CopilotSessionBoundaryStore } from './core/copilotSessionBoundaries';
import { ClineTaskBoundaryStore } from './core/clineTaskBoundaries';
import { CursorSessionBoundaryStore, GrokTerminalBoundaryStore } from './core/cursorSessionBoundaries';
import { CLAUDE_BOUNDARY_LIMIT, ClaudeSessionBoundaryStore } from './core/claudeSessionBoundaries';
import { HistorySearchCancelledError, HistorySearchCursor, HistorySearchResult, parseHistorySearchQuery, searchHistoryPage } from './core/historySearch';
import { ContentSearchCursor, HistoricalContentLimit, HistoricalContentSearchPage, HistoricalContentSearchResult, searchHistoricalContent, searchHistoricalContentPage } from './core/historicalContentSearch';
import { applySelectiveRecoveryHunks, createSelectiveRecoveryPlan, createSelectiveRecoveryPreview, MAX_SELECTIVE_RECOVERY_CONTENT_BYTES } from './core/selectiveRecovery';
import { groupSelectiveRecoveryHunksBySymbol } from './core/selectiveRecoverySymbols';
import { applySymbolRecovery, createSymbolRecoveryPlan } from './core/symbolSelectiveRecovery';
import { assertSafeRestorePath } from './core/pathSafety';
import { analyzeSessionRiskSignals, normalizeRiskAnalysisPolicy, readRecentRiskEvents, RiskSignal } from './core/riskAnalysis';
import { RiskContentScanCancelledError } from './core/riskContent';
import { reviewIntroducedCredentials } from './core/credentialChangeReview';
import { auditHistoricalPrivacy } from './core/historicalPrivacyAudit';
import { isMigrationSqlCandidate } from './core/migrationRisk';
import { isAlembicMigrationCandidate } from './core/alembicMigrationRisk';
import { reviewIntroducedMigrations } from './core/migrationChangeReview';
import { DependencyReviewCancelledError, isPythonRequirementsPath, reviewProhibitedDependencies, validateProhibitedDependencies, validateProhibitedPythonDependencies } from './core/dependencyRisk';
import { TemporalSymbolSearchCancelledError } from './core/temporalSymbolParser';
import { TemporalSymbolLimit, TemporalSymbolSearchPage, TemporalSymbolSearchResult, searchHistoricalSymbol } from './core/temporalSymbolSearch';
import { DevelopmentMemoryStore, MemoryEvidence, MEMORY_CATEGORIES, searchMemoryNotes, exportMemoryNotes } from './core/developmentMemory';
import { createMemoryActivityResolver, createMemoryCausalResolver, createMemoryTaskResolver, memoryEventKey, visibleMemoryCausalReport, visibleMemoryEventKeys, workspaceMemoryDebugObservations, workspaceMemoryTaskRuns, workspaceMemoryTerminalRuns } from './core/developmentMemoryEvidence';
import { CheckpointActivityTracker, CheckpointSuggestionClaims, CheckpointTransitionClaims, CheckpointTrigger, checkpointTransitions, checkpointTriggerEnabled, verifiedCheckpointSuggestion } from './core/checkpointSuggestions';
import { checkpointBrowserPage } from './core/checkpointBrowser';
import { PreviewTrackingState, PreviewTrackingStore } from './core/previewTrackingStore';
import { assertStableStorageIdentity, sameStableStorageIdentity } from './core/storageIdentity';
import { runBaselineAttempts } from './core/baselineAttempts';
import { buildRegressionInvestigation, RegressionInvestigation } from './core/regressionInvestigation';
import { readUnifiedBlackBoxPage, UnifiedBlackBoxCursor } from './core/unifiedBlackBox';
import type { AgentBoundaryObservation } from './core/workflowViewTypes';
import { RefreshableReadCache } from './core/refreshableReadCache';
import { readMutationAttribution, regressionMutationAttribution } from './core/mutationAttributionSources';
import type { MutationAttribution } from './core/mutationAttribution';
import { LinuxExperimentProvider, validateExperimentTarget } from './core/linuxExperiment';
import { WslExperimentProvider } from './core/wslExperiment';
import { CausalExperimentTarget, describeRegressionExperiment, resolveCausalPythonProfile, runRegressionExperiment } from './core/causalExperiment';
import { analyzeHistoricalChangeImpact, analyzeHistoricalSemanticLineages, historicalDependencyGraph, semanticRecoverySources, runSemanticRecoveryWorker } from './core/changeImpact';
import { summarizeDevelopmentSession } from './core/developmentSummary';
import { deriveDevelopmentKnowledge, deriveProjectKnowledge } from './core/developmentKnowledge';
import { ManualAgentTaskStore, ManualTaskPoint, validManualTaskLabel } from './core/manualAgentTasks';
import { LocalInspection } from './core/localInspection';
import { prepareBundle, readBundleFile, writeNewBundle } from './core/reproductionBundle';
import { createBundleWorkspace, previewBundleWorkspace } from './core/bundleWorkspace';
import { renderReproductionReport } from './core/reproductionReport';
import { bundleCandidates } from './core/bundleCandidates';
import { importHistoryArchive, prepareHistoryArchive, previewHistoryArchiveImport } from './core/historyArchive';
import { localDayBounds, summarizeDevelopmentDay } from './core/dailyDevelopmentSummary';
import { AiEvidence, assertLocalAiHost, OllamaEvidenceProvider, parseLocalSearchTerms, validateLocalAiConfiguration, validateLocalSearchQuestion } from './core/localAi';
import { compareHistoricalSymbols } from './core/historicalSymbolHistory';
import { CROSS_FILE_MAX_PATHS, findCrossFileDeclarationCandidates } from './core/crossFileDeclarationCandidates';
import { AgentRiskSignal, analyzeAgentRiskSignals, validateAgentRiskPolicy } from './core/agentRiskSignals';
import { visibleHistoricalEventIds } from './core/historicalVisibility';
import { EXPERIMENT_WORKSPACE_MARKER, ExperimentWorkspaceManager, isManagedExperimentWorkspaceRoot, ManagedExperimentWorkspace, validExperimentName, parseExperimentWorkspaceBudget } from './core/experimentWorkspaces';
import { prepareCodexExperimentLaunch } from './core/codexExperimentLaunch';
import { prepareClaudeExperimentLaunch } from './core/claudeExperimentLaunch';
import { compareExperimentPerformance, parseExperimentPerformanceProfiles } from './core/experimentPerformance';
import { measureExperimentTextChanges } from './core/experimentMetrics';
import { listConfigurationHistory } from './core/configurationHistory';
import { CausalResultStore, StoredCausalResult } from './core/causalResults';
import { buildCausalChangePlan, CausalChangePlan, createCausalRecoveryTarget } from './core/causalChangePlan';
import { TerminalActivityStore, TerminalActivityStarted } from './core/terminalActivity';
import { DebugActivityStore, DebugObservation } from './core/debugActivity';
import { CodexToolActivityStore } from './core/codexToolActivity';
import { measureWorkspaceStorage } from './core/workspaceOverview';
import { compareHistoricalStates, HistoricalPoint } from './core/historicalStateComparison';
import { createWorkspaceSelectiveRecoveryPlan, applyWorkspaceSelectiveRecovery, readWorkspaceSelectiveCurrent, WorkspaceSelectivePlan } from './core/workspaceSelectiveRecovery';

let session: Session | undefined; let store: HistoryStore | undefined; let restoreJournalStore:RestoreJournalStore|undefined; let seq=0; let eventSequencer:HistoryEventSequencer|undefined; let recording=false; let stopping=false; let snapshotTimer: NodeJS.Timeout | undefined;let checkpointTimer:NodeJS.Timeout|undefined;
let viewedSessionId:string|undefined;let sessionReady:Promise<void>=Promise.resolve();let deactivated=false;let shuttingDown=false;let baselineInProgress=false;let baselineChanged=false;let workspaceGeneration=0;let activeContext:vscode.ExtensionContext|undefined;let provider:TimelineProvider|undefined;const workspaceTransitions=new SerialQueue();
let isolatedPreviewWorkspace=false,workspaceTransitioning=false;let workspaceTransitionsPending=0;
const recordingTransitions=new SerialQueue();
const workspaceResources:vscode.Disposable[]=[];let globalsRegistered=false;
const taskActivitySubscriptions:vscode.Disposable[]=[];
const pending=new Map<string,{timer:NodeJS.Timeout;uri:vscode.Uri;kind:'create'|'modify'|'delete';historyPath:string}>(); const lastHash=new Map<string,string>();const recentDeletes=new Map<string,number>();const confirmedDeletes=new Map<string,true>();
const inFlight=new Set<Promise<void>>();
const activeVerificationCancellations=new Set<vscode.CancellationTokenSource>();
const activeVerificationTasks=new Set<Promise<void>>();
const activeExperimentCancellations=new Set<vscode.CancellationTokenSource>();
const activeExperimentTasks=new Set<Promise<void>>();
const historicalFileReader=new HistoricalFileReader();
const workspaceReferenceReader=new WorkspaceReferenceReader();
let recoveringRestore=false;const promptedRestoreTransactions=new Set<string>();
let testNextRecordAppendFailure:{path:string;contentHash:string}|undefined;
let testLkwWorkspaceIdentityChanged=false;let testRestoreExclusionChangePath:string|undefined;
const taskActivityQueue=new SerialQueue();
const terminalActivityQueue=new SerialQueue();
const debugActivityQueue=new SerialQueue();
let debugCaptureGeneration=0;
const activeDebugCaptures=new Map<string,{store:DebugActivityStore;started:DebugObservation;saved:boolean;generation:number}>();
const activeTerminalCaptures=new Map<vscode.TerminalShellExecution,{store:TerminalActivityStore;started:TerminalActivityStarted}>();
const activeTaskCaptures=new Map<vscode.TaskExecution,{store:TaskActivityStore;started:TaskActivityStarted;outcome?:TaskOutcome;exitCode?:number}>();
const diagnosticActivityQueue=new SerialQueue();const diagnosticCandidateWindow=new DiagnosticUriCandidateWindow<vscode.Uri>();let diagnosticTimer:NodeJS.Timeout|undefined;
const CODEX_TOOL_CONTROL='codex-tool-control-v1.json';const AGENT_HOOK_DIR='black-box';const AGENT_HOOK_CONFIG='codex-hook-config-v1.json';const AGENT_HOOK_CONTROL='agent-hook-control-v1.json';let agentHookControlTimer:NodeJS.Timeout|undefined;let agentActivityRefreshTimer:NodeJS.Timeout|undefined;let agentHookControlWork:Promise<void>=Promise.resolve();let agentHookControlDirectory:string|undefined;
function track(promise:Promise<void>):void{inFlight.add(promise);void promise.catch(error=>console.error('Parallax capture failed',error)).finally(()=>inFlight.delete(promise));}
let eventPipeline:Promise<void>=Promise.resolve();
function schedule<T>(task:()=>Promise<T>):Promise<T>{const operation=eventPipeline.then(task);eventPipeline=operation.then(()=>undefined,()=>undefined);track(operation.then(()=>undefined));return operation;}
function enqueue(task:()=>Promise<void>):void{void schedule(task).catch(error=>console.error('Parallax event pipeline failed',error));}
function secretDetectionEnabled():boolean{return vscode.workspace.getConfiguration('parallax').get<boolean>('secretDetectionEnabled',true);}
function restoreContainsLikelySecret(...contents:(string|undefined)[]):boolean{return secretDetectionEnabled()&&contents.some(content=>content!==undefined&&containsLikelySecret(content));}
function assertRestoreContentsPassSecretDetection(...contents:(string|undefined)[]):void{if(restoreContainsLikelySecret(...contents))throw new Error('Restore stopped because content resembles a credential while secret detection is enabled. No files were changed.');}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
 context.subscriptions.push({dispose:disposeWindowsWorkspaceRestores});
 activeContext=context;
 context.subscriptions.push(historicalFileReader,workspaceReferenceReader);
 context.subscriptions.push(
  vscode.commands.registerCommand('parallax.addDevelopmentNote',()=>addDevelopmentNote()),
  vscode.commands.registerCommand('parallax.showDevelopmentNotes',()=>showDevelopmentNotes()),
  vscode.commands.registerCommand('parallax.exportDevelopmentMemory',()=>exportOrPruneDevelopmentMemory('export')),
  vscode.commands.registerCommand('parallax.pruneDevelopmentMemory',()=>exportOrPruneDevelopmentMemory('prune')),
  vscode.commands.registerCommand('parallax.startManualAgentTask',()=>manageManualAgentTask('start')),
  vscode.commands.registerCommand('parallax.showManualAgentTasks',()=>manageManualAgentTask('review')),
  vscode.commands.registerCommand('parallax.exportFileHistory',()=>manageFileHistoryArchive('export')),
  vscode.commands.registerCommand('parallax.exportSelectedFileHistory',()=>manageFileHistoryArchive('export-selected')),
  vscode.commands.registerCommand('parallax.importFileHistory',()=>manageFileHistoryArchive('import')),
  vscode.commands.registerCommand('parallax.deleteClosedHistorySessions',()=>manageClosedHistoryDeletion('delete')),
  vscode.commands.registerCommand('parallax.restoreDeletedHistory',()=>manageClosedHistoryDeletion('restore')),
  vscode.commands.registerCommand('parallax.exportBugBundle',()=>manageBugBundle('export')),
  vscode.commands.registerCommand('parallax.importBugBundle',()=>manageBugBundle('import')),
 );
 let roots=vscode.workspace.workspaceFolders??[],signature=workspaceRootSignature(roots),isPreview=false;
 do{roots=vscode.workspace.workspaceFolders??[];signature=workspaceRootSignature(roots);isPreview=await isIsolatedLastKnownWorkingStateWorkspace(roots);}while(signature!==workspaceRootSignature(vscode.workspace.workspaceFolders??[]));
 isolatedPreviewWorkspace=isPreview;
 context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(()=>{if(shuttingDown||deactivated)return;workspaceTransitionsPending++;workspaceTransitioning=true;isolatedPreviewWorkspace=true;void refreshAgentHookControl(context);void workspaceTransitions.run(()=>reconfigureWorkspace(context)).then(()=>{if(!isolatedPreviewWorkspace&&!shuttingDown&&!deactivated)void showParallaxOnboarding(context,true,recordingControlsAvailable).catch(error=>console.error('Parallax onboarding failed',error));}).catch(error=>console.error('Could not reconfigure Parallax after workspace root change',error)).finally(()=>{workspaceTransitionsPending=Math.max(0,workspaceTransitionsPending-1);workspaceTransitioning=workspaceTransitionsPending>0;void refreshAgentHookControl(context);});}));
  registerGlobal(context);initializeWorkspace(context);if(!isolatedPreviewWorkspace)void showParallaxOnboarding(context,true,recordingControlsAvailable).catch(error=>console.error('Parallax onboarding failed',error));void refreshAgentHookControl(context);agentHookControlTimer=setInterval(()=>void refreshAgentHookControl(context),5000);agentActivityRefreshTimer=setInterval(()=>void provider?.refreshAgentActivity(),15000);context.subscriptions.push({dispose:()=>{if(agentHookControlTimer)clearInterval(agentHookControlTimer);if(agentActivityRefreshTimer)clearInterval(agentActivityRefreshTimer);}});if(isolatedPreviewWorkspace)void vscode.window.showInformationMessage('This is a temporary Last Known Working State copy. Parallax recording is disabled here. This copy is editable and is not a security sandbox.');
}
function recordingControlsAvailable():boolean{return !isolatedPreviewWorkspace&&!workspaceTransitioning&&!shuttingDown&&!deactivated;}
function registerGlobal(context:vscode.ExtensionContext):void{if(globalsRegistered)return;globalsRegistered=true;
 context.subscriptions.push(vscode.commands.registerCommand('parallax.auditHistoricalPrivacy',()=>auditHistoricalPrivacyCommand()));
 context.subscriptions.push(
  vscode.commands.registerCommand('parallax.copyClaudeHookSetup',()=>copyClaudeHookSetup(context)),
  vscode.commands.registerCommand('parallax.copyCopilotHookSetup',()=>copyAdditionalHookSetup(context,'copilot-cli')),
  vscode.commands.registerCommand('parallax.copyClineHookSetup',()=>copyAdditionalHookSetup(context,'cline')),
  vscode.commands.registerCommand('parallax.copyCursorHookSetup',()=>copyAdditionalHookSetup(context,'cursor')),
  vscode.commands.registerCommand('parallax.copyGrokTerminalHookSetup',()=>copyAdditionalHookSetup(context,'grok-terminal')),
  vscode.commands.registerCommand('parallax.showAdditionalAgentBoundaries',()=>showAdditionalAgentBoundaries(context)),
  vscode.commands.registerCommand('parallax.showClaudeSessionBoundaries',()=>showClaudeSessionBoundaries(context)));
 context.subscriptions.push(vscode.workspace.onDidGrantWorkspaceTrust(()=>{
  if(!isolatedPreviewWorkspace)void showParallaxOnboarding(context,true,recordingControlsAvailable).catch(error=>console.error('Parallax onboarding failed',error));
 }));
 context.subscriptions.push(vscode.commands.registerCommand('parallax.getStarted',()=>showParallaxOnboarding(context,false,recordingControlsAvailable)));
 context.subscriptions.push(vscode.commands.registerCommand('parallax.auditStorage',async()=>{
  const history=store;if(!history)return;
  try{await vscode.window.withProgress({location:vscode.ProgressLocation.Notification,title:'Parallax: Audit local content',cancellable:true},async(_progress,token)=>{
   const result=await auditContentStorage(history.storageDirectory,()=>token.isCancellationRequested);
   if(store!==history||token.isCancellationRequested)return;
   void vscode.window.showInformationMessage(result.complete?('Content audit: '+result.contentFiles+' blobs, '+result.contentBytes+' bytes. '+result.candidateCount+' advisory candidates. No files were deleted.'):'Content audit incomplete. No deletion candidates can be established.');
  });}catch{void vscode.window.showWarningMessage('Content audit was cancelled or unavailable. No files were deleted.');}
 }));
 context.subscriptions.push(vscode.commands.registerCommand('parallax.startRecording',()=>setRecording(true)),vscode.commands.registerCommand('parallax.stopRecording',()=>setRecording(false)),vscode.commands.registerCommand('parallax.openTimeline',()=>vscode.commands.executeCommand('parallax.timeline.focus')),vscode.commands.registerCommand('parallax.searchHistory',()=>searchTimelineHistory(context)),vscode.commands.registerCommand('parallax.searchHistoricalContent',()=>searchHistoricalContentCommand()),vscode.commands.registerCommand('parallax.searchHistoricalSymbol',()=>searchHistoricalSymbolCommand()),vscode.commands.registerCommand('parallax.runVerification',()=>runVerification(context)),vscode.commands.registerCommand('parallax.showVerificationHistory',()=>showVerificationHistory(context)),vscode.commands.registerCommand('parallax.locateLastKnownWorkingState',()=>locateLastKnownWorkingState(context)),vscode.commands.registerCommand('parallax.cleanupLastKnownWorkingStatePreview',()=>cleanupLastKnownWorkingStatePreview(context)),vscode.commands.registerCommand('parallax.showTaskActivityHistory',()=>showTaskActivityHistory(context)),vscode.commands.registerCommand('parallax.reviewSessionRiskSignals',()=>reviewSessionRiskSignals()),vscode.commands.registerCommand('parallax.copyCodexHookSetup',()=>copyCodexHookSetup(context)),vscode.commands.registerCommand('parallax.recoverInterruptedRestore',()=>recoverInterruptedRestore()));
 context.subscriptions.push(vscode.commands.registerCommand('parallax.investigateRegression',()=>openRegressionInvestigation(context)));
 context.subscriptions.push(vscode.commands.registerCommand('parallax.showDependencyGraph',()=>showHistoricalDependencyGraph()),
  vscode.commands.registerCommand('parallax.analyzeChangeImpact',()=>selectHistoricalChangeImpact()),
  vscode.commands.registerCommand('parallax.structuralSymbolHistory',()=>showStructuralSymbolHistory()),
  vscode.commands.registerCommand('parallax.semanticSymbolHistory',()=>showSemanticSymbolHistory()),
  vscode.commands.registerCommand('parallax.compareDeclarationMoves',()=>showDeclarationMoveCandidates()),
  vscode.commands.registerCommand('parallax.summarizeDevelopmentSession',()=>showDevelopmentSummary(context)),
  vscode.commands.registerCommand('parallax.summarizeDevelopmentDay',()=>showDevelopmentDay(context)),
  vscode.commands.registerCommand('parallax.compareHistoricalSessions',()=>compareHistoricalSessions()),
  vscode.commands.registerCommand('parallax.explainDevelopmentSession',()=>explainDevelopmentSession(context)),
  vscode.commands.registerCommand('parallax.explainDevelopmentMemory',()=>explainProjectKnowledge('memory')),
  vscode.commands.registerCommand('parallax.explainHistoricalArchitecture',()=>explainProjectKnowledge('architecture')),
  vscode.commands.registerCommand('parallax.createExperimentWorkspace',()=>createExperimentWorkspace(context)),
  vscode.commands.registerCommand('parallax.manageExperimentWorkspaces',()=>manageExperimentWorkspaces(context)));
 context.subscriptions.push(vscode.commands.registerCommand('parallax.configurationHistory',()=>showConfigurationHistory()));
 context.subscriptions.push(vscode.commands.registerCommand('parallax.localAiHistorySearch',()=>searchHistoryWithLocalAi()));
 context.subscriptions.push(vscode.commands.registerCommand('parallax.causalExperimentHistory',()=>showCausalExperimentHistory(context)));
 if(process.env.PARALLAX_TEST_HOOKS==='true')context.subscriptions.push(vscode.commands.registerCommand('_parallax.testReadTaskActivityTimeline',async(sessionId:unknown)=>{if(typeof sessionId!=='string'||!/^[\w-]{1,128}$/.test(sessionId))throw new Error('Invalid task activity test session');await sessionReady;const currentStore=store;if(!currentStore)throw new Error('Task activity test store is unavailable');return readTaskActivityTimeline(context,currentStore.workspaceId,sessionId);}));
 if(process.env.PARALLAX_TEST_HOOKS==='true')context.subscriptions.push(vscode.commands.registerCommand('_parallax.testReadDiagnosticActivityTimeline',async(sessionId:unknown)=>{if(typeof sessionId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId))throw new Error('Invalid diagnostic activity test session');await sessionReady;const currentStore=store;if(!currentStore)throw new Error('Diagnostic activity test store is unavailable');return readDiagnosticActivityTimeline(context,currentStore.workspaceId,sessionId);}));
 if(process.env.PARALLAX_TEST_HOOKS==='true')context.subscriptions.push(vscode.commands.registerCommand('_parallax.testCaptureVerificationEndpoint',async()=>{
  await sessionReady;const current=store,roots=vscode.workspace.workspaceFolders??[];
  if(!current||!recording||!vscode.workspace.isTrusted||!roots.length||roots.some(root=>root.uri.scheme!=='file'))throw new Error('Invalid verification test context');
  const result=await captureVerificationEndpoint(context,roots,current.workspaceId);return result.state.complete;
 }));
 if(process.env.PARALLAX_TEST_HOOKS==='true'){
  const debugProbeId=randomUUID();
  context.subscriptions.push(vscode.commands.registerCommand('_parallax.testDebugBoundary',async(phase:unknown)=>{
   await sessionReady;const folder=vscode.workspace.workspaceFolders?.[0];
   if(!folder||!debugCaptureContext()||(phase!=='started'&&phase!=='terminated'))throw new Error('Invalid debug test context');
   const probe={id:debugProbeId,workspaceFolder:folder};
   if(phase==='started')observeDebugStart(context,probe);else observeDebugEnd(probe);
   await debugActivityQueue.drain();
  }));
 }
 if(process.env.PARALLAX_TEST_HOOKS==='true')context.subscriptions.push(vscode.commands.registerCommand('_parallax.testCodexHookSetupDescriptor',async()=>{const roots=[...(vscode.workspace.workspaceFolders??[])],eligible=roots.length===1&&roots[0]!.uri.scheme==='file'&&!vscode.env.remoteName&&vscode.workspace.isTrusted&&!isolatedPreviewWorkspace&&!workspaceTransitioning;const workspaceId=roots.length?workspaceIdentity(roots):undefined,directory=workspaceId?agentHookDirectory(context,workspaceId):undefined,root=eligible?await fs.realpath(roots[0]!.uri.fsPath):undefined;return{eligible,workspaceId,directory,configPath:directory?path.join(directory,AGENT_HOOK_CONFIG):undefined,rootPathHash:root?hashContent(root):undefined,snippet:eligible&&directory?codexHookSetupSnippet(context.extensionPath,path.join(directory,AGENT_HOOK_CONFIG),vscode.workspace.getConfiguration('parallax').get<boolean>('blackBoxCodexToolCaptureEnabled',false)):undefined};}));
 if(process.env.PARALLAX_TEST_HOOKS==='true')context.subscriptions.push(vscode.commands.registerCommand('_parallax.testRefreshCodexHookControl',async()=>{await refreshAgentHookControl(context);return{directory:agentHookControlDirectory};}));
 if(process.env.PARALLAX_TEST_HOOKS==='true')context.subscriptions.push(vscode.commands.registerCommand('_parallax.testChangeLkwWorkspaceIdentity',(changed:unknown)=>{if(typeof changed!=='boolean')throw new Error('Invalid Last Known Working State workspace identity test value');testLkwWorkspaceIdentityChanged=changed;}));
 if(process.env.PARALLAX_TEST_HOOKS==='true')context.subscriptions.push(vscode.commands.registerCommand('_parallax.testTrackedLkwPreviewRoot',async()=>trackedLastKnownWorkingStatePreview((await readLkwPreviewState(context)).value)?.root));
 if(process.env.PARALLAX_TEST_HOOKS==='true')context.subscriptions.push(vscode.commands.registerCommand('_parallax.testBookmarkHistoricalEvent',async(message:unknown)=>{
  if(!isWebviewMessage(message)||message.type!=='bookmark-event')throw new Error('Invalid bookmark request');
  await bookmarkHistoricalEvent(String(message.sessionId),String(message.eventId),Number(message.sequence));
 }));
 if(process.env.PARALLAX_TEST_HOOKS==='true')context.subscriptions.push(vscode.commands.registerCommand('_parallax.testFocusHistorySession',async(sessionId:unknown,sequence:unknown)=>{
  if(typeof sessionId!=='string'||typeof sequence!=='number')throw new Error('Invalid test history target');
  await provider?.focusSearchResult(sessionId,sequence,false);
 }));
 if(process.env.PARALLAX_TEST_HOOKS==='true')context.subscriptions.push(vscode.commands.registerCommand('_parallax.testChangeRestoreExclusionsDuringPlanning',(historyPath:unknown)=>{if(typeof historyPath!=='string'||historyPath.length===0||historyPath.length>4096)throw new Error('Invalid restore exclusion test path');assertSafeRestorePath(historyPath);testRestoreExclusionChangePath=historyPath;}));
  if(process.env.PARALLAX_TEST_HOOKS==='true')context.subscriptions.push(vscode.commands.registerCommand('_parallax.testQueueFileNotification',async(historyPath:unknown,kind:unknown)=>{if(typeof historyPath!=='string'||historyPath.length===0||historyPath.length>4096||!(kind==='create'||kind==='modify'||kind==='delete'))throw new Error('Invalid test file notification');await workspaceTransitions.drain();const location=historyLocation(historyPath);if(!location)throw new Error('Test file notification path is outside the current workspace');const relativePath=location.relative.replace(/\\/g,'/'),segments=relativePath.split('/');if(!relativePath||segments.some(part=>!part||part==='.'||part==='..'))throw new Error('Invalid test file notification path');const uri=vscode.Uri.joinPath(location.folder.uri,...segments);if(relative(uri)!==historyPath)throw new Error('Test file notification path is not canonical');queueFile(uri,kind);await flushPending();}),vscode.commands.registerCommand('_parallax.testGitTransition',async(repository:unknown,kind:unknown)=>{if(typeof repository!=='string'||repository.length===0||repository.length>4096||repository.includes('\0')||!path.isAbsolute(repository)||!(kind==='git-commit'||kind==='git-checkout'||kind==='git-head'))throw new Error('Invalid test Git transition');await workspaceTransitions.drain();await schedule(()=>recordGitTransition({repository,kind,previousCommit:'git-probe-previous-commit',commit:'git-probe-commit',previousRef:'git-probe-previous-ref',ref:'git-probe-ref'}));}));
  if(process.env.PARALLAX_TEST_HOOKS==='true')context.subscriptions.push(vscode.commands.registerCommand('_parallax.testFailNextRecordAppend',(historyPath:unknown,contentHash:unknown)=>{if(typeof historyPath!=='string'||historyPath.length===0||historyPath.length>4096||typeof contentHash!=='string'||!/^[a-f0-9]{64}$/.test(contentHash))throw new Error('Invalid test record append failure target');const location=historyLocation(historyPath);if(!location||location.relative.replace(/\\/g,'/')!==historyPath)throw new Error('Test record append failure path is not canonical');testNextRecordAppendFailure={path:historyPath,contentHash};}));
 if(process.env.PARALLAX_TEST_HOOKS==='true')context.subscriptions.push(vscode.commands.registerCommand('_parallax.testQueueFileNotifications',async(historyPath:unknown,kinds:unknown)=>{if(typeof historyPath!=='string'||historyPath.length===0||historyPath.length>4096||!Array.isArray(kinds)||kinds.length<1||kinds.length>32||!kinds.every(kind=>kind==='create'||kind==='modify'||kind==='delete'))throw new Error('Invalid test file notifications');await workspaceTransitions.drain();const location=historyLocation(historyPath);if(!location)throw new Error('Test file notification path is outside the current workspace');const relativePath=location.relative.replace(/\\/g,'/'),segments=relativePath.split('/');if(!relativePath||segments.some(part=>!part||part==='.'||part==='..'))throw new Error('Invalid test file notification path');const uri=vscode.Uri.joinPath(location.folder.uri,...segments);if(relative(uri)!==historyPath)throw new Error('Test file notification path is not canonical');for(const kind of kinds)queueFile(uri,kind);await flushPending();}));
 if(process.env.PARALLAX_TEST_HOOKS==='true')context.subscriptions.push(vscode.commands.registerCommand('_parallax.testHasDeleteMarkers',async(historyPath:unknown)=>{if(typeof historyPath!=='string'||historyPath.length===0||historyPath.length>4096)throw new Error('Invalid test notification path');const location=historyLocation(historyPath);if(!location)throw new Error('Test notification path is outside the current workspace');const relativePath=location.relative.replace(/\\/g,'/'),segments=relativePath.split('/');if(!relativePath||segments.some(part=>!part||part==='.'||part==='..'))throw new Error('Invalid test notification path');const uri=vscode.Uri.joinPath(location.folder.uri,...segments);if(relative(uri)!==historyPath)throw new Error('Test notification path is not canonical');return{recent:recentDeletes.has(historyPath),confirmed:confirmedDeletes.has(historyPath)};}));
 taskActivitySubscriptions.push(vscode.tasks.onDidStartTask(event=>observeTaskStart(context,event.execution)),vscode.tasks.onDidEndTaskProcess(event=>observeTaskProcessEnd(event.execution,event.exitCode)),vscode.tasks.onDidEndTask(event=>observeTaskEnd(event.execution)));context.subscriptions.push(...taskActivitySubscriptions);
 context.subscriptions.push(vscode.debug.onDidStartDebugSession(debug=>observeDebugStart(context,debug)),
  vscode.debug.onDidTerminateDebugSession(debug=>observeDebugEnd(debug)),
  vscode.commands.registerCommand('parallax.showDebugActivityHistory',()=>showDebugActivityHistory(context)),
  vscode.workspace.onDidChangeConfiguration(event=>{if(event.affectsConfiguration('parallax.blackBoxDebugCaptureEnabled')&&
   !vscode.workspace.getConfiguration('parallax').get<boolean>('blackBoxDebugCaptureEnabled',false)){debugCaptureGeneration++;activeDebugCaptures.clear();}}));
 if(typeof vscode.window.onDidStartTerminalShellExecution==='function'&&typeof vscode.window.onDidEndTerminalShellExecution==='function'){
  context.subscriptions.push(vscode.window.onDidStartTerminalShellExecution(event=>observeTerminalStart(context,event.execution)),
   vscode.window.onDidEndTerminalShellExecution(event=>observeTerminalEnd(event.execution,event.exitCode)));
 }
 context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider('parallax-history',{provideTextDocumentContent:async (uri,token)=>{let request:{sessionId?:unknown;sequence?:unknown;path?:unknown};try{request=JSON.parse(uri.query) as typeof request;}catch{throw new Error('Invalid historical document request');}const currentStore=store;if(!currentStore||typeof request.sessionId!=='string'||typeof request.sequence!=='number'||!Number.isSafeInteger(request.sequence)||typeof request.path!=='string'||request.path.length>4096)throw new Error('Historical content is unavailable');if(!await currentStore.getSession(request.sessionId))throw new Error('Historical session is no longer available');const content=await readVisibleHistoricalFile(currentStore,request.sessionId,request.sequence,request.path,undefined,()=>token.isCancellationRequested||store!==currentStore);if(content===undefined)throw new Error('No recorded file content exists at this historical point');return content;}}));
 context.subscriptions.push(vscode.commands.registerCommand('parallax.createCheckpoint',async()=>{const name=await vscode.window.showInputBox({prompt:'Checkpoint name',validateInput:v=>v.trim()?undefined:'Enter a name'});if(name&&store&&session&&recording){try{await flushPending();await schedule(async()=>{if(!store||!session||!recording)throw new Error('Recording stopped before checkpoint creation');const point=seq;await writeSnapshot(session.id,point);const c=await store.checkpoint(session.id,name.trim(),point);await record({kind:'checkpoint',name:c.name,metadata:{checkpointId:c.id}});});vscode.window.showInformationMessage(`Checkpoint “${name.trim()}” created`);}catch(error){vscode.window.showErrorMessage(`Could not create checkpoint: ${String(error)}`);}}}));
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(e=>{if(e.affectsConfiguration('parallax'))configureTimers();if(e.affectsConfiguration('parallax.excludePatterns'))provider?.invalidateHistoricalActivity();if(e.affectsConfiguration('parallax.blackBoxAgentCaptureEnabled')||e.affectsConfiguration('parallax.blackBoxCodexToolCaptureEnabled'))void refreshAgentHookControl(context);if(e.affectsConfiguration('parallax.blackBoxDiagnosticsCaptureEnabled')&&!vscode.workspace.getConfiguration('parallax').get<boolean>('blackBoxDiagnosticsCaptureEnabled',false))clearPendingDiagnosticActivity();if(e.affectsConfiguration('parallax.recordingEnabled'))void setRecording(workspaceRecordingEnabled(vscode.workspace.getConfiguration('parallax').get<boolean>('recordingEnabled',true),isolatedPreviewWorkspace));}));
 provider=new TimelineProvider(context);context.subscriptions.push(vscode.window.registerWebviewViewProvider('parallax.timeline',provider));
  context.subscriptions.push({dispose:()=>{clearPendingDiagnosticActivity();for(const resource of workspaceResources.splice(0).reverse())resource.dispose();if(snapshotTimer)clearInterval(snapshotTimer);if(checkpointTimer)clearInterval(checkpointTimer);}});
}
function contextStoragePath():string{return activeContext?.globalStorageUri.fsPath??'';}
function workspaceIdentity(roots:readonly vscode.WorkspaceFolder[]):string{const stable=[...roots].sort((a,b)=>a.uri.toString().localeCompare(b.uri.toString()));const identity=stable.length===1?stable[0]!.uri.toString():stable.map(folder=>folder.uri.toString()).join('\n');return hashContent(identity);}
function agentHookDirectory(context:vscode.ExtensionContext,workspaceId:string):string{return path.join(context.globalStorageUri.fsPath,workspaceId,AGENT_HOOK_DIR);}
async function removeAgentHookControl(directory:string|undefined):Promise<void>{if(directory)for(const name of [CODEX_TOOL_CONTROL,AGENT_HOOK_CONTROL])await fs.unlink(path.join(directory,name)).catch(error=>{if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;});}
async function writeAgentHookJson(file:string,value:unknown):Promise<void>{await fs.mkdir(path.dirname(file),{recursive:true});const temporary=`${file}.${randomUUID()}.tmp`;try{await fs.writeFile(temporary,JSON.stringify(value),{encoding:'utf8',flag:'wx',mode:0o600});await fs.rename(temporary,file);}catch(error){await fs.unlink(temporary).catch(()=>undefined);throw error;}}
function refreshAgentHookControl(context:vscode.ExtensionContext):Promise<void>{
 const operation=agentHookControlWork.then(async()=>{
  const roots=[...(vscode.workspace.workspaceFolders??[])],workspaceId=roots.length?workspaceIdentity(roots):undefined,directory=workspaceId?agentHookDirectory(context,workspaceId):undefined;
  const enabled=!!workspaceId&&roots.length===1&&roots[0]!.uri.scheme==='file'&&!vscode.env.remoteName&&vscode.workspace.isTrusted&&!isolatedPreviewWorkspace&&!workspaceTransitioning&&!shuttingDown&&!deactivated&&vscode.workspace.getConfiguration('parallax').get<boolean>('blackBoxAgentCaptureEnabled',false);
  if(agentHookControlDirectory&&agentHookControlDirectory!==directory)await removeAgentHookControl(agentHookControlDirectory);
  if(!enabled||!directory||!workspaceId){await removeAgentHookControl(directory);agentHookControlDirectory=undefined;return;}
  const signature=workspaceRootSignature(roots),root=await fs.realpath(roots[0]!.uri.fsPath),stat=await fs.stat(root);
  if(!stat.isDirectory()||workspaceRootSignature(vscode.workspace.workspaceFolders??[])!==signature||!vscode.workspace.isTrusted||workspaceTransitioning||shuttingDown||deactivated||!vscode.workspace.getConfiguration('parallax').get<boolean>('blackBoxAgentCaptureEnabled',false)){await removeAgentHookControl(directory);agentHookControlDirectory=undefined;return;}
  const toolsEnabled=vscode.workspace.getConfiguration('parallax').get<boolean>('blackBoxCodexToolCaptureEnabled',false);
  if(!toolsEnabled)await fs.unlink(path.join(directory,CODEX_TOOL_CONTROL)).catch(error=>{if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;});
  await writeAgentHookJson(path.join(directory,AGENT_HOOK_CONTROL),{schemaVersion:1,workspaceId,enabled:true,updatedAt:Date.now()});
  if(toolsEnabled&&vscode.workspace.getConfiguration('parallax').get<boolean>('blackBoxCodexToolCaptureEnabled',false))await writeAgentHookJson(path.join(directory,CODEX_TOOL_CONTROL),{schemaVersion:1,workspaceId,enabled:true,updatedAt:Date.now()});
  agentHookControlDirectory=directory;
 });
 agentHookControlWork=operation.catch(()=>{console.warn('Parallax could not update Codex hook capture authorization.');});return agentHookControlWork;
}
async function copyCodexHookSetup(context:vscode.ExtensionContext):Promise<void>{
 if(shuttingDown||deactivated)return;const roots=[...(vscode.workspace.workspaceFolders??[])];if(!vscode.workspace.isTrusted){void vscode.window.showWarningMessage('Trust this workspace before setting up Codex turn observations.');return;}if(roots.length!==1||roots[0]!.uri.scheme!=='file'||vscode.env.remoteName||isolatedPreviewWorkspace){void vscode.window.showInformationMessage('Codex hook setup requires one trusted local file-system workspace and a local Extension Host.');return;}
 const workspaceId=workspaceIdentity(roots),directory=agentHookDirectory(context,workspaceId),configPath=path.join(directory,AGENT_HOOK_CONFIG);
 const includeTools=vscode.workspace.getConfiguration('parallax').get<boolean>('blackBoxCodexToolCaptureEnabled',false);
 let snippet:string;try{snippet=codexHookSetupSnippet(context.extensionPath,configPath,includeTools);}catch(error){void vscode.window.showErrorMessage(`Could not prepare the Codex hook setup: ${String(error)}`);return;}
 const approved=await vscode.window.showInformationMessage('Review the Codex hook setup before copying it.',{modal:true,detail:`This adds user-level Codex command hooks for UserPromptSubmit, Stop, and Interrupt${includeTools?', plus PostToolUse':''}. Parallax stores local observation times, hashed correlation keys, boundary states${includeTools?' and tool categories':''} under ${directory}. It discards prompt and response text, tool names and payloads, transcript paths, workspace paths, environment values, model/account identifiers, and process IDs. The setup captures the absolute path to the standalone Node.js executable on PATH. The hook requires that executable and exact workspace-root matching. Each hook runs the command shown below with a 5-second timeout. You will manually merge this JSON into your Codex user hooks.json and review/trust the command with /hooks. To remove it, delete these event entries from hooks.json and turn off Parallax: Black Box Agent Capture Enabled and Black Box Codex Tool Capture Enabled. Parallax will not edit Codex configuration.\n\n${snippet}`},'Copy JSON snippet');
 if(approved!=='Copy JSON snippet')return;
 try{
  const signature=workspaceRootSignature(roots),root=await fs.realpath(roots[0]!.uri.fsPath),stat=await fs.stat(root);if(!stat.isDirectory()||workspaceRootSignature(vscode.workspace.workspaceFolders??[])!==signature||!vscode.workspace.isTrusted)throw new Error('Workspace context changed during setup. Run the command again.');
  if(vscode.workspace.getConfiguration('parallax').get<boolean>('blackBoxCodexToolCaptureEnabled',false)!==includeTools)throw new Error('Tool capture setting changed during setup. Run the command again.');
  if(workspaceIdentity(vscode.workspace.workspaceFolders??[])!==workspaceId)throw new Error('Workspace roots changed during setup. Run the command again.');await writeAgentHookJson(configPath,{schemaVersion:1,adapter:'codex',workspaceId,rootPathHash:hashContent(root)});
  await vscode.env.clipboard.writeText(snippet);void vscode.window.showInformationMessage(`Codex hook JSON copied. Merge it into your user-level hooks.json, review/trust the command with /hooks, and enable Parallax: Black Box Agent Capture Enabled. Local observations are stored under ${directory}.`);
 }catch(error){void vscode.window.showErrorMessage(`Could not prepare the Codex hook setup: ${String(error)}`);}
}
async function copyClaudeHookSetup(context:vscode.ExtensionContext):Promise<void>{
 const roots=[...(vscode.workspace.workspaceFolders??[])];
 if(shuttingDown||deactivated||!vscode.workspace.isTrusted||roots.length!==1||roots[0]!.uri.scheme!=='file'||
  vscode.env.remoteName||isolatedPreviewWorkspace||workspaceTransitioning){
  void vscode.window.showWarningMessage('Claude Code hooks require one trusted local workspace and a local Extension Host.');return;
 }
 const workspaceId=workspaceIdentity(roots),directory=agentHookDirectory(context,workspaceId);
 const configPath=path.join(directory,'claude-hook-config-v1.json');
 try{
  const snippet=claudeHookSetupSnippet(context.extensionPath,configPath);
  const approved=await vscode.window.showInformationMessage('Review Claude Code session boundary hooks.',{modal:true,
   detail:`These user-level hooks observe SessionStart and SessionEnd. Parallax stores local observation times, boundary kinds and hashed session identifiers under ${directory}. It discards transcript paths, prompts, responses, commands and other hook fields. Enable Parallax: Black Box Agent Capture Enabled to authorize capture. Merge the copied JSON into Claude Code settings yourself. Remove these two hooks and disable capture to stop.\n\n${snippet}`},'Copy JSON snippet');
  if(approved!=='Copy JSON snippet')return;
  const root=await fs.realpath(roots[0]!.uri.fsPath);
  if(workspaceIdentity(vscode.workspace.workspaceFolders??[])!==workspaceId||!vscode.workspace.isTrusted||workspaceTransitioning)
   throw new Error('Workspace changed during setup');
  await writeAgentHookJson(configPath,{schemaVersion:1,adapter:'claude-code',workspaceId,rootPathHash:hashContent(root)});
  await vscode.env.clipboard.writeText(snippet);
  void vscode.window.showInformationMessage('Claude Code hook JSON copied. Merge it into your Claude Code settings and enable Parallax: Black Box Agent Capture Enabled.');
 }catch(error){void vscode.window.showErrorMessage(`Could not prepare Claude Code hooks: ${String(error)}`);}
}
async function showClaudeSessionBoundaries(context:vscode.ExtensionContext):Promise<void>{
 const roots=[...(vscode.workspace.workspaceFolders??[])];
 if(!roots.length){void vscode.window.showInformationMessage('Open a workspace to inspect Claude Code boundaries.');return;}
 try{
  const workspaceId=workspaceIdentity(roots);
  const rows=await new ClaudeSessionBoundaryStore(agentHookDirectory(context,workspaceId),workspaceId).entries();
  if(workspaceIdentity(vscode.workspace.workspaceFolders??[])!==workspaceId)return;
  if(rows.length>=CLAUDE_BOUNDARY_LIMIT){
   await vscode.window.showInformationMessage('Claude Code boundary storage is at its retention limit. New boundaries replace older observations.',{
    modal:true,detail:`To preserve the records, disable Parallax agent capture, close all Parallax hosts and stop Claude sessions, then move the claude-session-boundaries-v1 directory from ${agentHookDirectory(context,workspaceId)} to a private archive location. Keep the archive for inspection. Reopen Parallax and enable capture again.`
   });
  }
  if(!rows.length){void vscode.window.showInformationMessage('No Claude Code session boundaries have been observed.');return;}
  await vscode.window.showQuickPick(rows.slice(0,100).map(row=>({
   label:row.kind==='session-started'?'Session started':'Session ended',
   description:new Date(row.observedAt).toLocaleString(),
   detail:`Claude Code · ${row.sessionKey.slice(0,12)}`,
  })),{title:'Claude Code session boundaries',placeHolder:'Newest 100 observations at most'});
 }catch{void vscode.window.showWarningMessage('Claude Code boundary storage is unavailable.');}
}
async function copyAdditionalHookSetup(context:vscode.ExtensionContext,adapter:'copilot-cli'|'cline'|'cursor'|'grok-terminal'):Promise<void>{
 const roots=[...(vscode.workspace.workspaceFolders??[])],label=adapter==='copilot-cli'?'Copilot CLI':adapter==='cline'?'Cline':adapter==='cursor'?'Cursor':'Grok Build Terminal';
 if(shuttingDown||deactivated||!vscode.workspace.isTrusted||roots.length!==1||roots[0]!.uri.scheme!=='file'||
  vscode.env.remoteName||isolatedPreviewWorkspace||workspaceTransitioning){
  void vscode.window.showWarningMessage(`${label} hooks require one trusted local workspace and a local Extension Host.`);return;
 }
 const workspaceId=workspaceIdentity(roots),directory=agentHookDirectory(context,workspaceId);
 const configPath=path.join(directory,(adapter==='copilot-cli'?'copilot':adapter)+'-hook-config-v1.json');
 try{
  const snippet=adapter==='copilot-cli'?copilotHookSetupSnippet(context.extensionPath,configPath):
   adapter==='cursor'?cursorHookSetupSnippet(context.extensionPath,configPath):
   adapter==='grok-terminal'?grokTerminalHookSetupSnippet(context.extensionPath,configPath):JSON.stringify(clineHookSetupFiles(context.extensionPath,configPath),null,2);
  const instructions=adapter==='cline'?'The copied JSON maps hook filenames to script contents. Create the corresponding files in the Cline hooks directory using the provider guide.':
   adapter==='grok-terminal'?'Save the copied JSON as .grok/hooks/parallax-boundaries.json and review the project trust prompt in Grok.':
   `Merge the copied JSON into your ${label} user hook configuration using the provider guide.`;
  const approved=await vscode.window.showInformationMessage(`Review ${label} boundary hooks.`,{modal:true,
   detail:`These hooks store local observation times, boundary kinds and hashed provider identifiers under ${path.dirname(directory)}. Prompts, responses, commands, paths and other payload fields are discarded. Enable Parallax: Black Box Agent Capture Enabled to authorize capture. ${instructions} Remove the hooks and disable capture to stop.\n\n${snippet}`},'Copy setup');
  if(approved!=='Copy setup')return;
  const root=await fs.realpath(roots[0]!.uri.fsPath);
  if(workspaceIdentity(vscode.workspace.workspaceFolders??[])!==workspaceId||!vscode.workspace.isTrusted||workspaceTransitioning||shuttingDown||deactivated)
   throw new Error('Workspace changed during setup');
  await writeAgentHookJson(configPath,{schemaVersion:1,adapter,workspaceId,rootPathHash:hashContent(root)});
  await vscode.env.clipboard.writeText(snippet);
  void vscode.window.showInformationMessage(`${label} setup copied. Review the provider guide and enable Parallax: Black Box Agent Capture Enabled.`);
 }catch(error){void vscode.window.showErrorMessage(`Could not prepare ${label} hooks: ${String(error)}`);}
}
async function showAdditionalAgentBoundaries(context:vscode.ExtensionContext):Promise<void>{
 const roots=[...(vscode.workspace.workspaceFolders??[])];
 if(!roots.length){void vscode.window.showInformationMessage('Open a workspace to inspect agent boundaries.');return;}
 const id=workspaceIdentity(roots),root=path.dirname(agentHookDirectory(context,id));
 const results=await Promise.allSettled([new CopilotSessionBoundaryStore(root,id).entries(),
  new ClineTaskBoundaryStore(root,id).entries(),new CursorSessionBoundaryStore(root,id).entries(),new GrokTerminalBoundaryStore(root,id).entries()]);
 if(workspaceIdentity(vscode.workspace.workspaceFolders??[])!==id)return;
 const labels=['Copilot CLI','Cline','Cursor','Grok Build Terminal'];
 const rows=results.flatMap((result,index)=>result.status==='fulfilled'?result.value.map(row=>({
  label:labels[index]+' · '+row.kind.replace('-', ' '),observedAt:row.observedAt,
  detail:'Provider-reported boundary · authorship unverified'
 })):[]).sort((a,b)=>b.observedAt-a.observedAt).slice(0,100);
 if(results.some(result=>result.status==='rejected'))void vscode.window.showWarningMessage('Some agent boundary storage is unavailable.');
 if(!rows.length){void vscode.window.showInformationMessage('No additional agent boundaries have been observed.');return;}
 await vscode.window.showQuickPick(rows.map(row=>({label:row.label,description:new Date(row.observedAt).toLocaleString(),detail:row.detail})),
  {title:'Agent boundaries',placeHolder:'Newest 100 observations at most'});
}
type AgentBoundaryView=AgentBoundaryObservation;
function recentAgentBoundaryView(rows:readonly AgentBoundaryView[]):Omit<AgentBoundaryView,'observationId'>[]{
 return rows.slice(0,100).map(({provider,kind,observedAt})=>({provider,kind,observedAt}));
}
const boundaryViewCache=new RefreshableReadCache<{rows:AgentBoundaryView[];unavailable:boolean}>(30000);
function readAgentBoundaryView(context:vscode.ExtensionContext,id:string,fresh=false):Promise<{rows:AgentBoundaryView[];unavailable:boolean}>{
 return boundaryViewCache.read(id,fresh,async()=>{
 const directory=agentHookDirectory(context,id),root=path.dirname(directory);
 return Promise.allSettled([
  new ClaudeSessionBoundaryStore(directory,id).entries().then(rows=>rows.map(r=>({provider:'Claude Code' as const,observationId:r.observationId,kind:r.kind,observedAt:r.observedAt}))),
  new CopilotSessionBoundaryStore(root,id).entries().then(rows=>rows.map(r=>({provider:'Copilot CLI' as const,observationId:r.observationId,kind:r.kind,observedAt:r.observedAt}))),
  new ClineTaskBoundaryStore(root,id).entries().then(rows=>rows.map(r=>({provider:'Cline' as const,observationId:r.observationId,kind:r.kind,observedAt:r.observedAt}))),
  new CursorSessionBoundaryStore(root,id).entries().then(rows=>rows.map(r=>({provider:'Cursor' as const,observationId:r.observationId,kind:r.kind,observedAt:r.observedAt}))),
  new GrokTerminalBoundaryStore(root,id).entries().then(rows=>rows.map(r=>({provider:'Grok Build Terminal' as const,observationId:r.observationId,kind:r.kind,observedAt:r.observedAt})))
 ]).then(results=>({rows:results.flatMap(result=>result.status==='fulfilled'?result.value as AgentBoundaryView[]:[])
  .sort((a,b)=>b.observedAt-a.observedAt||a.observationId.localeCompare(b.observationId)),unavailable:results.some(r=>r.status==='rejected')}));
 });
}
const LAST_KNOWN_WORKING_STATE_PREVIEW_KEY='lastKnownWorkingStatePreview-v1';
let previewTrackingStore:PreviewTrackingStore|undefined;
function lkwPreviewStore(context:vscode.ExtensionContext):PreviewTrackingStore{return previewTrackingStore??=new PreviewTrackingStore(context.globalStorageUri.fsPath);}
function readLkwPreviewState(context:vscode.ExtensionContext):Promise<PreviewTrackingState>{
 return lkwPreviewStore(context).read(context.globalState.get<unknown>(LAST_KNOWN_WORKING_STATE_PREVIEW_KEY));
}
interface TrackedLastKnownWorkingStatePreview{root:string;marker:LastKnownWorkingStatePreviewMarker;}
function trackedLastKnownWorkingStatePreview(value:unknown):TrackedLastKnownWorkingStatePreview|undefined{if(!value||typeof value!=='object'||Array.isArray(value))return;const record=value as Record<string,unknown>;if(Object.keys(record).sort().join(',')!=='marker,root'||typeof record.root!=='string')return;const marker=parseLastKnownWorkingStatePreviewMarker(record.marker);return marker?{root:record.root,marker}:undefined;}
function sameLocalPath(left:string,right:string):boolean{const a=path.resolve(left),b=path.resolve(right);return process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;}
async function isIsolatedLastKnownWorkingStateWorkspace(roots:readonly vscode.WorkspaceFolder[]):Promise<boolean>{
 for(const folder of roots){
  if(folder.uri.scheme!=='file')continue;
  if(activeContext&&isManagedExperimentWorkspaceRoot(path.resolve(folder.uri.fsPath),path.resolve(activeContext.globalStorageUri.fsPath)))return true;
  if(await readLastKnownWorkingStatePreviewMarker(folder.uri.fsPath,os.tmpdir())||
   await readLastKnownWorkingStatePreviewChildMarker(folder.uri.fsPath,os.tmpdir()))return true;
 }
 return false;
}
async function isCurrentLastKnownWorkingStatePreview(root:string):Promise<boolean>{
 for(const folder of vscode.workspace.workspaceFolders??[]){
  if(folder.uri.scheme!=='file')continue;
  const relative=path.relative(path.resolve(root),path.resolve(folder.uri.fsPath));
  if(!relative||!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep))return true;
 }
 return false;
}
async function removeTrackedLastKnownWorkingStatePreview(context:vscode.ExtensionContext,tracked:TrackedLastKnownWorkingStatePreview):Promise<boolean>{
 const state=await readLkwPreviewState(context),current=trackedLastKnownWorkingStatePreview(state.value);
 if(!current||current.marker.token!==tracked.marker.token||current.root!==tracked.root)throw new Error('Preview tracking changed in another window. Retry the operation.');
 if(!isManagedLastKnownWorkingStatePreviewRoot(tracked.root,os.tmpdir()))throw new Error('The tracked Last Known Working State path is outside Parallax temporary storage.');
 if(await isCurrentLastKnownWorkingStatePreview(tracked.root))throw new Error('Close the isolated Last Known Working State window before cleanup.');
 let stat:import('fs').BigIntStats;try{stat=await fs.lstat(tracked.root,{bigint:true});}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT'){await lkwPreviewStore(context).compareAndSet(state.revision,null);return false;}throw error;}
 assertStableStorageIdentity(stat);
 if(!stat.isDirectory()||stat.isSymbolicLink())throw new Error('The tracked Last Known Working State path is not a real directory.');
 const marker=await readLastKnownWorkingStatePreviewMarker(tracked.root,os.tmpdir());
 if(!marker||marker.token!==tracked.marker.token||marker.runId!==tracked.marker.runId||marker.workspaceId!==tracked.marker.workspaceId||marker.fingerprint!==tracked.marker.fingerprint)throw new Error('The isolated preview marker does not match the tracked copy; no files were deleted.');
 const [realRoot,realTemporary]=await Promise.all([fs.realpath(tracked.root),fs.realpath(os.tmpdir())]);if(!sameLocalPath(path.dirname(realRoot),realTemporary))throw new Error('The isolated preview resolved outside the system temporary directory.');
 const latest=await fs.lstat(tracked.root,{bigint:true});
 if(!latest.isDirectory()||latest.isSymbolicLink()||!sameStableStorageIdentity(stat,latest))throw new Error('The isolated preview directory changed. No files were deleted.');
 await fs.rm(tracked.root,{recursive:true,force:false});await lkwPreviewStore(context).compareAndSet(state.revision,null);return true;
}
async function cleanupLastKnownWorkingStatePreview(context:vscode.ExtensionContext):Promise<void>{
 const raw=(await readLkwPreviewState(context)).value;if(raw===null){void vscode.window.showInformationMessage('No tracked Last Known Working State copy needs cleanup.');return;}const tracked=trackedLastKnownWorkingStatePreview(raw);if(!tracked){void vscode.window.showErrorMessage('The tracked Last Known Working State copy metadata is invalid; no files were deleted.');return;}
 if(await isCurrentLastKnownWorkingStatePreview(tracked.root)){void vscode.window.showWarningMessage('Close the isolated Last Known Working State window before cleanup.');return;}
 const confirmation=await vscode.window.showWarningMessage('Close the isolated preview window first. Delete its tracked temporary copy?',{modal:true},'Delete Isolated Copy');if(confirmation!=='Delete Isolated Copy')return;
 try{const removed=await removeTrackedLastKnownWorkingStatePreview(context,tracked);void vscode.window.showInformationMessage(removed?'The isolated Last Known Working State copy was deleted.':'The temporary copy was already absent; its tracking record was cleared.');}catch(error){void vscode.window.showErrorMessage(`Could not clean up the isolated Last Known Working State copy: ${String(error)}`);}
}
async function removePreviousLastKnownWorkingStatePreview(context:vscode.ExtensionContext):Promise<boolean>{
 const raw=(await readLkwPreviewState(context)).value;if(raw===null)return true;const tracked=trackedLastKnownWorkingStatePreview(raw);if(!tracked)throw new Error('The tracked Last Known Working State copy metadata is invalid; clean it up manually before opening another copy.');
 const confirmation=await vscode.window.showWarningMessage('Close the previous isolated preview window first. Delete its tracked temporary copy before opening another?',{modal:true},'Delete Previous Copy');if(confirmation!=='Delete Previous Copy')return false;
 await removeTrackedLastKnownWorkingStatePreview(context,tracked);return true;
}
function workspaceRootSignature(roots:readonly vscode.WorkspaceFolder[]):string{return JSON.stringify(roots.map(folder=>folder.uri.toString()).sort());}
async function reconfigureWorkspace(context:vscode.ExtensionContext):Promise<void>{clearPendingDiagnosticActivity();await setRecording(false);await diagnosticActivityQueue.drain();await sessionReady;await flushPending();for(const item of workspaceResources.splice(0).reverse())item.dispose();for(const item of pending.values())clearTimeout(item.timer);pending.clear();lastHash.clear();recentDeletes.clear();confirmedDeletes.clear();session=undefined;store=undefined;restoreJournalStore=undefined;viewedSessionId=undefined;recording=false;sessionReady=Promise.resolve();let roots=vscode.workspace.workspaceFolders??[],signature=workspaceRootSignature(roots),isPreview=false;do{roots=vscode.workspace.workspaceFolders??[];signature=workspaceRootSignature(roots);isPreview=await isIsolatedLastKnownWorkingStateWorkspace(roots);}while(signature!==workspaceRootSignature(vscode.workspace.workspaceFolders??[]));isolatedPreviewWorkspace=isPreview;if(!shuttingDown&&!deactivated)initializeWorkspace(context);if(workspaceTransitionsPending<=1)workspaceTransitioning=false;if(store)await provider?.refresh();else provider?.sendEmptyState();}
function initializeWorkspace(context:vscode.ExtensionContext):void {
 const generation=++workspaceGeneration;const roots=vscode.workspace.workspaceFolders; if(!roots?.length) return;
 const workspaceId=workspaceIdentity(roots),historyRoot=path.join(context.globalStorageUri.fsPath,workspaceId);store=new HistoryStore(historyRoot,workspaceId,false,()=>{
  const configured=vscode.workspace.getConfiguration('parallax').get<number>('contentQuotaMiB',0);
  return contentQuotaBytes(configured);
 },limit=>{void vscode.window.showWarningMessage(`Parallax content storage reached its ${limit/1024/1024} MiB quota. New content cannot be recorded until you increase the quota.`);});restoreJournalStore=new RestoreJournalStore(historyRoot,workspaceId);
  recording=workspaceRecordingEnabled(vscode.workspace.getConfiguration('parallax').get<boolean>('recordingEnabled',true),isolatedPreviewWorkspace); if(recording) sessionReady=beginSession().catch(error=>{recording=false;console.error('Parallax could not start recording in this workspace',error);vscode.window.showWarningMessage(String(error));});
 for(const root of roots){const watcher=vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(root,'**/*'));watcher.onDidCreate(uri=>queueFile(uri,'create'));watcher.onDidChange(uri=>queueFile(uri,'modify'));watcher.onDidDelete(uri=>queueFile(uri,'delete'));workspaceResources.push(watcher);}
 workspaceResources.push(vscode.workspace.onDidDeleteFiles(event=>{if(baselineInProgress)baselineChanged=true;void sessionReady.then(()=>{if(stopping)return;for(const uri of event.files){const rel=relative(uri);if(rel&&(lastHash.has(rel)||pending.has(rel)))queueFile(uri,'delete');}}).catch(error=>console.error('Parallax delete capture failed',error));}));
 workspaceResources.push(vscode.workspace.onDidRenameFiles(e=>{if(baselineInProgress)baselineChanged=true;void sessionReady.then(()=>{if(!stopping)handleRenames(e.files);}).catch(error=>console.error('Parallax rename capture failed',error));}));
  workspaceResources.push(vscode.workspace.onDidSaveTextDocument(d=>{if(baselineInProgress)baselineChanged=true;void sessionReady.then(()=>{if(!stopping&&nativeWorkspaceUri(d.uri))enqueue(async()=>{await capture(d.uri,'save');});}).catch(error=>console.error('Parallax save capture failed',error));}));
  workspaceResources.push(vscode.languages.onDidChangeDiagnostics(event=>queueDiagnosticChanges(event.uris)));
 configureTimers();
 workspaceResources.push({dispose:()=>{if(snapshotTimer)clearInterval(snapshotTimer);if(checkpointTimer)clearInterval(checkpointTimer);}});
 installGit(context,roots[0]!,generation);
 const journalStore=restoreJournalStore;void sessionReady.then(()=>{if(store===undefined||restoreJournalStore!==journalStore)return;return announceInterruptedRestore(journalStore);}).catch(error=>console.error('Could not inspect the interrupted restore journal',error));
}
async function announceInterruptedRestore(journalStore:RestoreJournalStore):Promise<void>{
 if(process.env.PARALLAX_TEST_HOOKS==='true')return;
 let journal:RestoreJournal|undefined;try{journal=await journalStore.read();}catch{const action=await vscode.window.showWarningMessage('Parallax found an interrupted restore record that failed validation. It will not change files automatically; review the journal before continuing.','Review Recovery');if(action==='Review Recovery')await vscode.commands.executeCommand('parallax.recoverInterruptedRestore');return;}
 if(!journal||promptedRestoreTransactions.has(journal.transactionId))return;promptedRestoreTransactions.add(journal.transactionId);const action=await vscode.window.showWarningMessage('Parallax found a workspace restore that did not finish. Review the files and choose whether to complete it or return to the pre-restore state.','Review Recovery');if(action==='Review Recovery')await vscode.commands.executeCommand('parallax.recoverInterruptedRestore');
}

async function recoverInterruptedRestore():Promise<void>{
 if(recoveringRestore)return;recoveringRestore=true;let acquiredLease:HistoryStore|undefined;
 try{
  await sessionReady;const currentStore=store,journalStore=restoreJournalStore,roots=[...(vscode.workspace.workspaceFolders??[])],generation=workspaceGeneration,rootSignature=workspaceRootSignature(roots),workspaceIsCurrent=()=>!deactivated&&!shuttingDown&&workspaceGeneration===generation&&workspaceRootSignature(vscode.workspace.workspaceFolders??[])===rootSignature;if(!currentStore||!journalStore){await vscode.window.showInformationMessage('Open a workspace to inspect interrupted restore recovery.');return;}
  if(!recording){await currentStore.acquireWriterLease();acquiredLease=currentStore;}
  let journal:RestoreJournal|undefined;try{journal=await journalStore.read();}catch(error){await vscode.window.showErrorMessage(`The interrupted restore journal could not be validated and was kept unchanged: ${String(error)}`);return;}if(!journal){await vscode.window.showInformationMessage('No interrupted workspace restore needs recovery.');return;}if(recording&&(!session||!eventSequencer)){await vscode.window.showErrorMessage('The recording session is unavailable. No workspace files were changed; retry after recording starts.');return;}
  const recoveryPatterns=vscode.workspace.getConfiguration('parallax').get<string[]>('excludePatterns',[]),hasExcludedRecoveryPath=journal.entries.some(entry=>isRestorePathExcluded(entry.path,recoveryPatterns)),assertRecoveryAllowed=()=>{if(store!==currentStore||restoreJournalStore!==journalStore||!workspaceIsCurrent())throw new Error('Workspace roots changed during restore recovery; the journal was retained.');if(hasExcludedRecoveryPath||!verificationExclusionsMatch(recoveryPatterns))throw new Error('A journaled path is excluded or exclusion settings changed. Recovery was stopped and the journal was retained.');};
  assertRecoveryAllowed();
   const folderByUri=new Map(roots.map(folder=>[folder.uri.toString(),folder])),loaded:(InterruptedRestoreFile&{folderUri:string;historyPath:string;folderName:string;temporaryPath:string})[]=[];
  for(const entry of journal.entries){assertRecoveryAllowed();const folder=folderByUri.get(entry.folderUri);if(!folder||folder.uri.scheme!=='file'){await vscode.window.showWarningMessage(`Interrupted restore recovery requires the original local workspace folder: ${entry.folderUri}`);return;}
    const beforeContent=entry.beforeHash===null?undefined:await currentStore.getContent(entry.beforeHash);assertRecoveryAllowed();
    const targetContent=entry.targetHash===null?undefined:await currentStore.getContent(entry.targetHash);assertRecoveryAllowed();
    const currentContent=await readRestoreCurrentFile(folder.uri.fsPath,entry.path);assertRecoveryAllowed();
    const artifacts=await inspectRestoreArtifacts(folder.uri.fsPath,entry.path,journal.transactionId),historyPath=roots.length>1?`@${hashContent(folder.uri.toString()).slice(0,12)}/${entry.path}`:entry.path;
    loaded.push({rootPath:folder.uri.fsPath,path:entry.path,beforeHash:entry.beforeHash===null?undefined:entry.beforeHash,targetHash:entry.targetHash===null?undefined:entry.targetHash,currentContent,beforeContent,targetContent,...artifacts,folderUri:entry.folderUri,historyPath,folderName:folder.name,temporaryPath:entry.temporaryPath});
  }
  const conflictPlan=planInterruptedWorkspaceRestore(loaded,'rollback');if(conflictPlan.conflicts.length){const paths=conflictPlan.conflicts.slice(0,12).map(item=>{const row=loaded.find(file=>file.rootPath===item.rootPath&&file.path===item.path);return`${row?.folderName??item.rootPath}/${item.path}`;});await vscode.window.showWarningMessage(`Recovery stopped because ${conflictPlan.conflicts.length} affected file(s) no longer match either journaled state. No files were changed. Conflicts: ${paths.join(', ')}${conflictPlan.conflicts.length>paths.length?' …':''}`);return;}
  const choices=[{label:'Complete interrupted restore',direction:'complete' as const},{label:'Roll back to pre-restore state',direction:'rollback' as const}],selected=await vscode.window.showQuickPick(choices,{placeHolder:`Choose how to recover ${journal.entries.length} journaled path(s)`});if(!selected)return;const plan=planInterruptedWorkspaceRestore(loaded,selected.direction);if(plan.conflicts.length){await vscode.window.showWarningMessage('Recovery paths changed while the options were open. No files were changed; run recovery review again.');return;}if(secretDetectionEnabled())for(const file of loaded)assertRestoreContentsPassSecretDetection(file.currentContent,selected.direction==='complete'?file.targetContent:file.beforeContent);
   const contentHash=(content:string|undefined):string|undefined=>content===undefined?undefined:hashContent(content);
   const desiredContent=(file:typeof loaded[number])=>selected.direction==='complete'?file.targetContent:file.beforeContent;
   const changed=loaded.filter(file=>contentHash(file.currentContent)!==contentHash(desiredContent(file)));
   const staged=loaded.filter(file=>file.temporaryContent!==undefined||file.cleanupExists);
   const backups=loaded.filter(file=>file.backupExists);
   const artifacts:Array<{file:typeof loaded[number];path:string;content?:string}>=[];
   for(const file of loaded){
    if(file.temporaryContent!==undefined)artifacts.push({file,path:file.temporaryPath,content:file.temporaryContent});
    if(file.cleanupExists)artifacts.push({file,path:file.temporaryPath+'.cleanup'+(file.cleanupContent===undefined?'':'/file'),content:file.cleanupContent});
    if(file.backupExists){const directory=restoreBackupDirectoryPath(file.path,journal.transactionId);
     if(file.backupContent!==undefined)artifacts.push({file,path:directory+'/file',content:file.backupContent});
     if(file.backupNewContent!==undefined)artifacts.push({file,path:directory+'/new',content:file.backupNewContent});
     if(file.backupContent===undefined&&file.backupNewContent===undefined)artifacts.push({file,path:directory});
    }
   }
   const rows=[...changed.map(file=>`${file.folderName}/${file.path}\n${compareText(file.currentContent??'',desiredContent(file)??'',file.path).patch}`),
    ...artifacts.map(item=>`${item.file.folderName}/${item.path}\nParallax will remove this validated interrupted staging artifact.\n${compareText(item.content??'','',item.path).patch}`)];
   assertRecoveryAllowed();
   const doc=await vscode.workspace.openTextDocument({language:'diff',content:`Interrupted restore recovery preview — ${selected.label}\n${changed.length} workspace file(s) will change; ${artifacts.length} validated staging artifact(s) will be removed. Files changed since the interruption block recovery and remain untouched.\n\n${rows.join('\n\n')}`});
   assertRecoveryAllowed();await vscode.window.showTextDocument(doc,{preview:true});
   const confirmation=await vscode.window.showWarningMessage(`${selected.label} for ${changed.length} workspace file(s), removing ${artifacts.length} validated staging artifact(s)? Parallax will verify all journaled file states again before writing.`,{modal:true},selected.label);if(confirmation!==selected.label)return;if(store!==currentStore||restoreJournalStore!==journalStore||!workspaceIsCurrent()){await vscode.window.showWarningMessage('Workspace roots changed during the recovery preview. No files were changed; the journal was retained.');return;}
  await vscode.window.withProgress({location:vscode.ProgressLocation.Notification,title:'Recovering interrupted restore',cancellable:true},async(progress,token)=>schedule(async()=>{
    progress.report({message:'Checking journaled files'});
    if(store!==currentStore||restoreJournalStore!==journalStore||!workspaceIsCurrent())throw new Error('Workspace roots changed during restore recovery; no files were changed.');
    for(const file of loaded){assertRecoveryAllowed();if(!workspaceIsCurrent())throw new Error('Workspace roots changed during restore recovery; no files were changed.');const latest=await readRestoreCurrentFile(file.rootPath,file.path),latestHash=latest===undefined?undefined:hashContent(latest),previewHash=file.currentContent===undefined?undefined:hashContent(file.currentContent);if(latestHash!==previewHash)throw new Error(`Recovery path changed after preview: ${file.folderName}/${file.path}`);assertRestoreContentsPassSecretDetection(recording?latest:undefined,desiredContent(file));const latestArtifacts=await inspectRestoreArtifacts(file.rootPath,file.path,journal.transactionId);if(latestArtifacts.temporaryContent!==file.temporaryContent||latestArtifacts.backupExists!==file.backupExists||latestArtifacts.backupContent!==file.backupContent||latestArtifacts.backupNewContent!==file.backupNewContent||latestArtifacts.cleanupExists!==file.cleanupExists||latestArtifacts.cleanupContent!==file.cleanupContent)throw new Error(`Recovery staging changed after preview: ${file.folderName}/${file.path}`);}
    if(token.isCancellationRequested)throw new Error('Workspace restore recovery cancelled');for(const file of staged){assertRecoveryAllowed();if(token.isCancellationRequested)throw new Error('Workspace restore recovery cancelled');if(!workspaceIsCurrent())throw new Error('Workspace roots changed during restore recovery; the journal was retained.');await removeRestoreTemporaryFile(file.rootPath,file.path,journal.transactionId,[file.beforeHash===null?undefined:file.beforeHash,file.targetHash===null?undefined:file.targetHash]);}
    const allowed=(file:typeof loaded[number])=>[file.beforeHash,file.targetHash];
    const preserved=new Set<typeof loaded[number]>();
    for(const file of backups){
     assertRecoveryAllowed();
     if(token.isCancellationRequested||!workspaceIsCurrent())throw new Error('Workspace restore recovery cancelled; the journal was retained.');
     if(file.currentContent===undefined){preserved.add(file);continue;}
     await removeRestoreBackupFile(file.rootPath,file.path,journal.transactionId,allowed(file));
    }
    let completed=0;const report=restoreProgressReporter(progress),byPath=new Map(loaded.map(file=>[file.rootPath+'\n'+file.path,file]));
    const total=plan.groups.reduce((sum,group)=>sum+group.entries.length,0);
    for(const group of plan.groups)for(const entry of group.entries){
     assertRecoveryAllowed();
     if(token.isCancellationRequested||!workspaceIsCurrent())throw new Error('Workspace restore recovery cancelled; the journal was retained.');
     const file=byPath.get(group.rootPath+'\n'+entry.path)!;
     await restoreFile(group.rootPath,entry.path,entry.expectedCurrentHash,entry.historicalContent,journal.transactionId,
      preserved.has(file)?allowed(file):undefined);
     report(++completed,total);
    }
    for(const file of preserved){
     assertRecoveryAllowed();
     if(token.isCancellationRequested||!workspaceIsCurrent())throw new Error('Workspace restore recovery cancelled; the journal was retained.');
     await removeRestoreBackupFile(file.rootPath,file.path,journal.transactionId,allowed(file));
    }
    if(!workspaceIsCurrent())throw new Error('Workspace roots changed during restore recovery; the journal was retained.');
    if(recording){for(const file of loaded){assertRecoveryAllowed();const content=desiredContent(file),metadata=changed.includes(file)?{operation:'parallax-recovery'}:undefined;if(content===undefined){lastHash.delete(file.historyPath);await record({kind:'delete',path:file.historyPath,metadata});}else{const hash=await currentStore.storeContent(content);lastHash.set(file.historyPath,hash);await record({kind:'modify',path:file.historyPath,contentHash:hash,previousHash:file.currentContent===undefined?undefined:hashContent(file.currentContent),metadata});}}}
    if(!workspaceIsCurrent())throw new Error('Workspace roots changed during restore recovery; the journal was retained.');
   await journalStore.clear(journal.transactionId);
  }));
  await vscode.window.showInformationMessage(`${selected.label} completed. The interrupted restore journal was cleared.`);
 }catch(error){await vscode.window.showErrorMessage(`Could not recover the interrupted workspace restore. The journal was retained: ${String(error)}`);}finally{if(acquiredLease)await acquiredLease.releaseWriterLease().catch(error=>console.error('Could not release interrupted restore recovery lease',error));recoveringRestore=false;}
}

async function runVerification(context:vscode.ExtensionContext,recovery?:RecoveryVerificationReference[]):Promise<void>{
 if(shuttingDown||deactivated)return;
 const roots=[...(vscode.workspace.workspaceFolders??[])];if(!roots.length){void vscode.window.showWarningMessage('Open a workspace before running a Parallax verification profile.');return;}
 if(!vscode.workspace.isTrusted){void vscode.window.showWarningMessage('Trust this workspace before running a Parallax verification profile.');return;}
 const configuration=vscode.workspace.getConfiguration('parallax');
 if(!configuration.get<boolean>('verificationEnabled',false)){const action=await vscode.window.showInformationMessage('Verification capture is disabled. Enable it in Parallax settings to run a configured profile.','Open Settings');if(shuttingDown||deactivated)return;if(action)await vscode.commands.executeCommand('workbench.action.openSettings',`${extensionSettingsQuery(context.extension.packageJSON)} parallax.verificationEnabled`);return;}
 let profiles;try{profiles=parseVerificationProfiles(configuration.get<unknown>('verificationProfiles',[]));}catch(error){void vscode.window.showErrorMessage(`Parallax verification settings are invalid: ${String(error)}`);return;}
 if(!profiles.length){const action=await vscode.window.showInformationMessage('No verification profiles are configured. Add one in Parallax settings.','Open Settings');if(shuttingDown||deactivated)return;if(action)await vscode.commands.executeCommand('workbench.action.openSettings',`${extensionSettingsQuery(context.extension.packageJSON)} parallax.verificationProfiles`);return;}
 const selected=await vscode.window.showQuickPick(profiles.map(profile=>({label:profile.label,description:profile.id,profile})),{placeHolder:'Choose a configured verification profile'});if(shuttingDown||deactivated||!selected)return;
 let root=vscode.workspace.workspaceFolders?.length===1?vscode.workspace.workspaceFolders[0]:undefined;
 if(!root){const folder=await vscode.window.showQuickPick(roots.map(item=>({label:item.name,description:item.uri.scheme==='file'?item.uri.fsPath:item.uri.toString(),folder:item})),{placeHolder:'Choose the workspace folder where the verification command will run'});if(shuttingDown||deactivated||!folder)return;root=folder.folder;}
 if(root.uri.scheme!=='file'){void vscode.window.showWarningMessage('Configured verification commands currently run only in local file-system workspace folders.');return;}
 let cwd:string;
 try{cwd=await resolveVerificationWorkingDirectory(root.uri.fsPath,selected.profile.cwd);}catch(error){if(!shuttingDown&&!deactivated)void vscode.window.showErrorMessage(`Verification working directory is invalid: ${String(error)}`);return;}
 if(shuttingDown||deactivated)return;
 const confirmation=await vscode.window.showWarningMessage(`Run “${selected.profile.program}” for the configured “${selected.profile.label}” profile in “${root.name}”? The process inherits the extension host environment and can access local project files. Parallax stores file fingerprints and the exit result; command arguments, environment values, and output are not saved.${selected.profile.evidence?.environment?' Host environment fingerprints are enabled.':''}${(selected.profile.evidence?.jestReport||selected.profile.evidence?.junitReport)?' Hashed test IDs and statuses are enabled.':''}${selected.profile.evidence?.mutations?' Workspace change notification counts are enabled.':''}${selected.profile.evidence?.mutationPaths?' Hashed path IDs and per-path counts are enabled.':''}`,{modal:true},'Run verification');if(shuttingDown||deactivated||confirmation!=='Run verification')return;
 const workspaceId=workspaceIdentity(roots);if(workspaceIdentity(vscode.workspace.workspaceFolders??[])!==workspaceId){void vscode.window.showWarningMessage('The workspace roots changed while verification was being prepared. Run the profile again for the current workspace.');return;}const verificationStore=VerificationStore.forHistory(path.join(context.globalStorageUri.fsPath,workspaceId),workspaceId);
 const progressTask=Promise.resolve(vscode.window.withProgress({location:vscode.ProgressLocation.Notification,title:`Parallax: ${selected.profile.label}`,cancellable:true},async(_progress,token)=>{
  const cancellation=new vscode.CancellationTokenSource();activeVerificationCancellations.add(cancellation);let workspaceChanged=false;const cancelFromUser=token.onCancellationRequested(()=>cancellation.cancel()),cancelFromWorkspace=vscode.workspace.onDidChangeWorkspaceFolders(()=>{workspaceChanged=true;cancellation.cancel();});
  const mutationObservation=selected.profile.evidence?.mutations?watchVerificationMutations(roots,selected.profile.evidence.mutationPaths):undefined;
  try{
  const startedAt=Date.now(),runId=randomUUID();let beforeEndpoint:VerificationEndpointCapture;try{beforeEndpoint=await captureVerificationEndpoint(context,roots,workspaceId,recovery,()=>cancellation.token.isCancellationRequested);}catch(error){if(!(error instanceof WorkspaceReferenceCancelledError))void vscode.window.showErrorMessage(`Could not fingerprint the workspace before verification: ${String(error)}`);return;}const before=beforeEndpoint.state;
  if(cancellation.token.isCancellationRequested)return;
  if(recovery&&(!beforeEndpoint.recoveryMatched||!beforeEndpoint.historyPoint)){void vscode.window.showWarningMessage('Verification was not started. The recovered state could not be matched to current recorded history. Run a regular verification profile if needed.');return;}
  if(cancellation.token.isCancellationRequested)return;
  if(workspaceIdentity(vscode.workspace.workspaceFolders??[])!==workspaceId){void vscode.window.showWarningMessage('The workspace roots changed before verification could start. Run the profile again for the current workspace.');return;}
  const profileFingerprint=verificationProfileFingerprint(selected.profile);
  const startEntry:VerificationRunStarted={schemaVersion:1,kind:'started',runId,workspaceId,...(session?.workspaceId===workspaceId?{sessionId:session.id}:{}),profileId:selected.profile.id,...(profileFingerprint?{profileFingerprint}:{}),startedAt,before};
  try{await verificationStore.append(startEntry);}catch(error){void vscode.window.showErrorMessage(`Could not save verification history; the command was not started: ${String(error)}`);return;}
  if(beforeEndpoint.historyPoint){const link:VerificationHistoryLink={schemaVersion:1,kind:'endpoint-link',runId,workspaceId,phase:'before',...beforeEndpoint.historyPoint,fingerprint:before.fingerprint,linkedAt:Date.now()};try{await verificationStore.appendHistoryLink(link);}catch(error){console.warn('Parallax could not link the before verification state to history',error);if(recovery){void vscode.window.showWarningMessage('Verification was not started because the recovered state could not be linked to history.');return;}}}
  if(recovery&&beforeEndpoint.historyPoint){
   try{await verificationStore.appendRecoveryLink({schemaVersion:1,kind:'recovery-link',runId,workspaceId,
    sessionId:beforeEndpoint.historyPoint.sessionId,beforeFingerprint:before.fingerprint,references:recovery,linkedAt:Date.now()});}
   catch(error){void vscode.window.showWarningMessage(`Verification was not started because its recovery link could not be saved: ${String(error)}`);return;}
  }
  const {process:processResult,evidence:baseEvidence}=await runVerificationWithEvidence(selected.profile,cwd,cancellation.token,runId,workspaceId);
  let afterEndpoint;try{afterEndpoint=await captureVerificationEndpoint(context,roots,workspaceId,undefined,()=>cancellation.token.isCancellationRequested);if(workspaceChanged||!processResult.executionScopeStopped)afterEndpoint={...afterEndpoint,state:{...afterEndpoint.state,complete:false},historyPoint:undefined};}catch(error){if(!(error instanceof WorkspaceReferenceCancelledError))console.warn('Parallax could not fingerprint the workspace after verification',error);}const after=afterEndpoint?.state;
  const mutations=mutationObservation?.finish(),evidence=mutations?attachVerificationMutations(baseEvidence,runId,workspaceId,mutations):baseEvidence;
  const endpointRelation=verificationStateRelation(before,after),relation=endpointRelation==='exact'&&mutations&&(mutations.coverage==='incomplete'||mutations.fileEvents+mutations.documentChanges>0)?'incomplete':endpointRelation,completedAt=Math.max(startedAt,processResult.endedAt),completion:VerificationRunCompleted={schemaVersion:1,kind:'completed',runId,workspaceId,profileId:selected.profile.id,endedAt:completedAt,durationMs:Math.max(0,completedAt-startedAt),result:processResult.result,...(processResult.exitCode!==undefined?{exitCode:processResult.exitCode}:{}),...(after?{after}:{}),stateRelation:relation};
  try{await verificationStore.append(completion);}catch(error){void vscode.window.showErrorMessage(`Verification finished, but Parallax could not save its result: ${String(error)}`);return;}
  if(evidence)try{await verificationStore.appendEvidence(evidence);}catch{void vscode.window.showWarningMessage('Verification finished, but its optional evidence could not be saved.');}
  let linked=false;
  if(afterEndpoint?.historyPoint&&startEntry.sessionId===afterEndpoint.historyPoint.sessionId){const link:VerificationHistoryLink={schemaVersion:1,kind:'endpoint-link',runId,workspaceId,phase:'after',...afterEndpoint.historyPoint,fingerprint:after!.fingerprint,linkedAt:Date.now()};try{await verificationStore.appendHistoryLink(link);linked=true;}catch(error){console.warn('Parallax could not link the after verification state to history',error);}}
  const observedChanges=!!mutations&&mutations.fileEvents+mutations.documentChanges>0;
  const status=processResult.result==='passed'&&relation==='exact'?'passed; eligible-file manifests matched at start and end':processResult.result==='passed'&&relation==='spanned'?'passed, but workspace files changed while it ran':processResult.result==='passed'&&observedChanges?'passed, but workspace change notifications were observed':processResult.result==='passed'?'passed, but complete workspace-state evidence is unavailable':processResult.result==='failed'&&relation==='exact'?'failed; eligible-file manifests matched at start and end':processResult.result==='failed'?'failed, but workspace-state evidence is incomplete or changed':processResult.result==='cancelled'?'cancelled':processResult.result==='timed-out'?'timed out':`could not start or complete reliably (${relation} state evidence)`;
  void vscode.window.showInformationMessage(`Parallax verification ${status} (${(completion.durationMs/1000).toFixed(1)}s).`);
  const automatic=checkpointTriggerEnabled(vscode.workspace.getConfiguration('parallax').get<unknown>('automaticCheckpointTriggers',[]),'after-verification');
  const suggestion=verifiedCheckpointSuggestion({enabled:automatic||vscode.workspace.getConfiguration('parallax').get<boolean>('suggestVerifiedCheckpoints',false),
    result:processResult.result,relation,linked,profileId:selected.profile.id});
  if(suggestion&&afterEndpoint?.historyPoint&&store&&session?.id===afterEndpoint.historyPoint.sessionId){
    const point=afterEndpoint.historyPoint;
    if(automatic)await checkpointVerifiedEndpoint(store,point.sessionId,point.sequence,suggestion,workspaceId,()=>cancellation.token.isCancellationRequested);
    else void suggestVerifiedCheckpoint(store,point.sessionId,point.sequence,suggestion,workspaceId);
  }
  }finally{mutationObservation?.dispose();activeVerificationCancellations.delete(cancellation);cancelFromUser.dispose();cancelFromWorkspace.dispose();cancellation.dispose();}
 }));
 activeVerificationTasks.add(progressTask);try{await progressTask;}finally{activeVerificationTasks.delete(progressTask);}
}
const checkpointSuggestionClaims=new CheckpointSuggestionClaims();
const checkpointActivity=new CheckpointActivityTracker();
const checkpointTransitionClaims=new CheckpointTransitionClaims();
class CheckpointTimelineError extends Error {}
/** Save a named checkpoint for an authenticated historical file event. */
async function bookmarkHistoricalEvent(sessionId:string,eventId:string,sequence:number):Promise<void>{
 const history=store,active=session;
 if(!history||!active||!recording||stopping||workspaceTransitioning){void vscode.window.showWarningMessage('Start recording before bookmarking a historical point.');return;}
 const policy=historicalAccessPolicy();
 const current=()=>!shuttingDown&&!deactivated&&recording&&!stopping&&!workspaceTransitioning&&store===history&&
  session?.id===active.id&&(viewedSessionId??session?.id)===sessionId&&historicalAccessMatches(policy);
 try{
  const source=await history.getSession(sessionId);
  const event=(await history.eventsBetween(sessionId,sequence-1,sequence,1))[0];
  if(!source||!event||event.id!==eventId||event.sequence!==sequence||!event.path||
   !['create','modify','save','delete','rename'].includes(event.kind))throw new Error('The selected file event is unavailable.');
  const visible=await visibleHistoricalEventIds(history,sessionId,[event],policy.patterns,policy.rootPrefixes,()=>!current());
  if(!visible.has(eventId)||!current())throw new Error('The selected event is excluded or no longer available.');
  const validName=(value:string)=>!!value.trim()&&value.trim().length<=100&&!/[\x00-\x1f\x7f]/.test(value)&&!containsLikelySecret(value);
  const name=await vscode.window.showInputBox({title:'Bookmark historical point',prompt:`Name the checkpoint for event #${sequence}.`,validateInput:value=>
   validName(value)?undefined:'Enter a short name without credentials or control characters.'});
  if(!name||!current())return;
  if(!validName(name))throw new Error('Invalid bookmark name.');
  await flushPending();
  await schedule(async()=>{
   if(!current())throw new Error('The workspace or recording session changed.');
   await writeSnapshot(sessionId,sequence,{visible:createHistoricalPathVisibility(policy.patterns,policy.rootPrefixes),current});
   if(!current())throw new Error('The workspace or recording session changed.');
   const checkpoint=await history.checkpoint(sessionId,`Bookmark: ${name.trim()}`,sequence);
   if(sessionId===active.id){
    checkpointActivity.checkpoint(sequence);
    try{await record({kind:'checkpoint',name:checkpoint.name,metadata:{checkpointId:checkpoint.id}});}
    catch(error){throw new CheckpointTimelineError(`Checkpoint ${checkpoint.id} was saved, but its timeline event failed: ${String(error)}`);}
   }
  });
  await provider?.refresh().catch(error=>console.warn('Parallax could not refresh the bookmark list',error));
  if(current())void vscode.window.showInformationMessage('Historical point bookmarked.');
 }catch(error){if(!shuttingDown&&!deactivated)void vscode.window.showWarningMessage(`Could not bookmark the historical point: ${String(error)}`);}
}
/** Save the linked verification endpoint, even if later events have arrived. */
async function checkpointVerifiedEndpoint(history:HistoryStore,sessionId:string,sequence:number,name:string,workspaceId:string,cancelled:()=>boolean):Promise<void>{
 const current=()=>!cancelled()&&!shuttingDown&&!deactivated&&!stopping&&!workspaceTransitioning&&!isolatedPreviewWorkspace&&recording&&
  store===history&&session?.id===sessionId&&workspaceIdentity(vscode.workspace.workspaceFolders??[])===workspaceId&&
  checkpointTriggerEnabled(vscode.workspace.getConfiguration('parallax').get<unknown>('automaticCheckpointTriggers',[]),'after-verification');
 try{await schedule(async()=>{
  if(!current())return;
  await writeSnapshot(sessionId,sequence);
  if(!current())return;
  const checkpoint=await history.checkpoint(sessionId,name,sequence);
  checkpointActivity.checkpoint(sequence);
  try{await record({kind:'checkpoint',name,metadata:{checkpointId:checkpoint.id}});}
  catch(error){throw new CheckpointTimelineError(`Checkpoint ${checkpoint.id} was saved, but its timeline event failed: ${String(error)}`);}
 });}catch(error){if(!shuttingDown&&!deactivated)void vscode.window.showWarningMessage(`Could not complete the automatic verification checkpoint: ${String(error)}`);}
}
/** Called from the serialized event pipeline while recording is active. */
async function createPolicyCheckpoint(trigger:CheckpointTrigger,history:HistoryStore,sessionId:string):Promise<void>{
 const enabled=()=>checkpointTriggerEnabled(vscode.workspace.getConfiguration('parallax').get<unknown>('automaticCheckpointTriggers',[]),trigger);
 const current=()=>enabled()&&recording&&!stopping&&!workspaceTransitioning&&!isolatedPreviewWorkspace&&store===history&&session?.id===sessionId;
 if(!current()||trigger==='interval'&&!checkpointActivity.hasChanges())return;
 const point=seq;await writeSnapshot(sessionId,point);
 if(!current())return;
 const checkpoint=await history.checkpoint(sessionId,`Automatic: ${trigger}`,point);
 try{await record({kind:'checkpoint',name:checkpoint.name,metadata:{checkpointId:checkpoint.id}});}
 catch(error){throw new CheckpointTimelineError(`Checkpoint ${checkpoint.id} was saved, but its timeline event failed: ${String(error)}`);}
 checkpointActivity.checkpoint();
}
async function suggestVerifiedCheckpoint(history:HistoryStore,sessionId:string,sequence:number,name:string,workspaceId:string):Promise<void>{
 const current=()=>!shuttingDown&&!deactivated&&!stopping&&!workspaceTransitioning&&!isolatedPreviewWorkspace&&recording&&store===history&&session?.id===sessionId&&
   workspaceIdentity(vscode.workspace.workspaceFolders??[])===workspaceId&&
   vscode.workspace.getConfiguration('parallax').get<boolean>('suggestVerifiedCheckpoints',false);
 try{
  if(!current()||!checkpointSuggestionClaims.claim(sessionId,sequence,name))return;
  const action=await vscode.window.showInformationMessage(`Create checkpoint “${name}” at verified history sequence ${sequence}?`,'Create checkpoint');
  if(action!=='Create checkpoint'||!current())return;
  await schedule(async()=>{
   if(!current())throw new Error('The recording session changed');
   await writeSnapshot(sessionId,sequence);
   if(!current())throw new Error('The recording session changed');
   const checkpoint=await history.checkpoint(sessionId,name,sequence);
   try{await record({kind:'checkpoint',name:checkpoint.name,metadata:{checkpointId:checkpoint.id}});}
   catch(error){if(!shuttingDown&&!deactivated)void vscode.window.showWarningMessage(`Checkpoint “${checkpoint.name}” was saved, but its timeline event could not be recorded: ${String(error)}`);}
  });
  void vscode.window.showInformationMessage(`Checkpoint “${name}” created.`);
 }catch(error){if(!shuttingDown&&!deactivated)void vscode.window.showWarningMessage(`Could not create the suggested checkpoint: ${String(error)}`);}
}
async function openRegressionInvestigation(context:vscode.ExtensionContext,runId?:string,expectedSession?:string):Promise<void>{
 const history=store,roots=vscode.workspace.workspaceFolders??[];
 if(!history||roots.length!==1||roots[0]?.uri.scheme!=='file'){
  void vscode.window.showInformationMessage('Regression investigation requires one local workspace root and recorded verification history.');return;
 }
 const initialSession=viewedSessionId,policy=historicalAccessPolicy(),verification=new VerificationStore(path.join(context.globalStorageUri.fsPath,history.workspaceId,'verification'),history.workspaceId);
 const current=()=>store===history&&viewedSessionId===initialSession&&historicalAccessMatches(policy)&&!shuttingDown&&!deactivated;
 try{
  if(!runId){
   const runs=(await verification.runs()).filter(run=>run.status==='failed'&&run.sessionId).slice(0,100);
   if(!current())return;
   if(!runs.length){void vscode.window.showInformationMessage('No failed verification with matching endpoints is available.');return;}
   const selected=await vscode.window.showQuickPick(runs.map(run=>({label:run.profileId,description:new Date(run.startedAt).toLocaleString(),runId:run.runId})),
    {title:'Investigate a failed verification',placeHolder:'Select a failed run'});
   if(!selected||!current())return;runId=selected.runId;
  }
  const investigation=await buildRegressionInvestigation(history,verification,runId,policy.patterns);
  if(!current()||expectedSession&&investigation.sessionId!==expectedSession)return;
  await vscode.commands.executeCommand('parallax.timeline.focus');
  if(current())await provider?.showInvestigation(history,investigation);
 }catch(error){if(current())void vscode.window.showWarningMessage(`Could not investigate the verification: ${String(error)}`);}
}
async function showHistoricalChangeImpact(history:HistoryStore,sessionId:string,before:number,after:number,file:string):Promise<void>{
 const roots=vscode.workspace.workspaceFolders??[];
 if(roots.length!==1||roots[0]?.uri.scheme!=='file')return;
 const policy=historicalAccessPolicy(),current=()=>store===history&&viewedSessionId===sessionId&&
  historicalAccessMatches(policy)&&!shuttingDown&&!deactivated&&!workspaceTransitioning;
 try{
  if(!current())return;
  const result=await vscode.window.withProgress({location:vscode.ProgressLocation.Window,title:'Analyzing historical change impact',cancellable:true},
   async(_progress,token)=>analyzeHistoricalChangeImpact(history,sessionId,before,after,file,policy.patterns,()=>token.isCancellationRequested||!current(),roots.length===1));
  if(!current())return;
  const items:(vscode.QuickPickItem&{action?:string;file?:string;sequence?:number;line?:number})[]=[
   ...(result.semanticBindings?.entries.some(binding=>binding.relation==='rename-candidate')&&recording
    ?[{label:'Review semantic rename recovery',description:'Preview across affected files',action:'semantic-recovery'}]:[]),
   ...result.symbols.map(symbol=>({label:`${symbol.change} · ${symbol.name}`,description:symbol.kind,detail:'Exported declaration syntax'})),
   ...result.imports.added.map(file=>({label:file,description:'Local import added',file,sequence:after})),
   ...result.imports.removed.map(file=>({label:file,description:'Local import removed',file,sequence:before})),
   ...(result.references?.entries??[]).map(ref=>({label:ref.symbol,description:`Reference · ${ref.path}:${ref.line}`,detail:'TypeScript symbol resolution',file:ref.path,sequence:after,line:ref.line})),
   ...(result.semanticBindings?.entries??[]).flatMap(binding=>[
    {label:`${binding.before.name} → ${binding.after.name}`,description:binding.relation==='rename-candidate'?'Rename candidate · before':'Binding continuity · before',
     detail:`Resolved import ${binding.localName} in ${binding.consumer}`,file,sequence:before,line:binding.before.line},
    {label:`${binding.before.name} → ${binding.after.name}`,description:binding.relation==='rename-candidate'?'Rename candidate · after':'Binding continuity · after',
     detail:`Resolved import ${binding.localName} in ${binding.consumer}`,file,sequence:after,line:binding.after.line},
    {label:binding.localName,description:`Consumer · ${binding.consumer}:${binding.afterImportLine}`,detail:'Resolved import at the later endpoint',
     file:binding.consumer,sequence:after,line:binding.afterImportLine},
   ]),
   ...result.dependents.map(item=>({label:item.path,description:`Import distance ${item.distance}`,detail:`Via ${item.via}`,file:item.path,sequence:after})),
  ];
  if(!items.length){void vscode.window.showInformationMessage(`No supported declaration or local import changes were found.${result.incomplete?' Coverage is incomplete.':''}`);return;}
  const picked=await vscode.window.showQuickPick(items,{title:`Historical impact · ${file}`,
   placeHolder:`${result.incomplete?'Incomplete coverage · ':''}${result.unresolvedImports} unresolved local imports · references ${result.references?.status??'unavailable'} · bindings ${result.semanticBindings?.status??'unavailable'}`,matchOnDescription:true,matchOnDetail:true});
  if(!picked||!current())return;
  if('action' in picked&&picked.action==='semantic-recovery'){
   await reviewSemanticRenameRecovery(history,sessionId,before,after,file,policy,current);return;
  }
  if(!('file' in picked)||typeof picked.file!=='string')return;
  const sequence='sequence' in picked&&typeof picked.sequence==='number'?picked.sequence:after;
  const uri=vscode.Uri.from({scheme:'parallax-history',path:`/${sequence}/${path.posix.basename(picked.file)}`,
   query:JSON.stringify({sessionId,sequence,path:picked.file})});
  const document=await vscode.workspace.openTextDocument(uri);if(current())await vscode.window.showTextDocument(document,{preview:true,...('line' in picked&&typeof picked.line==='number'?{selection:new vscode.Range(picked.line-1,0,picked.line-1,0)}:{})});
 }catch(error){if(current())void vscode.window.showWarningMessage(`Historical impact analysis stopped. ${String(error)}`);}
}

async function reviewSemanticRenameRecovery(history:HistoryStore,sessionId:string,before:number,after:number,file:string,
 policy:ReturnType<typeof historicalAccessPolicy>,viewCurrent:()=>boolean):Promise<void>{
 const roots=vscode.workspace.workspaceFolders??[],root=roots[0],activeSession=session,journal=restoreJournalStore;
 if(!vscode.workspace.isTrusted||roots.length!==1||root?.uri.scheme!=='file'||!activeSession||!journal||!recording){
  void vscode.window.showInformationMessage('Start recording in one trusted local workspace before reviewing recovery.');return;
 }
 const rootPath=root.uri.fsPath,folderUri=root.uri.toString();
 const current=()=>viewCurrent()&&store===history&&session===activeSession&&restoreJournalStore===journal&&recording&&
  !stopping&&!shuttingDown&&!deactivated&&!workspaceTransitioning&&!isolatedPreviewWorkspace&&vscode.workspace.isTrusted&&
  historicalAccessMatches(policy)&&vscode.workspace.workspaceFolders?.length===1&&vscode.workspace.workspaceFolders[0]?.uri.toString()===folderUri;
 const sources=await vscode.window.withProgress({location:vscode.ProgressLocation.Window,title:'Preparing semantic recovery',cancellable:true},
  async(_progress,token)=>{
   const cancelled=()=>token.isCancellationRequested||!current();
   const data=await semanticRecoverySources(history,sessionId,before,after,file,policy.patterns,cancelled,roots.length===1);
   const choices=await runSemanticRecoveryWorker({...data,target:file},cancelled);return {data,choices};
  });
 if(!current())return;
 if(!sources.choices.length){void vscode.window.showInformationMessage('No supported semantic rename recovery is available for these endpoints.');return;}
 const choice=await vscode.window.showQuickPick(sources.choices.map(item=>({label:item.label,description:item.files.map(f=>f.path).join(', '),item})),
  {title:'Review semantic rename recovery',placeHolder:'Choose a rename to revalidate against current files'});
 if(!choice||!current())return;
 const {verifySemanticRecoveryInventory}=await import('./core/semanticRecoveryInventory');
 const selected=new Set(choice.item.files.map(affected=>affected.path));
 if([...selected].some(name=>!isHistoricalPathVisible(name,policy.patterns,policy.rootPrefixes)))throw new Error('Recovery context changed');
 const inventory=await verifySemanticRecoveryInventory(rootPath,sources.data.current,policy.patterns,selected,()=>!current());
 const live=Object.fromEntries([...selected].map(name=>[name,inventory[name]!]));
 const refreshed=await vscode.window.withProgress({location:vscode.ProgressLocation.Window,title:'Revalidating live bindings',cancellable:true},
  async(_progress,token)=>runSemanticRecoveryWorker({...sources.data,target:file,selectionId:choice.item.id,live},()=>token.isCancellationRequested||!current()));
 if(!current()||!refreshed[0])return;
 const plan=await createWorkspaceSelectiveRecoveryPlan(refreshed[0].files.map(f=>({...f,current:f.base})));
 if(!current())return;
 if(plan.files.some(f=>f.status==='conflict'))throw new Error('Semantic recovery has conflicts. No files were changed.');
 const ready=plan.files.filter(f=>f.status==='ready');if(!ready.length)return;
 const preview=ready.map(f=>`${f.path}\n${f.preview??''}`).join('\n\n');
 if(Buffer.byteLength(preview)>4*1024*1024)throw new Error('Recovery preview exceeds 4 MiB');
 const document=await vscode.workspace.openTextDocument({language:'diff',content:`Semantic rename recovery\nBindings were checked against the recorded project and current source inventory.\n\n${preview}`});
 if(!current())return;await vscode.window.showTextDocument(document,{preview:true});
 const accepted=await vscode.window.showWarningMessage(`Apply the reviewed rename to ${ready.length} file(s)? Current contents will be journaled.`,{modal:true},'Apply rename');
 if(accepted!=='Apply rename'||!current())return;
 const recovery=await vscode.window.withProgress({location:vscode.ProgressLocation.Notification,title:'Applying semantic recovery',cancellable:true},
  async(_progress,token)=>applyReviewedWorkspacePlan({history,activeSession,journal,rootPath,folderUri,policy,current,plan,
   verifySource:async()=>{await verifySemanticRecoveryInventory(rootPath,inventory,policy.patterns,new Set(),()=>token.isCancellationRequested||!current());}},token));
 const action=await vscode.window.showInformationMessage('Semantic recovery applied. Verify the result with a configured profile.','Run verification');
 if(action==='Run verification'&&current())await runVerification(activeContext!,recovery);
}
async function showHistoricalDependencyGraph():Promise<void>{
 await sessionReady;const history=store,sessionId=viewedSessionId,roots=vscode.workspace.workspaceFolders??[];
 if(!history||!sessionId||roots.length!==1||roots[0]?.uri.scheme!=='file'){
  void vscode.window.showInformationMessage('Select a history session in one local workspace first.');return;
 }
 const access=historicalAccessPolicy(),current=()=>store===history&&viewedSessionId===sessionId&&
  historicalAccessMatches(access)&&!shuttingDown&&!deactivated&&!workspaceTransitioning;
 try{
  const latest=(await history.eventPage(sessionId,Number.MAX_SAFE_INTEGER,1))[0]?.sequence;
  if(!current()||latest===undefined||latest<2)return;
  const input=await vscode.window.showInputBox({title:'Historical dependency graph',
   prompt:'Enter a recorded sequence from 2 to 5,000. The graph includes local syntax-level imports.',
   value:String(Math.min(latest,5000)),validateInput:value=>/^\d+$/.test(value)&&Number(value)>=2&&Number(value)<=Math.min(latest,5000)?
    undefined:'Enter a sequence in the supported range.'});
  if(input===undefined||!current())return;
  const sequence=Number(input);
  const graph=await vscode.window.withProgress({location:vscode.ProgressLocation.Window,title:'Loading historical dependency graph',cancellable:true},
   async(_progress,token)=>historicalDependencyGraph(history,sessionId,sequence,access.patterns,()=>token.isCancellationRequested||!current(),roots.length===1));
  if(!current())return;
  const content=['Parallax historical dependency graph',`Session: ${sessionId} · sequence: ${sequence}`,
   `Coverage: ${graph.incomplete?'incomplete':'bounded syntax analysis'} · unresolved local imports: ${graph.unresolvedImports}`,
   'Edges describe observed import syntax. Dynamic and configured module resolution may be incomplete.','',
   ...graph.edges.slice(0,2000).map(edge=>`${edge.importer} → ${edge.dependency}`),
   ...(graph.edges.length>2000?[`Showing 2,000 of ${graph.edges.length} edges.`]:[])].join('\n');
  const doc=await vscode.workspace.openTextDocument({language:'plaintext',content});
  if(current())await vscode.window.showTextDocument(doc,{preview:true});
 }catch(error){if(current())void vscode.window.showWarningMessage(`Dependency graph unavailable. ${String(error)}`);}
}
async function selectHistoricalChangeImpact():Promise<void>{
 await sessionReady;const history=store,sessionId=viewedSessionId;
 if(!history||!sessionId){void vscode.window.showInformationMessage('Select a recorded history session first.');return;}
 const roots=vscode.workspace.workspaceFolders??[];
 if(roots.length!==1||roots[0]?.uri.scheme!=='file'){void vscode.window.showInformationMessage('Historical impact requires one local workspace root.');return;}
 const policy=historicalAccessPolicy(),visible=createHistoricalPathVisibility(policy.patterns,[]);
 const current=()=>store===history&&viewedSessionId===sessionId&&historicalAccessMatches(policy)&&!shuttingDown&&!deactivated;
 try{
  const events=await history.eventPage(sessionId,Number.MAX_SAFE_INTEGER,500);
  if(!current())return;
  const choices=events.filter(event=>event.sequence>2&&event.path&&/\.(ts|tsx|js|jsx|py)$/i.test(event.path)&&
   visible(event.path)&&['create','modify','delete'].includes(event.kind))
   .map(event=>({label:event.path!,description:`#${event.sequence} · ${event.kind}`,event}));
  const selected=await vscode.window.showQuickPick(choices,{title:'Analyze historical change impact',placeHolder:'Choose a recent recorded TypeScript, JavaScript or Python change'});
  if(selected&&current())await showHistoricalChangeImpact(history,sessionId,selected.event.sequence-1,selected.event.sequence,selected.event.path!);
 }catch(error){if(current())void vscode.window.showWarningMessage(`Could not select a historical change. ${String(error)}`);}
}
async function showSemanticSymbolHistory():Promise<void>{
 await sessionReady;const history=store,sessionId=viewedSessionId;
 if(!history||!sessionId){void vscode.window.showInformationMessage('Select a recorded history session first.');return;}
 const roots=vscode.workspace.workspaceFolders??[];
 if(roots.length!==1||roots[0]?.uri.scheme!=='file'){void vscode.window.showInformationMessage('Semantic history requires one local workspace root.');return;}
 const policy=historicalAccessPolicy(),visible=createHistoricalPathVisibility(policy.patterns,[]);
 const current=()=>store===history&&viewedSessionId===sessionId&&historicalAccessMatches(policy)&&
  !shuttingDown&&!deactivated&&!workspaceTransitioning;
 try{
  const events=await history.eventPage(sessionId,Number.MAX_SAFE_INTEGER,1000);
  if(!current())return;
  const latest=Math.min(5000,events.at(-1)?.sequence??0);
  if(latest<3){void vscode.window.showInformationMessage('At least two recorded endpoints are required.');return;}
  const paths=[...new Set(events.flatMap(event=>[event.path,event.oldPath]).filter((name):name is string=>
   !!name&&/\.(?:ts|tsx)$/i.test(name)&&visible(name)))];
  const points:{sequence:number;target:string}[]=[];
  while(points.length<6){
   const previous=points.at(-1),minimum=previous?previous.sequence+1:2;
   if(minimum>latest)break;
   const input=await vscode.window.showInputBox({title:`Semantic history · endpoint ${points.length+1}`,
    prompt:`Enter a recorded sequence from ${minimum} to ${latest}.`,value:String(previous?latest:Math.max(2,latest-1)),
    validateInput:value=>/^\d+$/.test(value)&&Number(value)>=minimum&&Number(value)<=latest?undefined:'Enter a sequence in the supported range.'});
   if(input===undefined||!current())return;
   const picked=await pickCurrentHistoryItems([...paths.map(name=>({label:name,name})),{label:'Enter a path…',name:''}],
    {title:`Declaration file at sequence ${input}`,placeHolder:'Choose the observed TypeScript file, including its path after a move'},current);
   if(!picked?.length||!current())return;
   let target=picked[0]!.name;
   if(!target){
    const typed=await vscode.window.showInputBox({title:'Historical declaration path',value:previous?.target,
     prompt:'Enter the workspace-relative TypeScript path at this endpoint.',validateInput:value=>{
      try{assertSafeRestorePath(value);return /\.(?:ts|tsx)$/i.test(value)&&visible(value)?undefined:'Enter a visible TypeScript path.';}catch{return 'Enter a safe workspace-relative path.';}
     }});
    if(typed===undefined||!current())return;target=typed;
   }
   points.push({sequence:Number(input),target});
   if(points.length>=2){
    if(points.length===6||points.at(-1)!.sequence>=latest)break;
    const next=await pickCurrentHistoryItems([{label:'Analyze selected endpoints',next:false},{label:'Add another endpoint',next:true}],
     {title:`${points.length} endpoints selected`,placeHolder:'Continue or compare the selected states'},current);
    if(!next?.length||!current())return;if(!next[0]!.next)break;
   }
  }
  if(points.length<2||!current())return;
  const result=await vscode.window.withProgress({location:vscode.ProgressLocation.Window,title:'Tracing recorded semantic symbol history',cancellable:true},
   async(_progress,token)=>analyzeHistoricalSemanticLineages(history,sessionId,points,policy.patterns,()=>token.isCancellationRequested||!current(),roots.length===1));
  if(!current())return;
  if(!result.lineages.length){void vscode.window.showInformationMessage(`No supported semantic continuity found. Analysis is ${result.status}.`);return;}
  const lineage=await pickCurrentHistoryItems(result.lineages.map(item=>({
   label:`${item.versions[0]!.name} · ${item.kind}`,
   description:item.versions.map(v=>`#${v.sequence} ${v.name}`).join(' → '),
   detail:item.versions[0]!.path+' · '+item.witnesses.length+' resolved import witness(es) · '+result.status+' · '+item.basis.join(', '),item})),
   {title:'Semantic symbol continuity',placeHolder:'Continuity evidence can be incomplete and does not prove runtime identity',matchOnDescription:true},current);
  if(!lineage?.length||!current())return;
  const selectedLineage=lineage[0]!.item;
  const destination=await pickCurrentHistoryItems([
   {label:'Open declaration',witness:undefined as number|undefined},
   ...selectedLineage.witnesses.map((w,index)=>({label:`Import ${w.localNames[0]} · line ${w.lines[0]}`,description:w.consumerPaths.join(' → '),detail:w.consumerBasis.join(' · '),witness:index}))
  ],{title:'Inspect semantic evidence',placeHolder:'Choose the declaration or a resolved import witness'},current);
  if(!destination?.length||!current())return;
  const witnessIndex=destination[0]!.witness;
  const versions=selectedLineage.versions.map((v,index)=>witnessIndex===undefined?{
   sequence:v.sequence,path:v.path,line:v.line,column:v.column,name:v.name
  }:{sequence:v.sequence,path:selectedLineage.witnesses[witnessIndex]!.consumerPaths[index]!,
   line:selectedLineage.witnesses[witnessIndex]!.lines[index]!,column:1,name:selectedLineage.witnesses[witnessIndex]!.localNames[index]!});
  const version=await pickCurrentHistoryItems(versions.map(v=>({label:`#${v.sequence} · ${v.name}`,description:v.path,version:v})),
   {title:'Open recorded evidence',placeHolder:'Choose an endpoint to inspect'},current);
  if(!version?.length||!current())return;
  const v=version[0]!.version;if(!visible(v.path))return;
  const uri=vscode.Uri.from({scheme:'parallax-history',path:`/${v.sequence}/${path.posix.basename(v.path)}`,
   query:JSON.stringify({sessionId,sequence:v.sequence,path:v.path})});
  const document=await vscode.workspace.openTextDocument(uri);if(!current())return;
  const editor=await vscode.window.showTextDocument(document,{preview:true}),position=new vscode.Position(v.line-1,v.column-1);
  editor.selection=new vscode.Selection(position,position);editor.revealRange(new vscode.Range(position,position),vscode.TextEditorRevealType.InCenter);
 }catch(error){if(current())void vscode.window.showWarningMessage(`Semantic symbol history unavailable. ${String(error)}`);}
}
async function showStructuralSymbolHistory():Promise<void>{
 await sessionReady;const history=store,sessionId=viewedSessionId;
 if(!history||!sessionId){void vscode.window.showInformationMessage('Select a recorded history session first.');return;}
 const policy=historicalAccessPolicy(),visible=createHistoricalPathVisibility(policy.patterns,policy.rootPrefixes);
 const current=()=>store===history&&viewedSessionId===sessionId&&historicalAccessMatches(policy)&&!shuttingDown&&!deactivated&&!workspaceTransitioning;
 try{
  const page=await history.eventPage(sessionId,Number.MAX_SAFE_INTEGER,1000);
  if(!current())return;
  const paths=[...new Set(page.flatMap(event=>[event.path,event.oldPath]).filter((name):name is string=>
   !!name&&visible(name)))];
  const choices:{label:string;name?:string;enterPath?:boolean}[]=paths.map(name=>({label:name,name}));
  choices.push({label:'Enter a recorded path for text search…',enterPath:true});
  const selected=await vscode.window.showQuickPick(choices,{title:'Choose a historical source file'});
  if(!selected||!current())return;
  if(selected.enterPath){
   const name=await vscode.window.showInputBox({title:'Recorded path for text search',prompt:'Enter the exact workspace-relative history path.',validateInput:value=>{
    try{assertSafeRestorePath(value);return visible(value)?undefined:'This path is excluded or unavailable';}catch{return'Enter a safe workspace-relative path';}
   }});
   if(name&&current())await searchHistoricalContentCommand({sessionId,path:name});return;
  }
  if(!selected.name)return;
  if(!/\.(ts|tsx|js|jsx|py)$/i.test(selected.name)){
   await searchHistoricalContentCommand({sessionId,path:selected.name});return;
  }
  const selectedPath=selected.name;
  const result=await vscode.window.withProgress({location:vscode.ProgressLocation.Window,title:'Comparing structural symbol history',cancellable:true},
   async(_progress,token)=>compareHistoricalSymbols(history,sessionId,selectedPath,{excludePatterns:policy.patterns,
    multiRootPrefixes:policy.rootPrefixes,includeStructure:true,isCancelled:()=>token.isCancellationRequested||!current()}));
  if(!current())return;
  if(!result.changes.length){
   const action=await vscode.window.showInformationMessage(`No supported declaration changes found. Coverage is ${result.coverage}.`,'Search file text');
   if(action&&current())await searchHistoricalContentCommand({sessionId,path:selectedPath});return;
  }
  const picked=await vscode.window.showQuickPick(result.changes.map(change=>({
   label:`${change.change} · ${change.name} · ${change.kind}`,
   description:`${change.container.length?change.container.join('.')+'.':''}#${change.sequence}`,
   detail:`${change.after?.path??change.before?.path??selectedPath} · ${change.changeDetail?.replace(/-/g,' ')??'syntactic declaration evidence'}`,change,
  })),{title:'Structural symbol changes',placeHolder:`${result.coverage} coverage · ${result.versionsScanned} versions · ${result.limits.join(', ')}`,
   matchOnDescription:true,matchOnDetail:true});
  if(!picked||!current())return;
  const evidence=picked.change.after??picked.change.before;
  if(!evidence||!visible(evidence.path))return;
  const uri=vscode.Uri.from({scheme:'parallax-history',path:`/${evidence.sequence}/${path.posix.basename(evidence.path)}`,
   query:JSON.stringify({sessionId,sequence:evidence.sequence,path:evidence.path})});
  const document=await vscode.workspace.openTextDocument(uri);if(!current())return;
  const editor=await vscode.window.showTextDocument(document,{preview:true}),position=new vscode.Position(evidence.line-1,evidence.column-1);
  editor.selection=new vscode.Selection(position,position);editor.revealRange(new vscode.Range(position,position),vscode.TextEditorRevealType.InCenter);
 }catch(error){if(current())void vscode.window.showWarningMessage(`Structural symbol history unavailable. ${String(error)}`);}
}
function pickCurrentHistoryItems<T extends vscode.QuickPickItem>(items:readonly T[],
 options:{title:string;placeHolder:string;canPickMany?:boolean;matchOnDescription?:boolean},current:()=>boolean):Promise<readonly T[]|undefined>{
 if(!current())return Promise.resolve(undefined);
 return new Promise(resolve=>{
  const picker=vscode.window.createQuickPick<T>();
  picker.title=options.title;picker.placeholder=options.placeHolder;picker.canSelectMany=!!options.canPickMany;picker.matchOnDescription=!!options.matchOnDescription;picker.items=items;
  let done=false;
  const finish=(value?:readonly T[])=>{
   if(done)return;done=true;clearInterval(timer);config.dispose();picker.dispose();resolve(value);
  };
  const timer=setInterval(()=>{if(!current())finish();},250);
  const config=vscode.workspace.onDidChangeConfiguration(()=>{if(!current())finish();});
  picker.onDidHide(()=>finish());
  picker.onDidAccept(()=>{
   if(!current()){finish();return;}
   const selected=[...(options.canPickMany?picker.selectedItems:picker.activeItems.slice(0,1))];
   if(selected.length)finish(selected);
  });
  picker.show();
 });
}
async function showDeclarationMoveCandidates():Promise<void>{
 await sessionReady;const history=store,sessionId=viewedSessionId;
 if(!history||!sessionId){void vscode.window.showInformationMessage('Select a recorded history session first.');return;}
 const policy=historicalAccessPolicy(),visible=createHistoricalPathVisibility(policy.patterns,policy.rootPrefixes);
 const current=()=>store===history&&viewedSessionId===sessionId&&historicalAccessMatches(policy)&&!shuttingDown&&!deactivated;
 try{
  const page=await history.eventPage(sessionId,Number.MAX_SAFE_INTEGER,1000);
  if(!current())return;
  if(!page.length){void vscode.window.showInformationMessage('This session has no recorded events.');return;}
  if(page.some(event=>!Number.isSafeInteger(event.sequence)||event.sequence<1)){
   void vscode.window.showInformationMessage('This legacy session cannot be compared because it contains unnumbered events.');return;
  }
  const fromSequence=Math.min(...page.map(event=>event.sequence)),throughSequence=Math.max(...page.map(event=>event.sequence));
  const paths=[...new Set(page.flatMap(event=>[event.path,event.oldPath]).filter((name):name is string=>
   !!name&&/\.(ts|tsx|js|jsx)$/i.test(name)&&visible(name)))].sort();
  if(paths.length<2){void vscode.window.showInformationMessage('At least two visible TypeScript or JavaScript file paths are needed.');return;}
  const selected=await pickCurrentHistoryItems(paths.map(name=>({label:name,name})),{
   title:'Compare declaration moves',canPickMany:true,
   placeHolder:`Choose 2–${CROSS_FILE_MAX_PATHS} files · session events #${fromSequence}–#${throughSequence}`
  },current);
  if(!selected||!current())return;
  if(selected.length<2||selected.length>CROSS_FILE_MAX_PATHS){
   void vscode.window.showInformationMessage(`Choose between 2 and ${CROSS_FILE_MAX_PATHS} files.`);return;
  }
  const result=await vscode.window.withProgress({location:vscode.ProgressLocation.Window,title:'Comparing recorded declaration moves',cancellable:true},
   async(_progress,token)=>findCrossFileDeclarationCandidates(history,sessionId,selected.map(item=>item.name),{
    fromSequence,throughSequence,excludePatterns:policy.patterns,multiRootPrefixes:policy.rootPrefixes,
    isCancelled:()=>token.isCancellationRequested||!current()
   }));
  if(!current())return;
  if(!result.candidates.length){void vscode.window.showInformationMessage(`No matching declaration moves found. Coverage is ${result.coverage}.`);return;}
  const picks=await pickCurrentHistoryItems(result.candidates.map(candidate=>({
   label:`${candidate.relationship} · ${candidate.removed[0]?.name??'declaration'}`,
   description:candidate.status,detail:`${candidate.removed.length} removal(s), ${candidate.added.length} addition(s) · syntax evidence only`,candidate
  })),{title:'Declaration move candidates',placeHolder:`${result.coverage} coverage · ${result.limits.join(', ')||'selected files and event range'}`},current);
  const picked=picks?.[0];if(!picked||!current())return;
  const evidencePicks=await pickCurrentHistoryItems([
   ...picked.candidate.removed.map(item=>({item,action:'Removed'})),
   ...picked.candidate.added.map(item=>({item,action:'Added'}))
  ].filter(({item})=>visible(item.path)).map(({item,action})=>({
   label:`${action} · ${item.name}`,description:`${item.path}:${item.line} · #${item.sequence}`,
   detail:`SHA-256 ${item.contentHash.slice(0,12)} · ${item.parserVersion}`,item
  })),{title:'Open recorded declaration evidence',placeHolder:'Choose a historical source version'},current);
  const evidence=evidencePicks?.[0];if(!evidence||!current()||!visible(evidence.item.path))return;
  if(evidence.item.sequence>5000){void vscode.window.showInformationMessage('This source is beyond the current 5,000-event navigation limit.');return;}
  const item=evidence.item;
  const uri=vscode.Uri.from({scheme:'parallax-history',path:`/${item.sequence}/${path.posix.basename(item.path)}`,
   query:JSON.stringify({sessionId,sequence:item.sequence,path:item.path})});
  const document=await vscode.workspace.openTextDocument(uri);if(!current())return;
  const editor=await vscode.window.showTextDocument(document,{preview:true}),position=new vscode.Position(item.line-1,item.column-1);
  editor.selection=new vscode.Selection(position,position);editor.revealRange(new vscode.Range(position,position),vscode.TextEditorRevealType.InCenter);
 }catch(error){
  if(!(error instanceof TemporalSymbolSearchCancelledError)&&current())void vscode.window.showWarningMessage(`Declaration move comparison unavailable. ${String(error)}`);
 }
}
async function showDevelopmentSummary(context:vscode.ExtensionContext):Promise<void>{
 const history=store,sessionId=viewedSessionId;
 if(!history||!sessionId){void vscode.window.showInformationMessage('Select a recorded history session first.');return;}
 const policy=historicalAccessPolicy(),visible=createHistoricalPathVisibility(policy.patterns,policy.rootPrefixes);
 const current=()=>store===history&&viewedSessionId===sessionId&&historicalAccessMatches(policy)&&!shuttingDown&&!deactivated;
 try{
  const verification=new VerificationStore(path.join(context.globalStorageUri.fsPath,history.workspaceId,'verification'),history.workspaceId);
  const summary=await vscode.window.withProgress({location:vscode.ProgressLocation.Window,title:'Summarizing development session',cancellable:true},
   async(_progress,token)=>summarizeDevelopmentSession(history,verification,sessionId,()=>token.isCancellationRequested||!current(),visible));
  if(!current())return;
  const c=summary.eventCounts;
  const document=await vscode.workspace.openTextDocument({language:'markdown',content:[
   '# Development session summary','',`Session ${sessionId}`,
   summary.incomplete?'Coverage is incomplete. Counts reflect available visible records.':'Counts reflect available recorded observations.',
   '', '## File activity',`- Created · ${c.created}`,`- Modified · ${c.modified}`,`- Saved · ${c.saved}`,
   `- Deleted · ${c.deleted}`,`- Renamed · ${c.renamed}`,`- Checkpoints · ${c.checkpoints}`,
   '', '## Checkpoints',...summary.checkpoints.map(item=>`- #${item.sequence} · ${item.name.replace(/[\r\n]/g,' ')}`),
   '', '## Verification observations',...summary.verifications.map(item=>`- ${item.profileId} · ${item.status} · ${item.runId}`),
   '', 'Counts describe recorded events. They do not measure individual productivity or time spent working.',
  ].join('\n')});
  if(current())await vscode.window.showTextDocument(document,{preview:true});
 }catch(error){if(current())void vscode.window.showWarningMessage(`Session summary unavailable. ${String(error)}`);}
}
interface ReviewedWorkspacePlan {
 history:HistoryStore;activeSession:Session;journal:RestoreJournalStore;rootPath:string;folderUri:string;
 policy:ReturnType<typeof historicalAccessPolicy>;current:()=>boolean;plan:WorkspaceSelectivePlan;
 verifySource?:()=>Promise<void>;
}
/** Apply a reviewed plan through the same durable journal used by regression recovery. */
async function applyReviewedWorkspacePlan(input:ReviewedWorkspacePlan,token:vscode.CancellationToken):Promise<RecoveryVerificationReference[]>{
 const {history,activeSession,journal,rootPath,folderUri,policy,current,plan}=input;
 const ready=plan.files.filter(file=>file.status==='ready');
 return schedule(async()=>{
  const recovery:RecoveryVerificationReference[]=[];
  const cancelled=()=>token.isCancellationRequested||!current();
  if(cancelled())throw new Error('Recovery cancelled');
  await input.verifySource?.();
  await createPolicyCheckpoint('before-recovery',history,activeSession.id);
  const transactionId=randomUUID(),entries: {folderUri:string;path:string;temporaryPath:string;beforeHash:string|null;targetHash:string|null}[]=[];
  for(const file of ready){
   if(cancelled()||!isHistoricalPathVisible(file.path,policy.patterns,policy.rootPrefixes))throw new Error('Recovery context changed');
   const latest=await readWorkspaceSelectiveCurrent(rootPath,file.path);
   if(latest!==file.before)throw new Error(`Recovery conflict at ${file.path}; refresh the preview`);
   assertRestoreContentsPassSecretDetection(latest,file.after);
   const beforeHash=latest===undefined?null:await history.storeContent(latest),targetHash=file.after===undefined?null:await history.storeContent(file.after);
   if(beforeHash!==null){if(cancelled())throw new Error('Recovery cancelled');await record({kind:'save',path:file.path,contentHash:beforeHash},true);}
   entries.push({folderUri,path:file.path,temporaryPath:restoreTemporaryPath(file.path,transactionId),beforeHash,targetHash});
  }
  await input.verifySource?.();
  if(cancelled())throw new Error('Recovery cancelled');
  await journal.write({transactionId,workspaceId:history.workspaceId,sessionId:activeSession.id,createdAt:Date.now(),entries});
  await applyWorkspaceSelectiveRecovery(rootPath,plan,plan.fingerprint,{transactionId,isCancelled:cancelled,canRollback:current});
  for(const file of ready){
   if(!current())throw new Error('Workspace changed. The recovery journal was retained.');
   const old=file.before===undefined?undefined:hashContent(file.before);
   if(file.after===undefined){lastHash.delete(file.path);await record({kind:'delete',path:file.path,metadata:{operation:'parallax-recovery'}});}
   else{const hash=hashContent(file.after);lastHash.set(file.path,hash);await record({kind:old===undefined?'create':'modify',path:file.path,contentHash:hash,previousHash:old,metadata:{operation:'parallax-recovery'}});}
   recovery.push({sessionId:activeSession.id,sequence:seq,targetHash:file.after===undefined?null:hashContent(file.after)});
  }
  await journal.clear(transactionId);
  try{await createPolicyCheckpoint('after-recovery',history,activeSession.id);}
  catch(error){void vscode.window.showWarningMessage(`Recovery completed, but the automatic checkpoint failed: ${String(error)}`);}
  return recovery;
 });
}
async function compareHistoricalSessions():Promise<void>{
 const history=store;if(!history){void vscode.window.showInformationMessage('Open a Parallax workspace first.');return;}
 const policy=historicalAccessPolicy(),current=()=>store===history&&historicalAccessMatches(policy)&&!shuttingDown&&!deactivated;
 try{
  const catalog=await history.sessionsPage(100);
  if(!current())return;
  if(!catalog.items.length){void vscode.window.showInformationMessage('No recorded sessions are available.');return;}
  const pick=async(label:string):Promise<HistoricalPoint|undefined>=>{
   const selected=await vscode.window.showQuickPick(catalog.items.map(item=>({label:item.id.slice(0,8),
    description:new Date(item.startedAt).toLocaleString(),session:item})),{title:label,
     placeHolder:catalog.hasMore?'Showing the newest 100 sessions':'Select a recorded session'});
   if(!selected||!current())return;
   const latest=(await history.eventPage(selected.session.id,Number.MAX_SAFE_INTEGER,1))[0]?.sequence;
   if(!latest||latest<2||!current())return;
   const input=await vscode.window.showInputBox({title:label+' · history sequence',value:String(Math.min(latest,5000)),
    prompt:'Enter a recorded sequence from 2 to 5,000',validateInput:value=>{
     const n=Number(value);return /^\d+$/.test(value)&&Number.isSafeInteger(n)&&n>=2&&n<=Math.min(latest,5000)?undefined:'Enter an available sequence within the limit';
    }});
   return input&&current()?{sessionId:selected.session.id,sequence:Number(input)}:undefined;
  };
  const a=await pick('Compare from');if(!a)return;
  const b=await pick('Compare to');if(!b)return;
  const comparison=await vscode.window.withProgress({location:vscode.ProgressLocation.Window,title:'Comparing historical sessions',cancellable:true},
   async(_progress,token)=>compareHistoricalStates(history,a,b,policy,()=>token.isCancellationRequested||!current()));
  if(!current())return;
  const c=comparison.counts;
  if(!comparison.changes.length){void vscode.window.showInformationMessage(`No comparable file differences. ${comparison.omitted} path(s) omitted for unavailable provenance.`);return;}
  const selected=await vscode.window.showQuickPick(comparison.changes.map(change=>({label:change.path,description:change.kind,change})),{
   title:`${c.added} added · ${c.modified} modified · ${c.removed} removed`,
   placeHolder:`${comparison.truncated?'First 200 changes · ':''}${comparison.omitted} paths omitted`});
  if(!selected||!current())return;
  const uri=(point:HistoricalPoint)=>vscode.Uri.from({scheme:'parallax-history',
   path:`/${point.sequence}/${path.posix.basename(selected.change.path)}`,
   query:JSON.stringify({...point,path:selected.change.path})});
  if(selected.change.kind==='modified')await vscode.commands.executeCommand('vscode.diff',uri(a),uri(b),`Historical comparison · ${selected.change.path}`);
  else await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri(selected.change.kind==='added'?b:a)),{preview:true});
 }catch(error){if(current())void vscode.window.showWarningMessage(`Historical comparison unavailable. ${String(error)}`);}
}
async function showDevelopmentDay(context:vscode.ExtensionContext):Promise<void>{
 const history=store;if(!history){void vscode.window.showInformationMessage('Open a Parallax workspace first.');return;}
 const now=new Date(),today=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
 const date=await vscode.window.showInputBox({title:'Summarize Development Day',prompt:'Local calendar date',value:today,
  validateInput:value=>{try{localDayBounds(value);return undefined;}catch(error){return String(error);}}});
 if(!date)return;
 const policy=historicalAccessPolicy(),visible=createHistoricalPathVisibility(policy.patterns,policy.rootPrefixes);
 const current=()=>store===history&&historicalAccessMatches(policy)&&!shuttingDown&&!deactivated;
 try{
  const verification=new VerificationStore(path.join(context.globalStorageUri.fsPath,history.workspaceId,'verification'),history.workspaceId);
  const summary=await vscode.window.withProgress({location:vscode.ProgressLocation.Window,title:'Summarizing development day',cancellable:true},
   async(_progress,token)=>summarizeDevelopmentDay(history,verification,date,()=>token.isCancellationRequested||!current(),visible));
  if(!current())return;
  const document=await vscode.workspace.openTextDocument({language:'plaintext',content:[
   `Development day · ${date} (local time)`,
   summary.incomplete?'Coverage is incomplete.':'Counts reflect available recorded observations.',
   '',...Object.entries(summary.counts).map(([kind,count])=>`${kind} · ${count}`),
   '', 'Verification runs by start date',...Object.entries(summary.verificationCounts).map(([status,count])=>`${status} · ${count}`),
   '', 'Counts describe recorded activity and do not measure productivity.',
  ].join('\n')});
  if(!current())return;await vscode.window.showTextDocument(document,{preview:true});
  if(!summary.recent.length||!current())return;
  const selected=await vscode.window.showQuickPick(summary.recent.map(item=>({
   label:`#${item.sequence} · ${item.kind}`,description:item.path??item.sessionId,item,
  })),{title:'Open a recorded observation',placeHolder:'Select an observation or dismiss'});
  if(selected&&current())await provider?.focusSearchResult(selected.item.sessionId,selected.item.sequence,false);
 }catch(error){if(current())void vscode.window.showWarningMessage(`Daily summary unavailable. ${String(error)}`);}
}
async function searchHistoryWithLocalAi():Promise<void>{
 const history=store,config=vscode.workspace.getConfiguration('parallax');
 try{assertLocalAiHost(vscode.env.remoteName);}catch{void vscode.window.showInformationMessage('Local AI search requires a local extension host.');return;}
 const model=config.get<string>('localAiModel',''),port=config.get<number>('localAiPort',11434);
 if(!history||!vscode.workspace.isTrusted){void vscode.window.showInformationMessage('Open a trusted workspace with recorded history first.');return;}
 try{validateLocalAiConfiguration({model,port});}catch{void vscode.window.showInformationMessage('Configure parallax.localAiModel in User settings first.');return;}
 const policy=historicalAccessPolicy();
 const current=()=>store===history&&historicalAccessMatches(policy)&&vscode.workspace.isTrusted&&!shuttingDown&&!deactivated&&
  vscode.workspace.getConfiguration('parallax').get<string>('localAiModel','')===model&&
  vscode.workspace.getConfiguration('parallax').get<number>('localAiPort',11434)===port;
 const question=await vscode.window.showInputBox({title:'Search history with local AI',prompt:'Enter a question to convert into literal historical search terms.',
  validateInput:value=>{try{validateLocalSearchQuestion(value);return undefined;}catch(error){return String(error);}}});
 if(question===undefined||!current())return;
 const accepted=await vscode.window.showWarningMessage('Send this question to '+model+' at 127.0.0.1:'+port+'?\n'+question,
  {modal:true},'Generate search terms');
 if(accepted!=='Generate search terms'||!current())return;
 try{
  const terms=await vscode.window.withProgress({location:vscode.ProgressLocation.Notification,title:'Planning local history search',cancellable:true},
   async(_progress,token)=>new OllamaEvidenceProvider({model,port}).searchTerms(question,()=>token.isCancellationRequested||!current()));
  if(!current())return;
  const edited=await vscode.window.showInputBox({title:'Review literal search terms',value:terms.join(' '),
   prompt:'All terms must appear in the same recorded file version. Edit the terms before searching.',
   validateInput:value=>{try{parseLocalSearchTerms({terms:value.trim().split(/\s+/)});return undefined;}catch(error){return String(error);}}});
  if(edited===undefined||!current())return;
  const selected=parseLocalSearchTerms({terms:edited.trim().split(/\s+/)}),query=selected.map(term=>'"'+term+'"').join(' ');
  const page=await vscode.window.withProgress({location:vscode.ProgressLocation.Window,title:'Searching recorded content',cancellable:true},
   async(_progress,token)=>searchHistoricalContent(history,query,{excludePatterns:policy.patterns,multiRootPrefixes:policy.rootPrefixes,singleRoot:policy.singleRoot,
    isCancelled:()=>token.isCancellationRequested||!current()}));
  if(!current())return;
  if(!page.results.length){void vscode.window.showInformationMessage(page.truncated?'No matches in the bounded search. Coverage was incomplete.':'No recorded content matched the reviewed terms.');return;}
  const picked=await vscode.window.showQuickPick(page.results.map(result=>({label:result.path,
   description:new Date(result.timestamp).toLocaleString()+' · #'+result.sequence,detail:result.snippet,result})),
   {title:'Historical content matches',placeHolder:page.truncated?'Coverage incomplete':'Select a recorded version',matchOnDescription:true,matchOnDetail:true});
  if(!picked||!current())return;
  const result=picked.result;assertHistoricalFileAccess(result.path,policy);
  const uri=vscode.Uri.from({scheme:'parallax-history',path:'/'+result.sequence+'/'+path.posix.basename(result.path),
   query:JSON.stringify({sessionId:result.sessionId,sequence:result.sequence,path:result.path})});
  const document=await vscode.workspace.openTextDocument(uri);
  if(current())await vscode.window.showTextDocument(document,{preview:true});
 }catch(error){if(!(error instanceof HistorySearchCancelledError)&&current())void vscode.window.showWarningMessage('Local AI search unavailable. Use Search Historical Content to search directly. '+String(error));}
}

async function explainLocalEvidence(title:string,evidence:AiEvidence[],references:Record<string,string>,contextCurrent:()=>boolean):Promise<void>{
 try{assertLocalAiHost(vscode.env.remoteName);}catch{void vscode.window.showInformationMessage('Local AI requires a local extension host.');return;}
 const config=vscode.workspace.getConfiguration('parallax'),model=config.get<string>('localAiModel',''),port=config.get<number>('localAiPort',11434);
 try{validateLocalAiConfiguration({model,port});}catch{void vscode.window.showInformationMessage('Configure parallax.localAiModel in User settings first.');return;}
 const current=()=>contextCurrent()&&vscode.workspace.isTrusted&&!shuttingDown&&!deactivated&&
  vscode.workspace.getConfiguration('parallax').get<string>('localAiModel','')===model&&
  vscode.workspace.getConfiguration('parallax').get<number>('localAiPort',11434)===port;
 try{
  if(!current())return;
  const preview=await vscode.workspace.openTextDocument({language:'plaintext',content:[
   title+' · local AI request preview','Destination: http://127.0.0.1:'+port+'/api/generate','Model: '+model,
   'Only these aggregate observations are sent. Source, paths, commands and IDs are omitted.',
   'The local service must be trusted. Its network behavior is outside Parallax control.','',JSON.stringify(evidence,null,2),
  ].join('\n')});
  if(!current())return;await vscode.window.showTextDocument(preview,{preview:true});
  const accepted=await vscode.window.showWarningMessage('Send the displayed observations to the configured local model?',{modal:true},'Explain');
  if(accepted!=='Explain'||!current())return;
  const explanations=await vscode.window.withProgress({location:vscode.ProgressLocation.Notification,title:'Explaining evidence locally',cancellable:true},
   async(_progress,token)=>new OllamaEvidenceProvider({model,port}).explain(evidence,()=>token.isCancellationRequested||!current()));
  if(!current())return;
  const document=await vscode.workspace.openTextDocument({language:'plaintext',content:[
   'Model-generated explanation · '+title,'Interpretations may be inaccurate.','',
   ...explanations.map(item=>'Evidence: '+item.evidenceIds.map(id=>id+' ('+references[id]+')').join(', ')+'\nModel text: '+item.text+'\n'),
  ].join('\n')});
  if(current())await vscode.window.showTextDocument(document,{preview:true});
 }catch(error){if(current())void vscode.window.showWarningMessage('Local AI explanation unavailable. '+String(error));}
}
async function explainProjectKnowledge(kind:'memory'|'architecture'):Promise<void>{
 const history=store,sessionId=viewedSessionId,config=vscode.workspace.getConfiguration('parallax');
 try{assertLocalAiHost(vscode.env.remoteName);validateLocalAiConfiguration({model:config.get<string>('localAiModel',''),port:config.get<number>('localAiPort',11434)});}
 catch{void vscode.window.showInformationMessage('Configure a local Ollama model in User settings on a local extension host first.');return;}
 if(!history||!sessionId||!vscode.workspace.isTrusted){void vscode.window.showInformationMessage('Select a recorded session in a trusted workspace first.');return;}
 const access=historicalAccessPolicy(),current=()=>store===history&&viewedSessionId===sessionId&&historicalAccessMatches(access)&&
  vscode.workspace.isTrusted&&!shuttingDown&&!deactivated;
 try{
  let observation:string;
  if(kind==='architecture'){
   if((vscode.workspace.workspaceFolders??[]).length!==1){void vscode.window.showInformationMessage('Architecture summaries currently require one local workspace root.');return;}
   const sequence=(await history.eventPage(sessionId,Number.MAX_SAFE_INTEGER,1))[0]?.sequence;
   if(!sequence||sequence<2||!current())return;
   const graph=await vscode.window.withProgress({location:vscode.ProgressLocation.Window,title:'Reviewing historical architecture',cancellable:true},
    async(_progress,token)=>historicalDependencyGraph(history,sessionId,sequence,access.patterns,()=>token.isCancellationRequested||!current(),true));
   const importers=new Set(graph.edges.map(edge=>edge.importer)),dependencies=new Set(graph.edges.map(edge=>edge.dependency));
   observation=`Historical syntax graph: ${graph.edges.length} resolved import edges, ${importers.size} importing files, ${dependencies.size} dependency files, ${graph.unresolvedImports} unresolved imports. Coverage ${graph.incomplete?'incomplete':'bounded'}.`;
  }else{
   const listed=await new DevelopmentMemoryStore(history.storageDirectory,history.workspaceId).list();
   const permitted=await visibleMemoryEventKeys(history,listed.notes.map(note=>note.evidence),access.patterns,access.rootPrefixes,()=>!current(),access.singleRoot);
   const resolve=memoryEvidenceResolver(history,access,true,permitted),counts:Record<string,number>={};
   for(const note of listed.notes){if(!current())return;if(await resolve(note.evidence)){const category=note.category??'note';counts[category]=(counts[category]??0)+1;}}
   observation='Available evidence-linked memory counts by category: '+(Object.entries(counts).map(([name,count])=>`${name} ${count}`).join(', ')||'none')+'.';
  }
  if(current())await explainLocalEvidence(kind==='memory'?'Development memory':'Historical architecture',
   [{id:'E1',observation}],{E1:kind==='memory'?'Visible memory category counts':'Bounded historical import graph counts'},current);
 }catch{if(current())void vscode.window.showWarningMessage('Local AI evidence is unavailable. Check the selected history and try again.');}
}
async function explainDevelopmentSession(context:vscode.ExtensionContext):Promise<void>{
 const history=store,sessionId=viewedSessionId,config=vscode.workspace.getConfiguration('parallax');
 try{assertLocalAiHost(vscode.env.remoteName);}catch{
  void vscode.window.showInformationMessage('Local AI explanations require a local VS Code extension host.');return;
 }
 const model=config.get<string>('localAiModel',''),port=config.get<number>('localAiPort',11434);
 if(!history||!sessionId||!vscode.workspace.isTrusted){
  void vscode.window.showInformationMessage('Select a recorded session in a trusted workspace first.');return;
 }
 try{validateLocalAiConfiguration({model,port});}catch{
  void vscode.window.showInformationMessage('Configure a local Ollama model in the machine setting parallax.localAiModel first.');return;
 }
 const policy=historicalAccessPolicy(),visible=createHistoricalPathVisibility(policy.patterns,policy.rootPrefixes);
 const current=()=>store===history&&viewedSessionId===sessionId&&historicalAccessMatches(policy)&&
  vscode.workspace.isTrusted&&!shuttingDown&&!deactivated&&
  vscode.workspace.getConfiguration('parallax').get<string>('localAiModel','')===model&&
  vscode.workspace.getConfiguration('parallax').get<number>('localAiPort',11434)===port;
 try{
  const verification=new VerificationStore(path.join(context.globalStorageUri.fsPath,history.workspaceId,'verification'),history.workspaceId);
  const summary=await summarizeDevelopmentSession(history,verification,sessionId,()=>!current(),visible);
  if(!current())return;
  const c=summary.eventCounts;
  const evidence:AiEvidence[]=[{id:'E1',observation:
   `Recorded counts: created ${c.created}, modified ${c.modified}, saved ${c.saved}, deleted ${c.deleted}, renamed ${c.renamed}, checkpoints ${c.checkpoints}. Coverage ${summary.incomplete?'incomplete':'available records'}.`}];
  const references:Record<string,string>={E1:`Session ${sessionId} recorded event counts`};
  for(const run of summary.verifications.slice(0,39)){
   const id=`E${evidence.length+1}`;evidence.push({id,observation:`Recorded verification status: ${run.status}.`});
   references[id]=`Verification run ${run.runId}`;
  }
  const preview=await vscode.workspace.openTextDocument({language:'plaintext',content:[
   'Local AI request preview',`Destination: http://127.0.0.1:${port}/api/generate`,`Model: ${model}`,
   'Only the following observations will be included in the generation prompt. No source, paths, commands, or notes are included.',
   'The local service must be trusted. Its own network behavior is outside Parallax’s control.','',
   JSON.stringify(evidence,null,2),
  ].join('\n')});
  if(!current())return;
  await vscode.window.showTextDocument(preview,{preview:true});
  const accepted=await vscode.window.showWarningMessage('Send the displayed observations to the configured loopback model service?',{modal:true},'Explain');
  if(accepted!=='Explain'||!current())return;
  const provider=new OllamaEvidenceProvider({model,port});
  const explanations=await vscode.window.withProgress({location:vscode.ProgressLocation.Notification,title:'Explaining recorded observations locally',cancellable:true},
   async(_progress,token)=>{
    const result=await provider.explain(evidence,()=>token.isCancellationRequested||!current());
    if(token.isCancellationRequested||!current())throw new Error('AI request cancelled');
    return result;
   });
  if(!current())return;
  const document=await vscode.workspace.openTextDocument({language:'plaintext',content:[
   'Model-generated explanation',`Model: ${model}`,
   'References identify supplied observations. Interpretations may be inaccurate.','',
   ...explanations.map(item=>`Evidence: ${item.evidenceIds.map(id=>`${id} (${references[id]})`).join(', ')}\nModel text: ${item.text}\n`),
  ].join('\n')});
  if(current())await vscode.window.showTextDocument(document,{preview:true});
 }catch(error){if(current())void vscode.window.showWarningMessage(`Local AI explanation unavailable. ${String(error)}`);}
}
async function createExperimentWorkspace(context:vscode.ExtensionContext):Promise<void>{
 const history=store,roots=vscode.workspace.workspaceFolders??[];
 if(!history||roots.length!==1||roots[0]?.uri.scheme!=='file'||!vscode.workspace.isTrusted||isolatedPreviewWorkspace){
  void vscode.window.showInformationMessage('Create an experiment workspace from one trusted local workspace.');return;
 }
 const policy=historicalAccessPolicy(),current=()=>store===history&&historicalAccessMatches(policy)&&
  !shuttingDown&&!deactivated&&!isolatedPreviewWorkspace&&vscode.workspace.isTrusted;
 try{
  const budget=parseExperimentWorkspaceBudget(vscode.workspace.getConfiguration('parallax').get<unknown>('experimentWorkspaceBudget'));
  const verification=new VerificationStore(path.join(context.globalStorageUri.fsPath,history.workspaceId,'verification'),history.workspaceId);
  const runs=(await verification.runs()).filter(run=>run.sessionId&&run.before.complete&&run.after?.complete&&run.stateRelation==='exact');
  if(!current())return;
  if(!runs.length){void vscode.window.showInformationMessage('No complete linked verification runs are available.');return;}
  const selected=await vscode.window.showQuickPick(runs.slice(0,100).map(run=>({label:run.profileId,
   description:`${run.status} · ${new Date(run.startedAt).toLocaleString()}`,run})),{title:'Select a verification endpoint'});
  if(!selected||!current())return;
  const phase=await vscode.window.showQuickPick(['before','after'] as const,{title:'Select the verification endpoint'});
  if(!phase||!current())return;
  const name=await vscode.window.showInputBox({title:'Name experiment',value:'Experiment',
   validateInput:value=>validExperimentName(value)?undefined:'Use 1–64 letters, numbers, spaces, dots, underscores or hyphens'});
  if(!name||!current())return;
  const confirmation=await vscode.window.showWarningMessage('Create an editable local copy of the selected verified state? The copy excludes Git metadata and dependencies outside the recorded history.',{modal:true},'Create copy');
  if(confirmation!=='Create copy'||!current())return;
  const manager=new ExperimentWorkspaceManager(context.globalStorageUri.fsPath);
  const copy=await vscode.window.withProgress({location:vscode.ProgressLocation.Notification,title:'Creating experiment workspace'},
   async()=>manager.create(history,verification,selected.run.runId,phase==='before'?'before':'after',{excludePatterns:policy.patterns,name,budget}));
  const action=await vscode.window.showInformationMessage(`Experiment workspace ${copy.id.slice(0,8)} created.`,'Open copy');
  if(action==='Open copy'&&current())await vscode.commands.executeCommand('vscode.openFolder',vscode.Uri.file(copy.root),true);
 }catch(error){if(current())void vscode.window.showWarningMessage(`Could not create the experiment workspace. ${String(error)}`);}
}
async function manageExperimentWorkspaces(context:vscode.ExtensionContext,preferredId?:string):Promise<void>{
 const manager=new ExperimentWorkspaceManager(context.globalStorageUri.fsPath);
 try{
  const copies=await manager.list();
  if(!copies.length){void vscode.window.showInformationMessage('No managed experiment workspaces are available.');return;}
  const preferred=preferredId?copies.find(copy=>copy.id===preferredId&&copy.workspaceId===store?.workspaceId):undefined;
  if(preferredId&&!preferred)return;
  const selected=preferred?{copy:preferred}:await vscode.window.showQuickPick(copies.map(copy=>({label:`${copy.name??copy.id.slice(0,8)} · ${copy.phase}`,
   description:`${copy.workspaceId.slice(0,10)} · ${copy.status} · ${new Date(copy.createdAt).toLocaleString()}`,copy})),
   {title:'Manage experiment workspaces'});
  if(!selected||shuttingDown||deactivated)return;
  const history=store;
  const actions=selected.copy.status==='ready'?['Open copy',...(history?.workspaceId===selected.copy.workspaceId?['Compare and review merge','Compare with another experiment','Launch Codex in copy','Launch Claude Code in copy']:[]),'Archive experiment','Review deletion']:
   selected.copy.status==='archived'?['Restore archive','Review deletion']:['Review deletion'];
  const action=await vscode.window.showQuickPick(actions,{title:'Choose workspace action'});
  if(!action||shuttingDown||deactivated)return;
  if(action==='Open copy'){
   const copy=await manager.open(selected.copy.id);
   await vscode.commands.executeCommand('vscode.openFolder',vscode.Uri.file(copy.root),true);return;
  }
  if(action==='Launch Codex in copy'||action==='Launch Claude Code in copy'){
   const provider=action==='Launch Codex in copy'?'Codex':'Claude Code';
   const prepare=provider==='Codex'?prepareCodexExperimentLaunch:prepareClaudeExperimentLaunch;
   const current=()=>!shuttingDown&&!deactivated&&!workspaceTransitioning&&!isolatedPreviewWorkspace&&vscode.workspace.isTrusted&&!vscode.env.remoteName&&
    !!history&&store===history&&history.workspaceId===selected.copy.workspaceId;
   if(!current()){void vscode.window.showWarningMessage('Open the trusted local source workspace to launch '+provider+'.');return;}
   const executable=await vscode.window.showOpenDialog({title:'Select the native '+provider+' executable you trust',
    canSelectFiles:true,canSelectFolders:false,canSelectMany:false});
   if(!executable?.[0]||executable[0].scheme!=='file'||!current())return;
   const prompt=await vscode.window.showInputBox({title:provider+' task for this experiment',
    prompt:'This prompt and relevant copy content may be sent to the '+provider+' model provider.',
    validateInput:value=>!value.trim()?'Enter a task':value.length>2000||/[\0\r\n]/.test(value)?'Use one line of at most 2,000 characters':undefined});
   if(prompt===undefined||!current())return;
   const copy=await manager.open(selected.copy.id);
   const launch=await prepare(executable[0].fsPath,copy.root,prompt);
   if(!current())return;
   const behavior=provider==='Codex'?'Workspace-write is requested; enforcement depends on the installed Codex sandbox.':'Interactive default permission mode is requested. Claude Code may save its own session history.';
   const confirmed=await vscode.window.showWarningMessage('Launch '+provider+' in this experiment copy?',{modal:true,
    detail:'Executable: '+launch.executable+'\nCopy: '+copy.root+'\nTask: '+prompt+
     '\nThe agent may send source and the task to its model provider. Configured hooks and tools may run, and your provider policies may apply. '+behavior+' The copy is not an isolation boundary. Terminal output is visible and the task may appear in process arguments.'},'Launch '+provider);
   if(confirmed!=='Launch '+provider||!current())return;
   const latest=await manager.open(copy.id);
   if(latest.root!==copy.root||latest.fingerprint!==copy.fingerprint||!current())return;
   const verified=await prepare(executable[0].fsPath,latest.root,prompt);
   if(verified.executable!==launch.executable||verified.identity!==launch.identity||!current()){
    void vscode.window.showWarningMessage('The executable or experiment changed. Review the launch again.');return;
   }
   const terminal=vscode.window.createTerminal({name:'Parallax '+provider+' experiment',cwd:latest.root,
    shellPath:verified.executable,shellArgs:verified.args});
   terminal.show();return;
  }
  if(action==='Compare and review merge'){await reviewExperimentWorkspace(context,selected.copy);return;}
  if(action==='Compare with another experiment'){
   const peers=copies.filter(copy=>copy.id!==selected.copy.id&&copy.status==='ready'&&copy.workspaceId===selected.copy.workspaceId&&copy.fingerprint===selected.copy.fingerprint);
   if(!peers.length){void vscode.window.showInformationMessage('No other active experiment shares this creation endpoint.');return;}
   const peer=await vscode.window.showQuickPick(peers.map(copy=>({label:copy.name??copy.id.slice(0,8),copy})),{title:'Compare experiments'});
   if(peer&&!shuttingDown&&!deactivated)await showExperimentPairReport(context,selected.copy,peer.copy);
   return;
  }
  if(action==='Archive experiment'||action==='Restore archive'){
   const archived=action==='Archive experiment';
   const confirmed=await vscode.window.showWarningMessage(archived?'Archive this experiment? Its files will remain on disk.':'Restore this experiment to the active list?',{modal:true},archived?'Archive':'Restore');
   if(confirmed===(archived?'Archive':'Restore')&&!shuttingDown&&!deactivated){
    await manager.setArchived(selected.copy.id,archived);
    void vscode.window.showInformationMessage(archived?'Experiment archived.':'Experiment restored.');
   }
   return;
  }
  const roots=vscode.workspace.workspaceFolders??[];
  if(roots.some(root=>root.uri.scheme==='file'&&isManagedExperimentWorkspaceRoot(path.resolve(root.uri.fsPath),path.resolve(context.globalStorageUri.fsPath)))){
   void vscode.window.showWarningMessage('Close the experiment workspace window before deleting a managed copy.');return;
  }
  const preview=await manager.previewCleanup(selected.copy.id);
  const accepted=await vscode.window.showWarningMessage(`Delete this entire experiment copy? It contains ${preview.files} files, including ${preview.added} added, ${preview.modified} modified and ${preview.removed} removed since creation. Any local Git data in the copy will also be deleted. Close its VS Code window first.`,{modal:true},'Delete copy');
  if(accepted!=='Delete copy'||shuttingDown||deactivated)return;
  await manager.cleanup(selected.copy.id,preview.confirmation);
  void vscode.window.showInformationMessage('Experiment workspace deleted.');
 }catch(error){if(!shuttingDown&&!deactivated)void vscode.window.showWarningMessage(`Experiment workspace action stopped. ${String(error)}`);}
}
async function showExperimentPairReport(context:vscode.ExtensionContext,first:ManagedExperimentWorkspace,second:ManagedExperimentWorkspace):Promise<void>{
 const policy=historicalAccessPolicy(),visible=createHistoricalPathVisibility(policy.patterns,policy.rootPrefixes);
 const current=()=>historicalAccessMatches(policy)&&store?.workspaceId===first.workspaceId&&vscode.workspace.isTrusted&&!shuttingDown&&!deactivated;
 const manager=new ExperimentWorkspaceManager(context.globalStorageUri.fsPath);
 try{
  const performanceProfiles=parseExperimentPerformanceProfiles(vscode.workspace.getConfiguration('parallax').get<unknown>('experimentPerformanceProfiles'));
  await vscode.window.withProgress({location:vscode.ProgressLocation.Notification,title:'Comparing experiment workspaces',cancellable:true},async(_progress,token)=>{
   const check=()=>{if(!current()||token.isCancellationRequested)throw new Error('Comparison cancelled or workspace context changed');};
   check();
   const comparison=await manager.compareBetween(first.id,second.id,visible,()=>!current()||token.isCancellationRequested);
   const hashes=new Map(comparison.changes.map(change=>[change.path,change]));
   const metrics=await measureExperimentTextChanges(comparison.changes,async name=>{
    check();const change=hashes.get(name)!;return manager.readComparedFile(first.id,name,change.baseHash);
   },async name=>{
    check();const change=hashes.get(name)!;return manager.readComparedFile(second.id,name,change.experimentHash);
   });
   const evidence=async(copy:ManagedExperimentWorkspace)=>{
    const id=hashContent(vscode.Uri.file(copy.root).toString());
    const verification=await new VerificationStore(path.join(context.globalStorageUri.fsPath,id,'verification'),id).runs()
     .then(runs=>({runs,unavailable:false})).catch(()=>({runs:[],unavailable:true}));
    const diagnostics=await new DiagnosticActivityStore(path.join(context.globalStorageUri.fsPath,id,'black-box'),id).observations()
     .then(observations=>({latest:observations.at(-1),unavailable:false})).catch(()=>({latest:undefined,unavailable:true}));
    const latest=[...verification.runs].sort((a,b)=>b.startedAt-a.startedAt)[0],diagnostic=diagnostics.latest;
    const text=[
     latest?`Latest verification: ${latest.profileId} · ${latest.status} · ${new Date(latest.startedAt).toLocaleString()}${latest.durationMs===undefined?'':` · ${(latest.durationMs/1000).toFixed(1)}s`}`:verification.unavailable?'Verification: unavailable':'Verification: no recorded run',
     diagnostic?`Latest diagnostic sample: ${diagnostic.diagnostics.error} errors, ${diagnostic.diagnostics.warning} warnings · ${new Date(diagnostic.observedAt).toLocaleString()}${diagnostic.truncated?' · truncated':''}`:diagnostics.unavailable?'Diagnostics: unavailable':'Diagnostics: no recorded sample',
    ].join('\n');
    return {text,runs:verification.runs};
   };
   const [a,b]=await Promise.all([evidence(first),evidence(second)]);check();
   const performance=compareExperimentPerformance(performanceProfiles,a.runs,b.runs);
   const c=comparison.counts;
   const report=[
    '# Experiment comparison',`From ${first.name??first.id.slice(0,8)} to ${second.name??second.id.slice(0,8)}`,
    `Files: ${c.added} added, ${c.modified} modified, ${c.removed} removed`,
    `Text: +${metrics.addedLines} / -${metrics.removedLines} lines across ${metrics.inspectedFiles} inspected files${metrics.incomplete||comparison.truncated?' (incomplete)':''}`,
    `package.json dependency declarations changed: ${metrics.dependencyChanges}${metrics.dependencyIncomplete||comparison.truncated?' (incomplete)':''}`,
    '',`## ${first.name??first.id.slice(0,8)}`,a.text,'',`## ${second.name??second.id.slice(0,8)}`,b.text,
    ...(performance.length?['','## Configured performance profiles',...performance.map(p=>p.status==='comparable'?
     `- ${p.profileId}: ${p.beforeMs} ms → ${p.afterMs} ms (${p.deltaPercent!>=0?'+':''}${p.deltaPercent!.toFixed(1)}%)`:
     `- ${p.profileId}: ${p.status}`),'Elapsed process times from the latest recorded runs. Current copy state and repeatability are unconfirmed.']:[]),
    '', 'Verification durations describe the recorded runs. Diagnostic samples are workspace observations and may not correspond to the compared file states.',
    '', '## Changed files',...comparison.changes.map(change=>`- ${change.kind}: ${change.path}`),
    ...(comparison.truncated?['Additional changes omitted.']:[]),
   ].join('\n');
   const document=await vscode.workspace.openTextDocument({language:'markdown',content:report});check();
   await vscode.window.showTextDocument(document,{preview:true});
  });
 }catch(error){if(current())void vscode.window.showWarningMessage(`Experiment comparison stopped. ${String(error)}`);}
}
async function reviewExperimentWorkspace(context:vscode.ExtensionContext,copy:ManagedExperimentWorkspace):Promise<void>{
 const history=store,activeSession=session,journal=restoreJournalStore,roots=vscode.workspace.workspaceFolders??[],root=roots[0];
 if(!history||history.workspaceId!==copy.workspaceId||roots.length!==1||root?.uri.scheme!=='file'||!vscode.workspace.isTrusted){
  void vscode.window.showInformationMessage('Open the trusted source workspace to compare this experiment.');return;
 }
 const policy=historicalAccessPolicy(),visible=createHistoricalPathVisibility(policy.patterns,policy.rootPrefixes);
 const current=()=>store===history&&session===activeSession&&restoreJournalStore===journal&&
  historicalAccessMatches(policy)&&vscode.workspace.isTrusted&&!shuttingDown&&!deactivated&&!workspaceTransitioning;
 const manager=new ExperimentWorkspaceManager(context.globalStorageUri.fsPath);
 try{
  const comparison=await manager.compare(copy.id,visible);
  if(!current())return;
  const c=comparison.counts;
  const copyId=hashContent(vscode.Uri.file(copy.root).toString());
  const copyVerification=new VerificationStore(path.join(context.globalStorageUri.fsPath,copyId,'verification'),copyId);
  const latest=(await copyVerification.runs())[0];
  let verificationStatus='No experiment verification recorded';
  if(latest){
   const inventory=await inventoryWorkspace(copy.root,[...policy.patterns,EXPERIMENT_WORKSPACE_MARKER],{includeContents:false});
   const omitted=verificationInventoryOmissions(inventory);
   const state=createVerificationState(inventory.files,inventory.complete&&omitted===0,omitted);
   const same=!!latest.after&&verificationStateRelation(latest.after,state)==='exact';
   verificationStatus=`${latest.profileId} · ${latest.status} · ${same?'matches current copy':'current state unconfirmed'}${latest.durationMs===undefined?'':` · ${(latest.durationMs/1000).toFixed(1)}s`}`;
  }
  if(!current())return;
  const action=await vscode.window.showInformationMessage(
   `Experiment ${copy.name??copy.id.slice(0,8)} · ${c.added} added, ${c.modified} modified, ${c.removed} removed. ${verificationStatus}.`,
   'Review selected changes');
  if(action!=='Review selected changes'||!current()||!comparison.changes.length)return;
  if(!recording||!activeSession||!journal||isolatedPreviewWorkspace){
   void vscode.window.showInformationMessage('Start recording in the source workspace before merging changes.');return;
  }
  const selected=await vscode.window.showQuickPick(comparison.changes.map(change=>({
   label:change.path,description:change.kind,change,
  })),{title:'Select experiment changes to merge',placeHolder:comparison.truncated?'Showing the first 200 changes':'Choose up to 32 files',canPickMany:true});
  if(!selected?.length||!current())return;
  if(selected.length>32)throw new Error('Select at most 32 files');
  const verification=new VerificationStore(path.join(context.globalStorageUri.fsPath,history.workspaceId,'verification'),history.workspaceId);
  const link=(await verification.historyLinks(copy.runId)).find(item=>item.phase===copy.phase&&item.fingerprint===copy.fingerprint);
  if(!link||link.rootCount!==1)throw new Error('The experiment creation endpoint is unavailable');
  const inputs=[];
  for(const {change} of selected){
   if(!current()||!visible(change.path))throw new Error('Workspace context changed');
   const base=await historicalFileReader.read(history,link.sessionId,link.sequence,change.path,2*1024*1024,()=>!current(),policy);
   if((base===undefined?undefined:hashContent(base))!==change.baseHash)throw new Error('Experiment base provenance is unavailable');
   const desired=await manager.readComparedFile(copy.id,change.path,change.experimentHash);
   const live=await readWorkspaceSelectiveCurrent(root.uri.fsPath,change.path);
   inputs.push({path:change.path,base,desired,current:live});
  }
  const plan=await createWorkspaceSelectiveRecoveryPlan(inputs);
  if(!current())return;
  const conflicts=plan.files.filter(file=>file.status==='conflict'),ready=plan.files.filter(file=>file.status==='ready');
  if(conflicts.length)throw new Error(`Conflicting files: ${conflicts.map(file=>file.path).join(', ')}`);
  if(!ready.length){void vscode.window.showInformationMessage('The selected changes are already present.');return;}
  const preview=ready.map(file=>{
   if(file.before===undefined||file.after===undefined){
    const text=file.after??file.before??'',prefix=file.after===undefined?'-':'+';
    return `${file.path}\n${file.preview}\n${text.split('\n').map(line=>prefix+line).join('\n')}`;
   }
   return `${file.path}\n${file.preview??''}`;
  }).join('\n\n');
  if(Buffer.byteLength(preview)>4*1024*1024)throw new Error('Preview exceeds 4 MiB; select fewer files');
  const document=await vscode.workspace.openTextDocument({language:'diff',content:'Experiment merge preview\n\n'+preview});
  if(!current())return;await vscode.window.showTextDocument(document,{preview:true});
  const accepted=await vscode.window.showWarningMessage(`Merge the reviewed changes into ${ready.length} source file(s)? Current contents will be journaled.`,{modal:true},'Merge changes');
  if(accepted!=='Merge changes'||!current())return;
  if(checkpointTriggerEnabled(vscode.workspace.getConfiguration('parallax').get<unknown>('automaticCheckpointTriggers',[]),'before-recovery'))await flushPending();
  if(!current())return;
  const verifySource=async()=>{
   for(const {change} of selected){
    if(!current()||!recording||stopping||!visible(change.path))throw new Error('Workspace context changed');
    await manager.readComparedFile(copy.id,change.path,change.experimentHash);
   }
  };
  await vscode.window.withProgress({location:vscode.ProgressLocation.Notification,title:'Merging experiment changes',cancellable:true},
   async(_progress,token)=>applyReviewedWorkspacePlan({history,activeSession,journal,rootPath:root.uri.fsPath,
    folderUri:root.uri.toString(),policy,current:()=>current()&&recording&&!stopping,plan,verifySource},token));
  const next=await vscode.window.showInformationMessage('Experiment changes merged. Verify the source workspace to check the result.','Run verification');
  if(next==='Run verification'&&current())await runVerification(context);
 }catch(error){if(current())void vscode.window.showWarningMessage(`Experiment merge stopped. Check the recovery journal if needed. ${String(error)}`);}
}
async function showVerificationHistory(context:vscode.ExtensionContext,selectedRunId?:string):Promise<void>{
 const roots=vscode.workspace.workspaceFolders??[];if(!roots.length){void vscode.window.showInformationMessage('Open a workspace to inspect its verification history.');return;}
 const workspaceId=workspaceIdentity(roots),history=new VerificationStore(path.join(context.globalStorageUri.fsPath,workspaceId,'verification'),workspaceId);
 try{const all=await history.runs();if(workspaceIdentity(vscode.workspace.workspaceFolders??[])!==workspaceId)return;const runs=selectedRunId?all.filter(run=>run.runId===selectedRunId):all;if(!runs.length){void vscode.window.showInformationMessage(selectedRunId?'The linked verification run is no longer available.':'No Parallax verification records exist for this workspace yet.');return;}
  const picked=await vscode.window.showQuickPick(runs.map(run=>({label:`${run.status.replace(/-/g,' ').toUpperCase()} · ${run.profileId}`,description:`${run.result} · ${run.stateRelation} · ${new Date(run.startedAt).toLocaleString()}`,detail:`${run.durationMs===undefined?'Run was interrupted':`${(run.durationMs/1000).toFixed(1)} seconds${run.exitCode===undefined?'':` · exit ${run.exitCode}`}`} · before ${run.before.fingerprint.slice(0,12)}${run.after?` · after ${run.after.fingerprint.slice(0,12)}`:''}${run.sessionId?` · session ${run.sessionId.slice(0,8)}`:''}${run.recovery?' · after selective recovery':''}`,run})),{placeHolder:'Local verification history (no command output is stored)',matchOnDescription:true,matchOnDetail:true});
  if(picked){
   const evidence=await history.evidence(picked.run.runId).catch(()=>undefined);
   if(workspaceIdentity(vscode.workspace.workspaceFolders??[])!==workspaceId)return;
   const summary=`Profile ${picked.run.profileId}: ${picked.run.status.replace(/-/g,' ')}; result ${picked.run.result}; state ${picked.run.stateRelation}${picked.run.recovery?'; requested after selective recovery':''}.`;
   const details=[summary];
   if(evidence?.environment){const env=evidence.environment;details.push(`Extension host fingerprint ${env.after?(env.before===env.after?'matched at both endpoints':'changed between endpoints'):'has no final endpoint'}. This describes the extension host, not the test runner.`);}
   if(evidence?.tests){const tests=evidence.tests;details.push(`${tests.cases.length} hashed test IDs · ${tests.complete?'complete report':'incomplete report'}.`);}
   if(evidence?.mutations){const m=evidence.mutations;details.push(`${m.fileEvents} file notifications and ${m.documentChanges} document changes observed (${m.coverage}). Notification silence cannot establish an unchanged workspace.`);
    if(m.paths){details.push(`${m.paths.entries.length} hashed path IDs (${m.paths.coverage} coverage). Counts describe delivered notifications and cannot identify the writer.`);
     for(const row of m.paths.entries.slice(0,5))details.push(`Path ID ${row.id.slice(0,12)} · ${row.fileEvents} file notifications · ${row.documentChanges} document changes`);}}
   const action=await vscode.window.showInformationMessage(details.join(' '),...(evidence?.tests?.cases.length?['Show test IDs']:[]),...(evidence?.mutations?.paths?.entries.length?['Show mutation IDs']:[]));
   if(action==='Show test IDs'&&evidence?.tests){
    const cases=evidence.tests.cases;
    await vscode.window.showQuickPick(cases.slice(0,500).map(test=>({label:`Test ${test.id.slice(0,12)}`,description:test.status,detail:test.id})),{placeHolder:`Hashed test IDs · showing ${Math.min(cases.length,500)} of ${cases.length}`});
   }
   if(action==='Show mutation IDs'&&evidence?.mutations?.paths){
    const paths=evidence.mutations.paths;
    await vscode.window.showQuickPick(paths.entries.map(row=>({label:`Path ID ${row.id.slice(0,12)}`,description:`${row.fileEvents} file · ${row.documentChanges} document`,detail:row.id})),
     {placeHolder:`Hashed manifest paths · ${paths.coverage} · notifications cannot identify the writer`,matchOnDetail:true});
   }
  }
 }catch(error){void vscode.window.showErrorMessage(`Could not read Parallax verification history: ${String(error)}`);}
}
async function locateLastKnownWorkingState(context:vscode.ExtensionContext):Promise<void>{
 if(shuttingDown||deactivated)return;
 const roots=[...(vscode.workspace.workspaceFolders??[])];if(!roots.length){void vscode.window.showWarningMessage('Open a workspace to locate a Last Known Working State.');return;}
 if(!vscode.workspace.isTrusted){void vscode.window.showWarningMessage('Trust this workspace before comparing it with a saved verification state.');return;}
 const workspaceId=workspaceIdentity(roots),history=new VerificationStore(path.join(context.globalStorageUri.fsPath,workspaceId,'verification'),workspaceId);
 try{
  const runs=await history.runs();if(shuttingDown||deactivated)return;
  const profileIds=[...new Set(runs.filter(run=>run.status==='passed-same-endpoints').map(run=>run.profileId))],states=profileIds.map(profileId=>latestPassingState(runs,profileId)).filter(state=>state!==undefined).sort((a,b)=>b.verifiedAt-a.verifiedAt);
  if(!states.length){void vscode.window.showInformationMessage('No complete passing verification state is available for this workspace yet.');return;}
  const selected=await vscode.window.showQuickPick(states.map(state=>({label:state.profileId,description:`Passed ${new Date(state.verifiedAt).toLocaleString()}`,detail:`${state.run.after?.files??0} eligible files · fingerprint ${state.fingerprint.slice(0,12)}`,state})),{placeHolder:'Select a profile’s latest passing endpoint state'});if(shuttingDown||deactivated||!selected)return;
  let current;try{current=await captureVerificationManifest(context,roots);}catch(error){if(!shuttingDown&&!deactivated)void vscode.window.showErrorMessage(`Could not compare the workspace with the saved verification state: ${String(error)}`);return;}
  if(shuttingDown||deactivated)return;
  if(!verificationExclusionsMatch(current.patterns)){void vscode.window.showInformationMessage('Exclusion settings changed while the workspace manifest was being captured. Run the comparison again to use the current settings.');return;}
  const comparison=compareWithLastKnownWorkingState(selected.state,current.state);let pathDiff:{diff:VerificationManifestPathDiff;excludedPaths:number;sessionId:string;sequence:number}|undefined;
  try{pathDiff=await compareLinkedVerificationPaths(history,selected.state,current.files,current.patterns,roots);}catch{/* Keep the fingerprint result and omit path detail if linked history is unavailable or invalid. */}
  if(shuttingDown||deactivated||workspaceIdentity(vscode.workspace.workspaceFolders??[])!==workspaceId)return;
  const exclusionSettingsChanged=!verificationExclusionsMatch(current.patterns);if(exclusionSettingsChanged)pathDiff=undefined;
  const status=comparison==='matches'?'the current complete eligible-file manifest matches its recorded endpoints':comparison==='stale'?'the current eligible-file manifest differs from the last passing endpoints':'the current eligible-file manifest is incomplete, so the comparison is inconclusive';
  const counts=pathDiff?.diff.counts,total=counts?counts.added+counts.removed+counts.modified:0;
  const pathStatus=pathDiff?` Path-level comparison: ${counts!.added} added, ${counts!.removed} removed, ${counts!.modified} modified${pathDiff.excludedPaths?`; ${pathDiff.excludedPaths} currently excluded path(s) omitted`:''}${pathDiff.diff.truncated?`; showing the first ${pathDiff.diff.changes.length} paths`:''}.`:exclusionSettingsChanged?' Path-level detail is unavailable because exclusion settings changed during comparison.':' Path-level detail is unavailable because no matching reconstructable history endpoint is available.';
  const message=`Last Known Working State for “${selected.state.profileId}” (${new Date(selected.state.verifiedAt).toLocaleString()}): ${status}.${comparison==='stale'?pathStatus:''} This compares bounded endpoint fingerprints; it does not prove the exact state seen by each test.`;
  if(comparison==='matches'&&pathDiff&&roots.every(root=>root.uri.scheme==='file')){const action=await vscode.window.showInformationMessage(message,'Open passing state');if(action==='Open passing state'&&!shuttingDown&&!deactivated){if(!lastKnownWorkingStateWorkspaceMatches(workspaceId)||!verificationExclusionsMatch(current.patterns)){void vscode.window.showInformationMessage('The recovery action was hidden because workspace context or exclusion settings changed. Run the comparison again.');return;}await openLastKnownWorkingStateCopy(context,selected.state,pathDiff,workspaceId,current.patterns);}}
  else if(comparison==='stale'&&pathDiff&&total>0){const action=await vscode.window.showInformationMessage(message,'Show changed paths',...(roots.every(root=>root.uri.scheme==='file')?['Open passing state']:[]),'Review recovery');if(action&&!shuttingDown&&!deactivated){if(!lastKnownWorkingStateWorkspaceMatches(workspaceId))return;if(!verificationExclusionsMatch(current.patterns)){void vscode.window.showInformationMessage('Path details and recovery actions were hidden because exclusion settings changed during the comparison. Run it again to use the current settings.');return;}if(action==='Show changed paths'){const items=pathDiff.diff.changes.map(change=>({label:`${change.kind} · ${change.path}`,description:'Eligible path; file contents are not shown'}));await vscode.window.showQuickPick(items,{title:`Path changes from ${selected.state.profileId}`,placeHolder:pathDiff.diff.truncated?'Showing a bounded prefix; use search to find other paths.':'Select a path to inspect its name'});}else if(action==='Open passing state'&&roots.every(root=>root.uri.scheme==='file'))await openLastKnownWorkingStateCopy(context,selected.state,pathDiff,workspaceId,current.patterns);else if(action==='Review recovery'){const latest=await compareLinkedVerificationPaths(history,selected.state,current.files,current.patterns,roots);if(!latest||latest.sessionId!==pathDiff.sessionId||latest.sequence!==pathDiff.sequence){void vscode.window.showWarningMessage('The linked passing state changed or is no longer available. No recovery preview was opened.');return;}if(!lastKnownWorkingStateWorkspaceMatches(workspaceId)||!verificationExclusionsMatch(current.patterns)){void vscode.window.showWarningMessage('Workspace context or exclusion settings changed. No recovery preview was opened.');return;}await provider?.previewVerifiedStateRecovery(latest.sessionId,latest.sequence,selected.state.run.after!);}}}
  else void vscode.window.showInformationMessage(message);
 }catch(error){if(!shuttingDown&&!deactivated)void vscode.window.showErrorMessage(`Could not locate the Last Known Working State: ${String(error)}`);}
}
function debugCaptureContext():{workspaceId:string;sessionId:string}|undefined{
 if(shuttingDown||deactivated||stopping||workspaceTransitioning||isolatedPreviewWorkspace||!recording||!vscode.workspace.isTrusted||
  !vscode.workspace.getConfiguration('parallax').get<boolean>('blackBoxDebugCaptureEnabled',false))return;
 const roots=vscode.workspace.workspaceFolders??[],active=store,activeSession=session;
 if(!roots.length||roots.some(root=>root.uri.scheme!=='file')||!active||!activeSession||
  active.workspaceId!==workspaceIdentity(roots)||activeSession.workspaceId!==active.workspaceId)return;
 return{workspaceId:active.workspaceId,sessionId:activeSession.id};
}
function observeDebugStart(context:vscode.ExtensionContext,debug:Pick<vscode.DebugSession,'id'|'workspaceFolder'>):void{
 const active=debugCaptureContext(),folder=debug.workspaceFolder;
 if(!active||!folder||folder.uri.scheme!=='file'||!(vscode.workspace.workspaceFolders??[]).some(root=>root.uri.toString()===folder.uri.toString())||
  activeDebugCaptures.size>=256||activeDebugCaptures.has(debug.id))return;
 const started:DebugObservation={schemaVersion:1,kind:'boundary',observationId:randomUUID(),runId:randomUUID(),
  ...active,phase:'started',observedAt:Date.now()};
 const capture={store:DebugActivityStore.forHistory(path.join(context.globalStorageUri.fsPath,active.workspaceId),active.workspaceId),started,saved:false,generation:debugCaptureGeneration};
 activeDebugCaptures.set(debug.id,capture);
 void debugActivityQueue.run(async()=>{
  const current=debugCaptureContext();if(!current||current.workspaceId!==started.workspaceId||current.sessionId!==started.sessionId)return;
  try{capture.saved=await capture.store.append(started,async()=>debugCaptureAuthorized(started,capture.generation));
   if(!capture.saved&&activeDebugCaptures.get(debug.id)===capture)activeDebugCaptures.delete(debug.id);
   if(capture.saved)await provider?.refresh().catch(()=>undefined);}
  catch{if(activeDebugCaptures.get(debug.id)===capture)activeDebugCaptures.delete(debug.id);console.warn('Parallax could not save debug start metadata.');}
 }).catch(()=>console.warn('Parallax debug capture failed.'));
}
function observeDebugEnd(debug:Pick<vscode.DebugSession,'id'|'workspaceFolder'>):void{
 const capture=activeDebugCaptures.get(debug.id);if(!capture)return;activeDebugCaptures.delete(debug.id);
 const current=debugCaptureContext();if(!current||current.workspaceId!==capture.started.workspaceId||current.sessionId!==capture.started.sessionId)return;
 const ended:DebugObservation={...capture.started,observationId:randomUUID(),phase:'terminated',observedAt:Math.max(Date.now(),capture.started.observedAt)};
 void debugActivityQueue.run(async()=>{
  const latest=debugCaptureContext();if(!capture.saved||!latest||latest.workspaceId!==ended.workspaceId||latest.sessionId!==ended.sessionId)return;
  try{if(await capture.store.append(ended,async()=>debugCaptureAuthorized(ended,capture.generation)))await provider?.refresh().catch(()=>undefined);}catch{console.warn('Parallax could not save debug termination metadata.');}
 }).catch(()=>console.warn('Parallax debug capture failed.'));
}
function debugCaptureAuthorized(boundary:DebugObservation,generation:number):boolean{
 const current=debugCaptureContext();return generation===debugCaptureGeneration&&!!current&&
  current.workspaceId===boundary.workspaceId&&current.sessionId===boundary.sessionId;
}
async function showDebugActivityHistory(context:vscode.ExtensionContext):Promise<void>{
 if(shuttingDown||deactivated)return;
 const roots=vscode.workspace.workspaceFolders??[];
 if(!roots.length||roots.some(root=>root.uri.scheme!=='file')){void vscode.window.showInformationMessage('Debug activity history requires a local workspace.');return;}
 const id=workspaceIdentity(roots);
 try{
  const rows=(await new DebugActivityStore(path.join(context.globalStorageUri.fsPath,id,'black-box'),id).observations()).slice(-100).reverse();
  if(!rows.length){void vscode.window.showInformationMessage('No local debug activity observations exist for this workspace.');return;}
  await vscode.window.showQuickPick(rows.map(row=>({label:row.phase==='started'?'Debug start observed':'Debug termination observed',
   description:new Date(row.observedAt).toLocaleString(),detail:`History session ${row.sessionId.slice(0,8)} · observation ${row.runId.slice(0,8)}`})),
   {title:'Debug activity history',placeHolder:'Lifecycle observations only. Debug names and output are not stored.'});
 }catch{void vscode.window.showErrorMessage('Could not read local Parallax debug activity history.');}
}
function observeTerminalStart(context:vscode.ExtensionContext,execution:vscode.TerminalShellExecution):void{
 if(shuttingDown||deactivated||stopping||workspaceTransitioning||isolatedPreviewWorkspace||!recording||!vscode.workspace.isTrusted||
  !vscode.workspace.getConfiguration('parallax').get<boolean>('blackBoxTerminalCaptureEnabled',false)||activeTerminalCaptures.size>=256)return;
 const roots=vscode.workspace.workspaceFolders??[],active=store,activeSession=session;
 if(!roots.length||roots.some(root=>root.uri.scheme!=='file')||!active||!activeSession||
  active.workspaceId!==workspaceIdentity(roots)||activeSession.workspaceId!==active.workspaceId||activeTerminalCaptures.has(execution))return;
 const started:TerminalActivityStarted={schemaVersion:1,kind:'started',runId:randomUUID(),workspaceId:active.workspaceId,
  sessionId:activeSession.id,startedAt:Date.now()};
 const history=TerminalActivityStore.forHistory(path.join(context.globalStorageUri.fsPath,active.workspaceId),active.workspaceId);
 const capture={store:history,started};activeTerminalCaptures.set(execution,capture);
 void terminalActivityQueue.run(async()=>{try{await history.append(started);}catch{if(activeTerminalCaptures.get(execution)===capture)activeTerminalCaptures.delete(execution);console.warn('Parallax could not save terminal start metadata.');}}).catch(()=>console.warn('Parallax terminal capture failed.'));
}
function observeTerminalEnd(execution:vscode.TerminalShellExecution,exitCode:number|undefined):void{
 const capture=activeTerminalCaptures.get(execution);if(!capture)return;activeTerminalCaptures.delete(execution);
 if(stopping||shuttingDown||deactivated||!recording||!vscode.workspace.isTrusted||
  !vscode.workspace.getConfiguration('parallax').get<boolean>('blackBoxTerminalCaptureEnabled',false)||
  session?.id!==capture.started.sessionId)return;
 const endedAt=Math.max(Date.now(),capture.started.startedAt);
 void terminalActivityQueue.run(async()=>{
  try{await capture.store.append({schemaVersion:1,kind:'completed',runId:capture.started.runId,
   workspaceId:capture.started.workspaceId,endedAt,...(exitCode===undefined?{}:{exitCode})});}
  catch{console.warn('Parallax could not save terminal completion metadata.');}
 }).catch(()=>console.warn('Parallax terminal capture failed.'));
}
function observeTaskStart(context:vscode.ExtensionContext,execution:vscode.TaskExecution):void{
 if(shuttingDown||deactivated||workspaceTransitioning||isolatedPreviewWorkspace||!vscode.workspace.isTrusted||!vscode.workspace.getConfiguration('parallax').get<boolean>('blackBoxTaskCaptureEnabled',false))return;
 const roots=[...(vscode.workspace.workspaceFolders??[])];if(!roots.length||roots.some(root=>root.uri.scheme!=='file'))return;
 const workspaceId=workspaceIdentity(roots),startedAt=Date.now(),started:TaskActivityStarted={schemaVersion:1,kind:'started',runId:randomUUID(),workspaceId,...(session?.workspaceId===workspaceId?{sessionId:session.id}:{}),taskCategory:normalizeTaskCategory(execution.task.definition.type),startedAt};
 const history=new TaskActivityStore(path.join(context.globalStorageUri.fsPath,workspaceId,'black-box'),workspaceId);
 void taskActivityQueue.run(async()=>{if(activeTaskCaptures.has(execution))return;try{await history.append(started);activeTaskCaptures.set(execution,{store:history,started});}catch{console.warn('Parallax could not persist task activity start metadata.');return;}await provider?.refresh().catch(()=>undefined);}).catch(()=>console.warn('Parallax task activity capture failed.'));
}
function observeTaskProcessEnd(execution:vscode.TaskExecution,exitCode:number|undefined):void{
 void taskActivityQueue.run(async()=>{const capture=activeTaskCaptures.get(execution);if(!capture)return;capture.outcome=taskOutcomeFromExitCode(exitCode);if(exitCode!==undefined)capture.exitCode=exitCode;}).catch(()=>console.warn('Parallax task activity capture failed.'));
}
function observeTaskEnd(execution:vscode.TaskExecution):void{
 void taskActivityQueue.run(async()=>{const capture=activeTaskCaptures.get(execution);if(!capture)return;activeTaskCaptures.delete(execution);const endedAt=Math.max(capture.started.startedAt,Date.now());try{await capture.store.append({schemaVersion:1,kind:'completed',runId:capture.started.runId,workspaceId:capture.started.workspaceId,endedAt,durationMs:endedAt-capture.started.startedAt,outcome:capture.outcome??'unknown',...(capture.exitCode!==undefined?{exitCode:capture.exitCode}:{})});}catch{console.warn('Parallax could not persist task activity completion metadata.');return;}await provider?.refresh().catch(()=>undefined);}).catch(()=>console.warn('Parallax task activity capture failed.'));
}
async function readTaskActivityTimeline(context:vscode.ExtensionContext,workspaceId:string,sessionId:string):Promise<{runs:ReturnType<typeof taskActivityForSession>['runs'];truncated:boolean;unavailable:boolean}>{
 try{const page=taskActivityForSession(await new TaskActivityStore(path.join(context.globalStorageUri.fsPath,workspaceId,'black-box'),workspaceId).runs(),sessionId);return{...page,unavailable:false};}
 catch{return{runs:[],truncated:false,unavailable:true};}
}
function diagnosticCaptureContext():{workspaceId:string;store:HistoryStore;session:Session}|undefined{
 if(shuttingDown||deactivated||workspaceTransitioning||isolatedPreviewWorkspace||stopping||!recording||!vscode.workspace.isTrusted||!vscode.workspace.getConfiguration('parallax').get<boolean>('blackBoxDiagnosticsCaptureEnabled',false))return;
 const roots=vscode.workspace.workspaceFolders??[];if(!roots.length||roots.some(root=>root.uri.scheme!=='file'))return;
 const workspaceId=workspaceIdentity(roots),activeStore=store,activeSession=session;if(!activeStore||!activeSession||activeStore.workspaceId!==workspaceId||activeSession.workspaceId!==workspaceId)return;
 return{workspaceId,store:activeStore,session:activeSession};
}
function eligibleDiagnosticUri(uri:vscode.Uri,patterns:string[]):boolean{
 if(uri.scheme!=='file')return false;const folder=vscode.workspace.getWorkspaceFolder(uri);if(!folder||folder.uri.scheme!=='file')return false;
 const historyPath=relative(uri),location=historyLocation(historyPath);if(!historyPath||!location||location.folder.uri.toString()!==folder.uri.toString())return false;
 const normalized=location.relative.replace(/\\/g,'/'),segments=normalized.split('/');if(!normalized||normalized==='.'||segments.some(part=>!part||part==='.'||part==='..'))return false;
 return !isExcluded(normalized,patterns);
}
function clearPendingDiagnosticActivity():void{if(diagnosticTimer)clearTimeout(diagnosticTimer);diagnosticTimer=undefined;diagnosticCandidateWindow.clear();}
function queueDiagnosticChanges(uris:readonly vscode.Uri[]):void{
 const target=diagnosticCaptureContext();if(!target){clearPendingDiagnosticActivity();return;}
 const rawPatterns=vscode.workspace.getConfiguration('parallax').get<unknown>('excludePatterns',[]),patterns=Array.isArray(rawPatterns)?rawPatterns.filter((item):item is string=>typeof item==='string'):[];diagnosticCandidateWindow.consider(uris,uri=>uri.toString(),uri=>eligibleDiagnosticUri(uri,patterns));
 if(diagnosticTimer)return;
 diagnosticTimer=setTimeout(()=>{diagnosticTimer=undefined;const{uris:selected,truncated}=diagnosticCandidateWindow.take(),context=activeContext;
  if(!selected.length)return;
   if(!context)return;void diagnosticActivityQueue.run(async()=>{await sessionReady;await persistDiagnosticObservation(context,target,selected,truncated);}).catch(()=>console.warn('Parallax could not persist diagnostic count observations.'));
 },500);
}
async function persistDiagnosticObservation(context:vscode.ExtensionContext,target:{workspaceId:string;store:HistoryStore;session:Session},uris:readonly vscode.Uri[],wasTruncated:boolean):Promise<void>{
 const current=diagnosticCaptureContext();if(!current||current.store!==target.store||current.session.id!==target.session.id||current.workspaceId!==target.workspaceId)return;
 const rawPatterns=vscode.workspace.getConfiguration('parallax').get<unknown>('excludePatterns',[]),patterns=Array.isArray(rawPatterns)?rawPatterns.filter((item):item is string=>typeof item==='string'):[];
 const counts={error:0,warning:0,information:0,hint:0};let sampledUris=0,sampledDiagnostics=0,truncated=wasTruncated;const observedAt=Date.now();
 for(const uri of uris){if(!eligibleDiagnosticUri(uri,patterns))continue;const diagnostics=vscode.languages.getDiagnostics(uri);sampledUris++;const remaining=MAX_DIAGNOSTICS_PER_OBSERVATION-sampledDiagnostics,limit=Math.min(diagnostics.length,MAX_DIAGNOSTICS_PER_URI,remaining);
  for(let index=0;index<limit;index++){const diagnostic=diagnostics[index]!;sampledDiagnostics++;if(diagnostic.severity===vscode.DiagnosticSeverity.Error)counts.error++;else if(diagnostic.severity===vscode.DiagnosticSeverity.Warning)counts.warning++;else if(diagnostic.severity===vscode.DiagnosticSeverity.Information)counts.information++;else if(diagnostic.severity===vscode.DiagnosticSeverity.Hint)counts.hint++;}
  if(diagnostics.length>limit)truncated=true;if(sampledDiagnostics>=MAX_DIAGNOSTICS_PER_OBSERVATION&&uris.indexOf(uri)<uris.length-1)truncated=true;
 }
 if(!sampledUris)return;const latest=diagnosticCaptureContext();if(!latest||latest.store!==target.store||latest.session.id!==target.session.id||latest.workspaceId!==target.workspaceId)return;
 const observation:DiagnosticObservation={schemaVersion:1,kind:'observation',observationId:randomUUID(),workspaceId:target.workspaceId,sessionId:target.session.id,observedAt,sampledUris,diagnostics:counts,truncated};
 await DiagnosticActivityStore.forHistory(path.join(context.globalStorageUri.fsPath,target.workspaceId),target.workspaceId).append(observation);await provider?.refresh().catch(()=>undefined);
}
async function readDiagnosticActivityTimeline(context:vscode.ExtensionContext,workspaceId:string,sessionId:string):Promise<{observations:ReturnType<typeof diagnosticActivityForSession>['observations'];truncated:boolean;unavailable:boolean}>{
 try{const page=diagnosticActivityForSession(await new DiagnosticActivityStore(path.join(context.globalStorageUri.fsPath,workspaceId,'black-box'),workspaceId).observations(),sessionId);return{...page,unavailable:false};}
 catch{return{observations:[],truncated:false,unavailable:true};}
}
async function readAgentActivityTimeline(context:vscode.ExtensionContext,workspaceId:string):Promise<{turns:AgentTurnSummary[];truncated:boolean;unavailable:boolean}>{
 try{const page=agentActivityForWorkspace(await new AgentActivityStore(path.join(context.globalStorageUri.fsPath,workspaceId,AGENT_HOOK_DIR),workspaceId).turns());return{...page,unavailable:false};}
 catch{return{turns:[],truncated:false,unavailable:true};}
}
async function showTaskActivityHistory(context:vscode.ExtensionContext):Promise<void>{
 if(shuttingDown||deactivated)return;
 const roots=vscode.workspace.workspaceFolders??[];if(!roots.length){void vscode.window.showInformationMessage('Open a workspace to inspect task activity history.');return;}
 if(roots.some(root=>root.uri.scheme!=='file')){void vscode.window.showInformationMessage('Task activity history is available only for local file-system workspaces.');return;}
 const workspaceId=workspaceIdentity(roots),history=TaskActivityStore.forHistory(path.join(context.globalStorageUri.fsPath,workspaceId),workspaceId);
 try{const runs=await history.runs();if(!runs.length){void vscode.window.showInformationMessage('No Parallax task activity records exist for this workspace yet.');return;}
  const picked=await vscode.window.showQuickPick(runs.map(run=>({label:`${run.outcome.toUpperCase()} · ${run.taskCategory}`,description:new Date(run.startedAt).toLocaleString(),detail:`${run.durationMs===undefined?'Task end was not observed':`${(run.durationMs/1000).toFixed(1)} seconds${run.exitCode===undefined?'':` · exit ${run.exitCode}`}`}${run.sessionId?` · session ${run.sessionId.slice(0,8)}`:''}`,run})),{placeHolder:'Local task activity metadata (task names and output are never stored)',matchOnDescription:true,matchOnDetail:true});
  if(shuttingDown||deactivated||!picked)return;void vscode.window.showInformationMessage(`Task ${picked.run.taskCategory}: ${picked.run.outcome}${picked.run.exitCode===undefined?'':` (exit ${picked.run.exitCode})`}.`);
 }catch{void vscode.window.showErrorMessage('Could not read local Parallax task activity history.');}
}
function memoryEvidenceResolver(currentStore:HistoryStore,access:ReturnType<typeof historicalAccessPolicy>,cacheVerification=true,prepared?:ReadonlySet<string>){
 let runs:Promise<Awaited<ReturnType<VerificationStore['runs']>>>|undefined;
 const resolveTask=createMemoryTaskResolver(currentStore,cacheVerification);
 const resolveActivity=createMemoryActivityResolver(currentStore,cacheVerification);
 const resolveCausal=createMemoryCausalResolver(currentStore,access.patterns,access.rootPrefixes,cacheVerification,access.singleRoot);
 return async(evidence:MemoryEvidence):Promise<boolean>=>{
  if(store!==currentStore||!historicalAccessMatches(access))return false;
  try{
   if(evidence.kind==='task')return await resolveTask(evidence)&&store===currentStore&&historicalAccessMatches(access);
   if(evidence.kind==='terminal'||evidence.kind==='debug')return await resolveActivity(evidence)&&store===currentStore&&historicalAccessMatches(access);
   if(evidence.kind==='causal')return await resolveCausal(evidence)&&store===currentStore&&historicalAccessMatches(access);
   if(evidence.kind==='verification'){
    const read=()=>new VerificationStore(path.join(currentStore.storageDirectory,'verification'),currentStore.workspaceId).runs();
    const found=(await (cacheVerification?(runs??=read()):read())).some(run=>run.runId===evidence.runId);
    return found&&store===currentStore&&historicalAccessMatches(access);
   }
   const keys=prepared??await visibleMemoryEventKeys(currentStore,[evidence],access.patterns,access.rootPrefixes,undefined,access.singleRoot);
   return store===currentStore&&historicalAccessMatches(access)&&keys.has(memoryEventKey(evidence));
  }catch{return false;}
 };
}
function memoryEvidenceLabel(evidence:MemoryEvidence):string{
 return evidence.kind==='event'?
  `${evidence.file?evidence.file.path:evidence.checkpointId?'Checkpoint':'Event'} #${evidence.sequence} · ${evidence.sessionId.slice(0,8)}`:
  evidence.kind==='causal'?`Causal report ${evidence.reportId.slice(0,8)}`:
  `${evidence.kind==='task'?'Task':evidence.kind==='terminal'?'Terminal':evidence.kind==='debug'?'Debug':'Verification'} ${evidence.runId.slice(0,8)}`;
}
let historyArchiveBusy=false,historyDeletionBusy=false;
/** Preview and explicitly confirm closed-session maintenance against this local store. */
async function manageClosedHistoryDeletion(mode:'delete'|'restore'):Promise<void>{
 const history=store,roots=[...(vscode.workspace.workspaceFolders??[])];
 if(!history||!roots.length||roots.some(root=>root.uri.scheme!=='file')||vscode.env.remoteName||
  !vscode.workspace.isTrusted||workspaceTransitioning||historyArchiveBusy||historyDeletionBusy){
  void vscode.window.showInformationMessage('Open a trusted local workspace and finish other history maintenance first.');return;
 }
 const access=historicalAccessPolicy();
 const contextCurrent=()=>store===history&&historicalAccessMatches(access)&&vscode.workspace.isTrusted&&
  !workspaceTransitioning&&!shuttingDown&&!deactivated&&!vscode.env.remoteName;
 const ready=()=>contextCurrent()&&!recording&&!stopping&&!session;
 let protectedRoots:string[]|undefined,selectedBackup:string|undefined;
 const rootPaths=[history.storageDirectory,...roots.map(root=>root.uri.fsPath)];
 const ensurePolicy=async()=>{
  if(!ready()||!protectedRoots)throw new Error('History maintenance context changed; operation stopped');
  await verifyHistoryDeletionLocations(rootPaths,protectedRoots,selectedBackup,mode==='restore');
  if(!ready())throw new Error('History maintenance context changed; operation stopped');
 };
 const config={directory:history.storageDirectory,workspaceId:history.workspaceId,patterns:access.patterns,rootPrefixes:access.rootPrefixes,singleRoot:access.singleRoot};
 historyDeletionBusy=true;
 try{
  await sessionReady;if(!contextCurrent())return;
  protectedRoots=await Promise.all(rootPaths.map(root=>fs.realpath(root)));
  const stop=await vscode.window.showWarningMessage(
   'Stop recording in every Parallax window and stop older hosts or CLI writers before continuing. '+
   'This window will stop recording and remain stopped. Other active writers will block maintenance.',
   {modal:true},'Continue after stopping other writers');
  if(stop!=='Continue after stopping other writers'||!contextCurrent())return;
  if(recording)await setRecording(false);
  await ensurePolicy();
  let backup:string,ids:string[]=[];
  if(mode==='delete'){
   const readOnly=new HistoryStore(history.storageDirectory,history.workspaceId,true);
   const catalog=await readOnly.sessionCatalogWindow(5000,()=>!ready());
   if(!ready())return;
   const closed=catalog.items.filter(item=>item.workspaceId===history.workspaceId&&Number.isFinite(item.startedAt)&&
    item.endedAt!==undefined&&item.endedAt>=item.startedAt);
   if(!closed.length){void vscode.window.showInformationMessage('No closed file-history sessions are available.');return;}
   const picked=await vscode.window.showQuickPick(closed.map(item=>({label:item.id,
    description:new Date(item.startedAt).toLocaleString(),id:item.id})),{title:'Select closed sessions to delete',canPickMany:true,
    placeHolder:'Select up to 100 sessions. '+(catalog.complete&&!catalog.hasMore?'':'Older sessions may be outside the catalog limit.')});
   if(!picked?.length||picked.length>100||!ready())return;
   ids=picked.map(item=>item.id);
   const parent=await vscode.window.showOpenDialog({title:'Choose a private parent outside the workspace and history store',
    canSelectFolders:true,canSelectFiles:false,canSelectMany:false,openLabel:'Choose backup parent'});
   if(!parent?.[0]||parent[0].scheme!=='file'||!ready())return;
   const parentPath=parent[0].fsPath,canonicalParent=await fs.realpath(parentPath);
   if(path.relative(canonicalParent,path.resolve(parentPath))!==''||!(await fs.lstat(parentPath)).isDirectory())
    throw new Error('Backup parent must be a canonical directory');
   const name=await vscode.window.showInputBox({title:'Name the new private backup directory',
    prompt:'The backup contains historical source text. Choose a new directory name.',
    value:'parallax-history-backup-'+randomUUID(),validateInput:value=>validHistoryDeletionBackupName(value)?undefined:'Use a safe file name.'});
   if(!name||!validHistoryDeletionBackupName(name)||!ready())return;
   backup=path.join(canonicalParent,name);
   if(!isHistoryDeletionBackupLocation(backup,protectedRoots))throw new Error('Backup must be outside the workspace and history store');
   try{await fs.lstat(backup);throw new Error('Backup destination already exists');}
   catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
  }else{
   const selected=await vscode.window.showOpenDialog({title:'Select the retained history backup directory',
    canSelectFolders:true,canSelectFiles:false,canSelectMany:false,openLabel:'Select backup'});
   if(!selected?.[0]||selected[0].scheme!=='file'||!ready())return;
   backup=selected[0].fsPath;
   const canonical=await fs.realpath(backup),info=await fs.lstat(backup);
   if(path.relative(canonical,path.resolve(backup))!==''||!info.isDirectory()||info.isSymbolicLink()||
    !isHistoryDeletionBackupLocation(canonical,protectedRoots))throw new Error('Select a canonical backup outside the workspace and history store');
   backup=canonical;
  }
  selectedBackup=backup;
  await ensurePolicy();
  const preview=await vscode.window.withProgress({location:vscode.ProgressLocation.Notification,
   title:mode==='delete'?'Previewing closed-session deletion':'Previewing history recovery',cancellable:true},
   async(_progress,token)=>{
    const cancelled=()=>token.isCancellationRequested||!ready();
    return mode==='delete'?deleteHistorySessions(config,backup,ids,undefined,ensurePolicy,cancelled):
     restoreDeletedHistory(config,backup,undefined,ensurePolicy,cancelled);
   });
  await ensurePolicy();
  const document=await vscode.workspace.openTextDocument({language:'json',content:JSON.stringify({
   operation:mode, ...preview, ...(mode==='delete'?{contentRetained:true,backupContainsSourceText:true,backupMayContainOtherVerificationMetadata:preview.verificationRuns.length>0,backupMayContainOtherDiagnosticMetadata:preview.diagnosticObservations.length>0,backupMayContainOtherActivityMetadata:preview.taskRuns.length+preview.terminalRuns.length+preview.debugObservations.length>0}:{})
  },null,2)});
  await ensurePolicy();await vscode.window.showTextDocument(document,{preview:true});
  const action=mode==='delete'?'Delete selected sessions':'Restore history';
  const confirmed=await vscode.window.showWarningMessage(mode==='delete'?
   'Create the private backup and delete the displayed closed sessions? Source blobs remain in storage.'+(preview.verificationRuns.length?' The backup may include other verification metadata.':'')+(preview.diagnosticObservations.length?' The backup may include other diagnostic metadata.':'')+(preview.taskRuns.length+preview.terminalRuns.length+preview.debugObservations.length?' The backup may include other activity metadata.':''):
   'Restore the displayed missing history from this backup? Existing changed files will be preserved and cause a refusal.',
   {modal:true},action);
  if(confirmed!==action)return;
  await ensurePolicy();
  await vscode.window.withProgress({location:vscode.ProgressLocation.Notification,
   title:mode==='delete'?'Deleting confirmed closed sessions':'Restoring confirmed history',cancellable:false},
   async()=>{
    const cancelled=()=>!ready();
    if(mode==='delete')await deleteHistorySessions(config,backup,ids,preview.confirmation,ensurePolicy,cancelled);
    else await restoreDeletedHistory(config,backup,preview.confirmation,ensurePolicy,cancelled);
   });
  if(contextCurrent()){
   void vscode.window.showInformationMessage(mode==='delete'?
    'Closed sessions deleted. The private backup and source blobs remain. Recording is stopped.':
    'History restored. The backup remains. Recording is stopped.');
   await provider?.refresh();
  }
 }catch(error){
  if(contextCurrent())void vscode.window.showErrorMessage(
   'History maintenance stopped. The operation may have completed or left recovery work. Retain the backup and inspect the error before retrying. '+String(error));
  console.error('Parallax closed-history maintenance stopped',error);
 }finally{historyDeletionBusy=false;}
}
async function manageFileHistoryArchive(mode:'export'|'export-selected'|'import'):Promise<void>{
 const history=store,roots=vscode.workspace.workspaceFolders??[];
 if(!history||!roots.length||roots.some(root=>root.uri.scheme!=='file')||workspaceTransitioning||!vscode.workspace.isTrusted||vscode.env.remoteName||historyArchiveBusy||historyDeletionBusy){
  void vscode.window.showInformationMessage('Open a trusted local Parallax workspace and finish any active archive operation first.');return;
 }
 const access=historicalAccessPolicy(),current=()=>store===history&&historicalAccessMatches(access)&&
  vscode.workspace.isTrusted&&!vscode.env.remoteName&&!!vscode.workspace.workspaceFolders?.length&&
  vscode.workspace.workspaceFolders.every(root=>root.uri.scheme==='file')&&!workspaceTransitioning&&!shuttingDown&&!deactivated;
 const config={directory:history.storageDirectory,workspaceId:history.workspaceId,patterns:access.patterns,rootPrefixes:access.rootPrefixes,singleRoot:access.singleRoot};
 historyArchiveBusy=true;
 try{
  if(mode!=='import'){
   if(recording){
    const stop=await vscode.window.showWarningMessage('Stop recording before preparing a file-history archive? Recording will remain stopped.',
     {modal:true},'Stop recording');
    if(stop!=='Stop recording'||!current())return;
    await setRecording(false);
   }
   if(!current()||recording)return;
   let selectedIds:string[]|undefined;
   if(mode==='export-selected'){
    const catalog=await history.sessionCatalogWindow(5000);
    if(!current())return;
    const closed=catalog.items.filter(session=>session.workspaceId===history.workspaceId&&
     Number.isFinite(session.startedAt)&&session.endedAt!==undefined&&session.endedAt>=session.startedAt);
    if(!closed.length){void vscode.window.showInformationMessage('No closed file-history sessions are available in the current catalog.');return;}
    const picked=await vscode.window.showQuickPick(closed.map(session=>({
     label:session.id,description:new Date(session.startedAt).toLocaleString(),id:session.id
    })),{title:'Select file-history sessions to export',canPickMany:true,
     placeHolder:'Select up to 100 sessions. '+(catalog.complete&&!catalog.hasMore?'':'Older sessions may be outside the catalog limit.')});
    if(!picked?.length||picked.length>100||!current())return;
    selectedIds=picked.map(item=>item.id);
   }
   const prepared=await vscode.window.withProgress({location:vscode.ProgressLocation.Notification,title:'Preparing file-history archive',cancellable:true},
    async(_progress,token)=>prepareHistoryArchive(config,()=>token.isCancellationRequested||store!==history,undefined,false,selectedIds));
   if(!current())return;
   const destination=await vscode.window.showSaveDialog({title:'Choose a new file-history archive',saveLabel:'Choose archive destination',
    filters:{'JSON archive':['json']}});
   if(!destination||destination.scheme!=='file'||!current())return;
   const document=await vscode.workspace.openTextDocument({language:'json',content:JSON.stringify({...prepared.summary,
    ...(selectedIds?{selectedSessionIds:selectedIds,sidecarsIncluded:false}:{}),destination:destination.fsPath},null,2)});
   if(!current())return;await vscode.window.showTextDocument(document,{preview:true});
   const accepted=await vscode.window.showWarningMessage('Export the displayed file history and its source contents to this new local archive?',
    {modal:true},'Export archive');
   if(accepted!=='Export archive'||!current())return;
   await writeNewBundle(destination.fsPath,prepared.bytes,prepared.summary.digest,history.storageDirectory);
   if(current())void vscode.window.showInformationMessage('File-history archive exported locally. Recording remains stopped.');
  }else{
   const selected=await vscode.window.showOpenDialog({title:'Select a file-history archive',canSelectMany:false,canSelectFolders:false,
    filters:{'JSON archive':['json']}});
   if(!selected?.[0]||selected[0].scheme!=='file'||!current())return;
   const output=await vscode.window.showInputBox({title:'New isolated history directory',
    prompt:'Enter a new absolute path in a private parent directory. Existing history will remain unchanged.',
    validateInput:value=>path.isAbsolute(value)&&path.resolve(value)===value?undefined:'Enter a canonical absolute path.'});
   if(!output||!current())return;
   const bytes=await readBundleFile(selected[0].fsPath);
   const preview=await previewHistoryArchiveImport(bytes,access,history.workspaceId,output,history.storageDirectory);
   if(!current())return;
   const document=await vscode.workspace.openTextDocument({language:'json',content:JSON.stringify(preview,null,2)});
   if(!current())return;await vscode.window.showTextDocument(document,{preview:true});
   const accepted=await vscode.window.showWarningMessage('Stage the displayed file history in a new isolated directory?',
    {modal:true},'Stage history');
   if(accepted!=='Stage history'||!current())return;
   await vscode.window.withProgress({location:vscode.ProgressLocation.Notification,title:'Staging file history',cancellable:true},
    async(_progress,token)=>importHistoryArchive(bytes,access,history.workspaceId,output,history.storageDirectory,
     preview.confirmation,()=>token.isCancellationRequested||!current()));
   if(current())void vscode.window.showInformationMessage('File history staged in a new directory. The active history is unchanged.');
  }
 }catch(error){
  if(current())void vscode.window.showErrorMessage('File-history archive operation stopped. Check history completeness, exclusions, destination and the extension log.');
  console.error('Parallax file-history archive operation stopped',error);
 }finally{historyArchiveBusy=false;}
}
async function manageBugBundle(mode:'export'|'import'):Promise<void>{
 const history=store,sessionId=viewedSessionId;
 if(!history||workspaceTransitioning||!vscode.workspace.isTrusted||mode==='export'&&!sessionId){
  void vscode.window.showInformationMessage('Open a trusted Parallax workspace and select a history session first.');return;
 }
 const access=historicalAccessPolicy(),current=()=>store===history&&historicalAccessMatches(access)&&vscode.workspace.isTrusted&&
  !shuttingDown&&!deactivated&&(mode==='import'||viewedSessionId===sessionId);
 try{
  if(mode==='export'){
   const events=await bundleCandidates(history,sessionId!,access.patterns,access.rootPrefixes,()=>!current(),access.singleRoot);
   if(!current())return;
   if(!events.length){void vscode.window.showInformationMessage('No eligible recorded files are available for export. Provenance requires the original history within the first 5,000 events.');return;}
   const picked=await vscode.window.showQuickPick(events.map(event=>({label:event.path!,description:`#${event.sequence} · ${event.kind}`,event})),
    {title:'Select recorded files to include',placeHolder:'Up to 100 visible files from the first 5,000 events.',canPickMany:true});
   if(!picked?.length||!current())return;
   const evidenceChoice=await vscode.window.showQuickPick(['Files only','Add verification or reproduction instructions','Add linked task observations','Add verification, tasks and instructions'],
    {title:'Choose bundle evidence',placeHolder:'Additional evidence is included only when selected.'});
   if(!evidenceChoice||!current())return;
   let evidence:{verificationRunIds?:string[];taskRunIds?:string[];instructions?:string[]}|undefined;
   if(evidenceChoice==='Add verification or reproduction instructions'||evidenceChoice==='Add verification, tasks and instructions'){
    const runs=await new VerificationStore(path.join(history.storageDirectory,'verification'),history.workspaceId).runs();
    if(!current())return;
    const selectedRuns=await vscode.window.showQuickPick(runs.slice(0,100).map(run=>({
     label:run.profileId,description:`${run.result} · ${new Date(run.startedAt).toLocaleString()}`,id:run.runId
    })),{title:'Select up to 20 verification observations',canPickMany:true,placeHolder:'Leave empty to include no verification observations.'});
    if(!selectedRuns||selectedRuns.length>20||!current())return;
    const instruction=await vscode.window.showInputBox({title:'Optional reproduction instruction',
     prompt:'Enter a short, non-sensitive instruction or leave empty.',validateInput:value=>
      value.length>500||/[\u0000-\u001f\u007f`$<>|;&/\\\\]/.test(value)?'Use plain text without paths or shell characters.':undefined});
    if(instruction===undefined||!current())return;
    evidence={verificationRunIds:selectedRuns.map(run=>run.id),instructions:instruction.trim()?[instruction.trim()]:[]};
   }
   if(evidenceChoice==='Add linked task observations'||evidenceChoice==='Add verification, tasks and instructions'){
    const tasks=await new TaskActivityStore(path.join(history.storageDirectory,'black-box'),history.workspaceId).runs();
    if(!current())return;
    const selected=await vscode.window.showQuickPick(tasks.filter(run=>run.sessionId===sessionId&&run.endedAt!==undefined&&run.outcome!=='incomplete')
     .slice(0,100).map(run=>({label:run.taskCategory,description:`${run.outcome} · ${new Date(run.startedAt).toLocaleString()}`,id:run.runId})),
     {title:'Select up to 20 linked task observations',canPickMany:true});
    if(!selected||selected.length>20||!current())return;
    evidence={...evidence,taskRunIds:selected.map(run=>run.id)};
   }
   const output=await vscode.window.showSaveDialog({title:'Choose a new reproduction bundle file',filters:{'JSON bundle':['json']},saveLabel:'Choose bundle destination'});
   if(!output||output.scheme!=='file'||!current())return;
   const config={directory:history.storageDirectory,workspaceId:history.workspaceId,patterns:access.patterns,rootPrefixes:access.rootPrefixes,singleRoot:access.singleRoot};
   const reader=new LocalInspection(config);
   try{
    const bundle=await prepareBundle(reader,config,picked.map(({event})=>({sessionId:sessionId!,sequence:event.sequence,path:event.path!})),evidence);
    if(!current())return;
    const document=await vscode.workspace.openTextDocument({language:'plaintext',content:[
     'Reproduction bundle preview',`Destination: ${output.fsPath}`,`SHA-256: ${bundle.summary.digest}`,
     `Contents: ${bundle.summary.totalBytes} bytes of selected historical source.`,
     ...bundle.summary.entries.map(entry=>`${entry.path} · #${entry.sequence} · ${entry.byteLength} bytes`),
     ...(bundle.summary.verification??[]).map(run=>`Verification · ${run.profileId} · ${run.result} · ${run.status}`),
     ...(bundle.summary.tasks??[]).map(run=>`Task · ${run.runId} · ${run.category} · ${run.outcome} · session ${run.sessionId} · ${new Date(run.startedAt).toISOString()} – ${new Date(run.endedAt).toISOString()}`),
     ...(bundle.summary.instructions??[]).map(line=>`Instruction · ${line}`),
     'Review the source selection before exporting. The bundle is never uploaded.',
    ].join('\n')});
    if(!current())return;await vscode.window.showTextDocument(document,{preview:true});
    const accepted=await vscode.window.showWarningMessage('Export the displayed historical files to this new local bundle?',{modal:true},'Export bundle');
    if(accepted!=='Export bundle'||!current())return;
    await writeNewBundle(output.fsPath,bundle.bytes,bundle.summary.digest,history.storageDirectory);
    if(current()){
     const action=await vscode.window.showInformationMessage('Reproduction bundle exported locally.','Open issue draft');
     if(action==='Open issue draft'&&current()){
      const doc=await vscode.workspace.openTextDocument({language:'markdown',content:renderReproductionReport(bundle.summary)});
      if(current())await vscode.window.showTextDocument(doc,{preview:true});
     }
    }
   }finally{reader.dispose();}
   return;
  }
  const selected=await vscode.window.showOpenDialog({title:'Select a reproduction bundle',canSelectMany:false,canSelectFolders:false,filters:{'JSON bundle':['json']}});
  if(!selected?.[0]||selected[0].scheme!=='file'||!current())return;
  const output=await vscode.window.showInputBox({title:'New workspace destination',prompt:'Enter an absolute path to a new directory in a private parent folder.',
   validateInput:value=>path.isAbsolute(value)&&path.resolve(value)===value?undefined:'Enter a canonical absolute path without a trailing separator.'});
  if(!output||!current())return;
  const bytes=await readBundleFile(selected[0].fsPath),preview=await previewBundleWorkspace(bytes,access,output,history.storageDirectory);
  if(!current())return;
  const document=await vscode.workspace.openTextDocument({language:'plaintext',content:[
   'Reproduction workspace preview',`New directory: ${output}`,`Bundle SHA-256: ${preview.digest}`,
   ...preview.entries.map(entry=>`${entry.path} · ${entry.byteLength} bytes`),...preview.limitations,
   'Existing workspaces and recorded history will remain unchanged.',
  ].join('\n')});
  if(!current())return;await vscode.window.showTextDocument(document,{preview:true});
  const accepted=await vscode.window.showWarningMessage('Create the displayed new workspace from this bundle?',{modal:true},'Create workspace');
  if(accepted!=='Create workspace'||!current())return;
  await createBundleWorkspace(bytes,access,output,history.storageDirectory,preview.confirmation);
  if(current())void vscode.window.showInformationMessage('Reproduction workspace created. Open the new folder in VS Code to inspect it.');
 }catch{if(current())void vscode.window.showWarningMessage('Reproduction bundle operation stopped. Check the selection and destination. A partially created directory may require inspection.');}
}
async function manualTaskCheckpoint(label:string,history:HistoryStore,sessionId:string):Promise<ManualTaskPoint>{
 const current=()=>store===history&&session?.id===sessionId&&recording&&!stopping&&!workspaceTransitioning&&!isolatedPreviewWorkspace;
 await flushPending();
 return schedule(async()=>{
  if(!current())throw new Error('Recording session changed');
  if(label==='Before manual agent task'&&seq>5000)throw new Error('Manual task comparison requires a start within the first 5,000 events');
  const sequence=seq;await writeSnapshot(sessionId,sequence);
  if(!current())throw new Error('Recording session changed');
  const checkpoint=await history.checkpoint(sessionId,label,sequence);
  await record({kind:'checkpoint',name:label,metadata:{checkpointId:checkpoint.id}});checkpointActivity.checkpoint();
  return {sessionId,sequence,checkpointId:checkpoint.id};
 });
}
async function manageManualAgentTask(mode:'start'|'review'):Promise<void>{
 const history=store;
 if(!history||workspaceTransitioning){void vscode.window.showInformationMessage('Open a ready Parallax workspace first.');return;}
 const current=()=>store===history&&!workspaceTransitioning&&!shuttingDown&&!deactivated;
 const tasks=new ManualAgentTaskStore(history.storageDirectory,history.workspaceId);
 const canRecord=()=>current()&&recording&&!stopping&&!isolatedPreviewWorkspace&&!!session;
 try{
  if(mode==='start'){
   if(!canRecord()){void vscode.window.showInformationMessage('Start recording before starting a manual agent task.');return;}
   if(seq>5000){void vscode.window.showWarningMessage('Manual task comparison currently requires a start within the first 5,000 events of a recording session. Start a new recording session to use it.');return;}
   const agent=await vscode.window.showInputBox({title:'Manual agent task',prompt:'Agent or tool name. This label is stored locally.',
    validateInput:v=>validManualTaskLabel(v,64)?undefined:'Enter a short name without credentials or control characters.'});
   if(!agent||!canRecord())return;
   const description=await vscode.window.showInputBox({title:'Manual agent task',prompt:'Short task description. Avoid prompts and sensitive information.',
    validateInput:v=>validManualTaskLabel(v,256)?undefined:'Enter a short description without credentials or control characters.'});
   if(!description||!canRecord())return;
   const accepted=await vscode.window.showInformationMessage('Start this locally recorded manual task?',{modal:true,detail:`${agent} · ${description}\nA checkpoint will be created.`},'Start task');
   if(accepted!=='Start task'||!canRecord())return;
   const point=await manualTaskCheckpoint('Before manual agent task',history,session!.id);
   if(!current())return;
   await tasks.start(agent,description,point);
   if(current())void vscode.window.showInformationMessage('Manual agent task started.');
   return;
  }
  const rows=await tasks.list();if(!current())return;
  if(!rows.length){void vscode.window.showInformationMessage('No manual agent tasks have been recorded.');return;}
  const picked=await vscode.window.showQuickPick(rows.map(row=>({label:row.task.description,
   description:`${row.task.agent} · ${row.end?.outcome??'open'}`,detail:new Date(row.task.startedAt).toLocaleString(),row})),
   {title:'Manual agent tasks',matchOnDescription:true});
  if(!picked||!current())return;
  const {task,end}=picked.row;
  const validatePoint=async(point:ManualTaskPoint)=>{const checkpoint=await history.getCheckpoint(point.checkpointId);
   if(!checkpoint||checkpoint.sessionId!==point.sessionId||checkpoint.sequence!==point.sequence)throw new Error('Task checkpoint is unavailable');};
  await validatePoint(task.start);if(!current())return;
  if(!end){
   if(!canRecord()){void vscode.window.showInformationMessage('Start recording to finish this manual task.');return;}
   const choice=await vscode.window.showQuickPick(['completed','failed','interrupted'],{title:'Report the task outcome'});
   const outcome=(['completed','failed','interrupted'] as const).find(value=>value===choice);
   if(!outcome||!canRecord())return;
   const accepted=await vscode.window.showInformationMessage('Finish this manual task?',{modal:true,detail:'An end checkpoint will be created and the selected outcome recorded.'},'Finish task');
   if(accepted!=='Finish task'||!canRecord())return;
   const point=await manualTaskCheckpoint('After manual agent task',history,session!.id);
   if(!current())return;
   await tasks.finish(task.id,outcome,point);
   if(current()){
    if(point.sequence>5000)void vscode.window.showWarningMessage('Task outcome recorded. Comparison is unavailable because the end exceeds the 5,000-event history limit.');
    else void vscode.window.showInformationMessage('Manual agent task finished.');
   }
   return;
  }
  await validatePoint(end.end);
  if(task.start.sequence>5000||end.end.sequence>5000){void vscode.window.showWarningMessage('This task exceeds the 5,000-event history limit for comparison. Its reported outcome remains available.');return;}
  const policy=historicalAccessPolicy(),comparison=await compareHistoricalStates(history,task.start,end.end,policy,()=>!current()||!historicalAccessMatches(policy));
  if(!current()||!historicalAccessMatches(policy))return;
  const c=comparison.counts,document=await vscode.workspace.openTextDocument({language:'plaintext',content:[
   `${task.agent} · ${task.description}`,`User-reported outcome: ${end.outcome}`,
   `Start: ${task.start.sessionId} #${task.start.sequence}`,`End: ${end.end.sessionId} #${end.end.sequence}`,
   `Added ${c.added} · Modified ${c.modified} · Removed ${c.removed}`,
   'Changes between checkpoints are observations. Agent authorship is unconfirmed.',
   ...(comparison.omitted||comparison.truncated?['Some changes are unavailable or omitted.']:[]),
   '',...comparison.changes.map(change=>`${change.kind} · ${change.path}`),
  ].join('\n')});
  if(current()&&historicalAccessMatches(policy))await vscode.window.showTextDocument(document,{preview:true});
 }catch(error){if(current())void vscode.window.showWarningMessage(error instanceof Error&&error.message.startsWith('Manual task comparison requires')?
  error.message:'Manual task operation stopped. Check recording and checkpoint availability.');}
}
async function showDevelopmentKnowledge(project=false):Promise<void>{
 const history=store,sessionId=viewedSessionId;
 if(!history||!project&&!sessionId||workspaceTransitioning){void vscode.window.showInformationMessage('Select a recorded history session first.');return;}
 const access=historicalAccessPolicy(),current=()=>store===history&&(project||viewedSessionId===sessionId)&&
  historicalAccessMatches(access)&&!shuttingDown&&!deactivated;
 try{
  const verification=new VerificationStore(path.join(history.storageDirectory,'verification'),history.workspaceId);
  const knowledge=await vscode.window.withProgress({location:vscode.ProgressLocation.Window,title:'Reviewing recorded development knowledge',cancellable:true},
   async(_progress,token)=>project?deriveProjectKnowledge(history,verification,access.patterns,access.rootPrefixes,()=>token.isCancellationRequested||!current(),access.singleRoot):
    deriveDevelopmentKnowledge(history,verification,sessionId!,access.patterns,access.rootPrefixes,()=>token.isCancellationRequested||!current(),undefined,access.singleRoot));
  if(!current())return;
  if(!knowledge.observations.length){void vscode.window.showInformationMessage('No available evidence-backed observations for this session.');return;}
  const picks=await pickCurrentHistoryItems(knowledge.observations.map(item=>({label:item.text,
   description:memoryEvidenceLabel(item.evidence),detail:`${item.kind} · ${new Date(item.timestamp).toLocaleString()}`,item})),
   {title:project?'Project knowledge':'Automatic development summary',placeHolder:knowledge.incomplete?'Coverage is limited. Select an observation to save as a note.':'Select an observation to save as a note.',matchOnDescription:true},current);
  const selected=picks?.[0];if(!selected||!current())return;
  const category=selected.item.kind==='verification'?'failure':selected.item.kind==='checkpoint'?'checkpoint':'note';
  const actualCategory=selected.item.kind==='verification'&&!selected.item.text.includes(': failed.')?'note':category;
  const accepted=await vscode.window.showInformationMessage('Save this factual observation to Development Memory?',{modal:true,detail:selected.item.text},'Save note');
  if(accepted!=='Save note'||!current())return;
  const resolve=memoryEvidenceResolver(history,access,false);
  await new DevelopmentMemoryStore(history.storageDirectory,history.workspaceId).add(selected.item.text,selected.item.evidence,
   async e=>current()&&await resolve(e)&&current(),actualCategory);
  if(current())void vscode.window.showInformationMessage('Development note saved locally.');
 }catch{if(current())void vscode.window.showWarningMessage('Development summary unavailable. Check local history and retry.');}
}
async function addDevelopmentNote():Promise<void>{
 await sessionReady;const currentStore=store;
 if(!currentStore||workspaceTransitioning){void vscode.window.showInformationMessage('Open a ready Parallax workspace first.');return;}
 try{
  const selectedSessionId=viewedSessionId??session?.id;
  const access=historicalAccessPolicy(),current=():boolean=>store===currentStore&&(viewedSessionId??session?.id)===selectedSessionId&&!shuttingDown&&!deactivated&&historicalAccessMatches(access);
  const category=await vscode.window.showQuickPick([...MEMORY_CATEGORIES],{title:'Choose a development memory category'});
  const selectedCategory=MEMORY_CATEGORIES.find(item=>item===category);
  if(!selectedCategory||!current())return;
  const mode=await vscode.window.showQuickPick(['History event','Historical file version','Checkpoint','Verification run','Observed task run','Observed terminal run','Debug boundary','Causal experiment report'],{title:'Choose evidence for a development note'});
  if(!mode||!current())return;
  let evidence:MemoryEvidence|undefined;
  if(mode==='History event'||mode==='Historical file version'||mode==='Checkpoint'){
   const sessionId=selectedSessionId;if(!sessionId){void vscode.window.showInformationMessage('Select a history session first.');return;}
   const visible=createHistoricalPathVisibility(access.patterns,access.rootPrefixes);
   const page=await currentStore.eventPage(sessionId,Number.MAX_SAFE_INTEGER,100);
   const checkpoints=mode==='Checkpoint'?(await currentStore.checkpointsPage(100)).items:[];
   const events=page.filter(event=>mode==='Checkpoint'?event.kind==='checkpoint':
    !!event.path&&visible(event.path)&&(!event.oldPath||visible(event.oldPath))&&
    (mode==='Historical file version'?['create','modify','save'].includes(event.kind)&&!!event.contentHash:
     ['create','modify','delete','rename','save'].includes(event.kind)));
   if(!current())return;
   const permitted=await visibleMemoryEventKeys(currentStore,events.map(event=>({kind:'event',sessionId,sequence:event.sequence,eventId:event.id})),
    access.patterns,access.rootPrefixes,()=>!current(),access.singleRoot);
   if(!current())return;
   const choices=events.filter(event=>permitted.has(memoryEventKey({kind:'event',sessionId,sequence:event.sequence,eventId:event.id})))
    .flatMap(event=>{
     const matches=checkpoints.filter(cp=>cp.sessionId===sessionId&&cp.name===event.name&&cp.sequence<event.sequence&&
      (event.metadata?.checkpointId?cp.id===event.metadata.checkpointId:cp.sequence+1===event.sequence));
     const checkpoint=matches.length===1?matches[0]:undefined;
     if(mode==='Checkpoint'&&!checkpoint)return [];
     return [{label:checkpoint?.name??event.path??'History event',description:`#${event.sequence} · ${event.kind}`,event,checkpoint}];
    });
   const picks=await pickCurrentHistoryItems(choices,{title:'Select recent visible evidence',placeHolder:mode},current);
   const picked=picks?.[0];
   if(picked){
    evidence={kind:'event',sessionId,sequence:picked.event.sequence,eventId:picked.event.id,
     ...(mode==='Historical file version'&&picked.event.path&&picked.event.contentHash?{file:{path:picked.event.path,contentHash:picked.event.contentHash}}:{}),
     ...(mode==='Checkpoint'&&picked.checkpoint?{checkpointId:picked.checkpoint.id}:{})};
    if(!await memoryEvidenceResolver(currentStore,access,false)(evidence)||!current())return;
   }
  }else if(mode==='Observed task run'){
   const sessionId=selectedSessionId;if(!sessionId){void vscode.window.showInformationMessage('Select a history session first.');return;}
   const runs=(await workspaceMemoryTaskRuns(currentStore)).filter(run=>run.sessionId===sessionId).slice(0,100);
   if(!current())return;
   const picked=await vscode.window.showQuickPick(runs.map(run=>({label:`${run.taskCategory} · ${run.outcome}`,description:new Date(run.startedAt).toLocaleString(),runId:run.runId})),{title:'Select a completed observed task'});
   if(picked)evidence={kind:'task',sessionId,runId:picked.runId};
  }else if(mode==='Observed terminal run'||mode==='Debug boundary'){
   const sessionId=selectedSessionId;if(!sessionId){void vscode.window.showInformationMessage('Select a history session first.');return;}
   if(mode==='Observed terminal run'){
    const runs=(await workspaceMemoryTerminalRuns(currentStore)).filter(run=>run.sessionId===sessionId).slice(0,100);
    if(!current())return;
    const picked=await vscode.window.showQuickPick(runs.map(run=>({label:run.outcome,description:new Date(run.startedAt).toLocaleString(),runId:run.runId})),{title:'Select a completed terminal observation'});
    if(picked)evidence={kind:'terminal',sessionId,runId:picked.runId};
   }else{
    const rows=(await workspaceMemoryDebugObservations(currentStore)).filter(row=>row.sessionId===sessionId).reverse().slice(0,100);
    if(!current())return;
    const picked=await vscode.window.showQuickPick(rows.map(row=>({label:`Debug ${row.phase}`,description:new Date(row.observedAt).toLocaleString(),row})),{title:'Select a debug boundary'});
    if(picked)evidence={kind:'debug',sessionId,runId:picked.row.runId,observationId:picked.row.observationId};
   }
  }else if(mode==='Causal experiment report'){
   const reports=(await new CausalResultStore(currentStore.storageDirectory,currentStore.workspaceId).list()).reports
    .filter(report=>(!selectedSessionId||report.sessionId===selectedSessionId)&&visibleMemoryCausalReport(report,access.patterns,access.rootPrefixes,access.singleRoot));
   if(!current())return;
   const picked=await vscode.window.showQuickPick(reports.map(report=>({label:report.result.status,
    description:new Date(report.createdAt).toLocaleString(),reportId:report.id})),{title:'Select a saved causal experiment report'});
   if(picked)evidence={kind:'causal',reportId:picked.reportId};
  }else{
   const runs=await new VerificationStore(path.join(currentStore.storageDirectory,'verification'),currentStore.workspaceId).runs();
   if(!current())return;
   const picked=await vscode.window.showQuickPick(runs.sort((a,b)=>b.startedAt-a.startedAt).slice(0,100)
    .map(run=>({label:run.profileId,description:`${run.result} · ${new Date(run.startedAt).toLocaleString()}`,runId:run.runId})),
    {title:'Select a verification run'});
   if(picked)evidence={kind:'verification',runId:picked.runId};
  }
  if(!evidence||!current())return;
  const text=await vscode.window.showInputBox({title:'Add Development Note',prompt:'Write a local note linked to the selected evidence (up to 1,000 characters).',
   validateInput:value=>!value.trim()?'Enter a note':value.length>1000?'Use at most 1,000 characters':containsLikelySecret(value)?'Likely credential values cannot be saved':undefined});
  if(text===undefined||!current())return;
  let decision:{rationale:string;alternatives:string;consequences:string}|undefined;
  if(selectedCategory==='decision'){
   const readDetail=async(title:string,prompt:string,required:boolean)=>vscode.window.showInputBox({title,prompt,
    validateInput:value=>required&&!value.trim()?'Enter a value':value.length>1000?'Use at most 1,000 characters':
     containsLikelySecret(value)?'Likely credential values cannot be saved':undefined});
   const rationale=await readDetail('Decision rationale','Why was this decision made?',true);if(rationale===undefined||!current())return;
   const alternatives=await readDetail('Decision alternatives','Record alternatives considered, if any.',false);if(alternatives===undefined||!current())return;
   const consequences=await readDetail('Decision consequences','Record expected consequences or trade-offs.',true);if(consequences===undefined||!current())return;
   decision={rationale:rationale.trim(),alternatives:alternatives.trim(),consequences:consequences.trim()};
   const accepted=await vscode.window.showInformationMessage('Save this decision locally?',{modal:true,
    detail:`${text}\n\nRationale: ${decision.rationale}\nAlternatives: ${decision.alternatives||'None recorded'}\nConsequences: ${decision.consequences}`},'Save decision');
   if(accepted!=='Save decision'||!current())return;
  }
  const resolver=memoryEvidenceResolver(currentStore,access,false);
  await new DevelopmentMemoryStore(currentStore.storageDirectory,currentStore.workspaceId).add(text,evidence,async e=>current()&&await resolver(e)&&current(),selectedCategory,decision);
  void vscode.window.showInformationMessage('Development note saved locally.');
 }catch{if(!shuttingDown&&!deactivated)void vscode.window.showErrorMessage('Could not save the development note. Check local evidence and memory storage.');}
}
async function showDevelopmentNotes():Promise<void>{
 await sessionReady;const currentStore=store;
 if(!currentStore||workspaceTransitioning){void vscode.window.showInformationMessage('Open a ready Parallax workspace first.');return;}
 try{
  const access=historicalAccessPolicy(),current=():boolean=>store===currentStore&&!shuttingDown&&!deactivated&&historicalAccessMatches(access);
  const memory=new DevelopmentMemoryStore(currentStore.storageDirectory,currentStore.workspaceId),page=await memory.list();
  const query=await vscode.window.showInputBox({title:'Search Development Memory',prompt:'Enter text to filter notes, or leave blank to browse all notes.',value:'',validateInput:value=>value.length>256?'Use at most 256 characters':undefined});
  if(query===undefined||!current())return;
  const permitted=await visibleMemoryEventKeys(currentStore,page.notes.map(n=>n.evidence),access.patterns,access.rootPrefixes,()=>!current(),access.singleRoot);
  const resolve=memoryEvidenceResolver(currentStore,access,true,permitted);
  if(query.trim()){
   const visibleNotes=[];
   for(const note of page.notes){if(!current())return;if(await resolve(note.evidence))visibleNotes.push(note);}
   page.notes=searchMemoryNotes(visibleNotes,query);
  }
  if(!page.notes.length){void vscode.window.showInformationMessage(page.unavailable?'Development notes are unavailable or corrupt.':'No development notes in this workspace.');return;}
  type NoteItem=vscode.QuickPickItem&{note?:typeof page.notes[number];live?:boolean;offset?:number};
  let offset=0,picked:NoteItem|undefined;
  while(!picked?.note){
   const items:NoteItem[]=[];
   for(const note of page.notes.slice(offset,offset+100)){
    if(!current())return;
    const live=await resolve(note.evidence);
    items.push({label:live?note.text.replace(/\s+/g,' '):`Unavailable note · ${note.id.slice(0,8)}`,
     description:live?`${note.category??'note'} · ${memoryEvidenceLabel(note.evidence)}`:'Stale or excluded evidence',note,live});
   }
   if(offset>0)items.push({label:'Previous page',offset:Math.max(0,offset-100),alwaysShow:true});
   if(offset+100<page.notes.length)items.push({label:'Next page',offset:offset+100,alwaysShow:true});
   if(!current())return;
   const picks=await pickCurrentHistoryItems(items,{title:`Development Notes · ${offset+1}–${Math.min(offset+100,page.notes.length)} of ${page.notes.length}${page.unavailable?' · some records unavailable':''}`,placeHolder:'Select a note',matchOnDescription:true},current);
   picked=picks?.[0];
   if(!picked)return;
   if(picked.offset!==undefined){offset=picked.offset;picked=undefined;}
  }
  if(!picked||!current())return;
   const actions=picked.live?(picked.note.decision?['View decision','Open evidence','Delete note']:['Open evidence','Delete note']):['Delete note'];
  const action=await vscode.window.showQuickPick(actions,{title:'Development note action'});
  if(!action||!current())return;
  if(action==='Delete note'){
   const confirm=await vscode.window.showWarningMessage('Delete this local development note? Its source history is unchanged.',{modal:true},'Delete note');
   if(confirm==='Delete note'&&current()){await memory.remove(picked.note.id);void vscode.window.showInformationMessage('Development note deleted.');}
   }else if(action==='View decision'&&picked.note.decision){
    if(!await memoryEvidenceResolver(currentStore,access,false)(picked.note.evidence)||!current())return;
    const d=picked.note.decision;await vscode.window.showInformationMessage(picked.note.text,{modal:true,
     detail:`Rationale: ${d.rationale}\nAlternatives: ${d.alternatives||'None recorded'}\nConsequences: ${d.consequences}`});
   }else if(await memoryEvidenceResolver(currentStore,access,false)(picked.note.evidence)&&current()){
   if(picked.note.evidence.kind==='event'){
    const file=picked.note.evidence.file;
    if(file){
     const uri=vscode.Uri.from({scheme:'parallax-history',path:`/${picked.note.evidence.sequence}/${path.posix.basename(file.path)}`,
      query:JSON.stringify({sessionId:picked.note.evidence.sessionId,sequence:picked.note.evidence.sequence,path:file.path})});
     const document=await vscode.workspace.openTextDocument(uri);if(current())await vscode.window.showTextDocument(document,{preview:true});
     return;
    }
    await vscode.commands.executeCommand('parallax.timeline.focus');
    if(!current()||!await memoryEvidenceResolver(currentStore,access,false)(picked.note.evidence)||!current())return;
    await provider?.focusSearchResult(picked.note.evidence.sessionId,picked.note.evidence.sequence,true);
   }else if(picked.note.evidence.kind==='causal'){
    const report=await new CausalResultStore(currentStore.storageDirectory,currentStore.workspaceId).get(picked.note.evidence.reportId);
    if(report&&current()&&visibleMemoryCausalReport(report,access.patterns,access.rootPrefixes,access.singleRoot))await showCausalReportDocument(report,current);
   }else if(picked.note.evidence.kind==='task'){
    const evidence=picked.note.evidence,run=(await workspaceMemoryTaskRuns(currentStore)).find(item=>item.runId===evidence.runId&&item.sessionId===evidence.sessionId);
    if(run&&current())await vscode.window.showInformationMessage(`Observed task: ${run.taskCategory} · ${run.outcome}`,{modal:true,
     detail:`Run ${run.runId}\nSession ${run.sessionId}\nStarted ${new Date(run.startedAt).toLocaleString()}\nDuration ${run.durationMs} ms`});
   }else if(picked.note.evidence.kind==='terminal'){
    const e=picked.note.evidence,run=(await workspaceMemoryTerminalRuns(currentStore)).find(row=>row.runId===e.runId&&row.sessionId===e.sessionId);
    if(run&&current())await vscode.window.showInformationMessage(`Observed terminal run: ${run.outcome}`,{modal:true,
     detail:`Run ${run.runId}\nSession ${run.sessionId}\nStarted ${new Date(run.startedAt).toLocaleString()}${run.exitCode===undefined?'':`\nExit ${run.exitCode}`}`});
   }else if(picked.note.evidence.kind==='debug'){
    const e=picked.note.evidence,row=(await workspaceMemoryDebugObservations(currentStore)).find(item=>item.runId===e.runId&&item.sessionId===e.sessionId&&item.observationId===e.observationId);
    if(row&&current())await vscode.window.showInformationMessage(`Observed debug ${row.phase}`,{modal:true,
     detail:`Run ${row.runId}\nSession ${row.sessionId}\nObserved ${new Date(row.observedAt).toLocaleString()}`});
   }else if(activeContext)await showVerificationHistory(activeContext,picked.note.evidence.runId);
  }
 }catch{if(!shuttingDown&&!deactivated)void vscode.window.showErrorMessage('Could not read development notes. Check local memory storage.');}
}
async function exportOrPruneDevelopmentMemory(action:'export'|'prune'):Promise<void>{
 await sessionReady;const history=store;
 if(!history||workspaceTransitioning)return;
 try{
  const access=historicalAccessPolicy(),current=()=>store===history&&historicalAccessMatches(access)&&!shuttingDown&&!deactivated&&!workspaceTransitioning;
  const memory=new DevelopmentMemoryStore(history.storageDirectory,history.workspaceId),page=await memory.list();
  if(!current())return;
  if(action==='export'){
   const accepted=await vscode.window.showWarningMessage('Prepare a JSON document containing local note text and evidence identifiers? Only notes with available, visible evidence are included.',{modal:true},'Prepare export');
   if(accepted!=='Prepare export'||!current())return;
   const result=await vscode.window.withProgress({location:vscode.ProgressLocation.Window,title:'Preparing development memory export',cancellable:true},
    async(_progress,token)=>{
     const cancelled=()=>token.isCancellationRequested||!current();
     const permitted=await visibleMemoryEventKeys(history,page.notes.map(n=>n.evidence),access.patterns,access.rootPrefixes,cancelled,access.singleRoot);
     return exportMemoryNotes(page.notes,memoryEvidenceResolver(history,access,true,permitted),cancelled);
    });
   if(!current())return;
   const document=await vscode.workspace.openTextDocument({language:'json',content:JSON.stringify({...result,omitted:result.omitted+page.unavailable},null,2)});
   if(current())await vscode.window.showTextDocument(document,{preview:false});
   return;
  }
  if(!page.notes.length){void vscode.window.showInformationMessage('No local notes are available to prune.');return;}
  const permitted=await visibleMemoryEventKeys(history,page.notes.map(n=>n.evidence),access.patterns,access.rootPrefixes,()=>!current(),access.singleRoot);
  const resolve=memoryEvidenceResolver(history,access,true,permitted),choices=[];
  for(const note of page.notes){
   if(!current())return;
   const live=await resolve(note.evidence);
   choices.push({label:live?note.text.replace(/\s+/g,' '):`Unavailable note · ${note.id.slice(0,8)}`,
    description:live?`${note.category??'note'} · ${new Date(note.createdAt).toLocaleDateString()}`:'Stale or excluded evidence',note});
  }
  if(!current())return;
  const selected=await vscode.window.showQuickPick(choices,{title:'Select development notes to delete',canPickMany:true,matchOnDescription:true});
  if(!selected?.length||!current())return;
  const accepted=await vscode.window.showWarningMessage(`Delete ${selected.length} selected local notes? Recorded history and verification evidence will remain unchanged.`,{modal:true},'Delete selected notes');
  if(accepted!=='Delete selected notes'||!current())return;
  let removed=0;
  try{for(const item of selected){if(!current())break;await memory.remove(item.note.id);removed++;}}
  finally{void vscode.window.showInformationMessage(`Deleted ${removed} of ${selected.length} selected notes.`);}
 }catch{if(!shuttingDown&&!deactivated)void vscode.window.showWarningMessage('Development memory operation stopped. Check local storage and retry.');}
}
function riskAnalysisPolicy():ReturnType<typeof normalizeRiskAnalysisPolicy>{
 const settings=vscode.workspace.getConfiguration('parallax.riskSignals');
 return normalizeRiskAnalysisPolicy({massDeletionThreshold:settings.get<unknown>('massDeletionThreshold'),largeChangeThreshold:settings.get<unknown>('largeChangeThreshold'),severities:{'mass-deletion':settings.get<unknown>('massDeletionSeverity'),'large-change-set':settings.get<unknown>('largeChangeSeverity'),'test-removal':settings.get<unknown>('testRemovalSeverity'),'dependency-manifest-change':settings.get<unknown>('dependencyChangeSeverity'),'dependency-policy':settings.get<unknown>('dependencyPolicySeverity'),'security-sensitive-path-change':settings.get<unknown>('securityConfigSeverity'),'migration-path-change':settings.get<unknown>('migrationPathSeverity'),'migration-destructive-sql':settings.get<unknown>('migrationSqlSeverity'),'secret-exposure':settings.get<unknown>('secretExposureSeverity')}});
}
function activeRiskExclusionPatterns():string[]{
 const configured=vscode.workspace.getConfiguration('parallax').get<unknown>('excludePatterns',[]);
 return Array.isArray(configured)?configured.filter((item):item is string=>typeof item==='string'):[];
}
function historicalAccessPolicy():{patterns:string[];rootPrefixes:string[];singleRoot:boolean;signature:string}{
 const roots=vscode.workspace.workspaceFolders??[],patterns=activeRiskExclusionPatterns();
 if(!roots.length||workspaceTransitioning)throw new Error('Historical content is unavailable for this workspace');
 const rootPrefixes=roots.length>1?roots.map(root=>hashContent(root.uri.toString()).slice(0,12)).sort():[];
 return{patterns,rootPrefixes,singleRoot:roots.length===1,signature:JSON.stringify([workspaceRootSignature(roots),patterns])};
}
function historicalAccessMatches(policy:ReturnType<typeof historicalAccessPolicy>):boolean{
 try{return historicalAccessPolicy().signature===policy.signature;}catch{return false;}
}
async function auditHistoricalPrivacyCommand():Promise<void>{
 await sessionReady;
 const currentStore=store,roots=vscode.workspace.workspaceFolders??[],generation=workspaceGeneration;
 if(!currentStore||!roots.length||workspaceTransitioning||vscode.env.remoteName||roots.some(root=>root.uri.scheme!=='file')){
  void vscode.window.showInformationMessage('Open a ready local Parallax workspace to audit historical privacy.');return;
 }
 try{
  const access=historicalAccessPolicy();
  const current=()=>!shuttingDown&&!deactivated&&!workspaceTransitioning&&store===currentStore&&
   workspaceGeneration===generation&&historicalAccessMatches(access);
  const choice=await vscode.window.showWarningMessage(
   'Audit visible event-linked historical text for likely credentials?',
   {modal:true,detail:'This local read-only scan uses current exclusions and is limited to 100 sessions, 2,000 events, 500 blobs and 32 MiB. Baseline-only content is excluded. Detection is heuristic. Only counts are shown.'},'Audit history');
  if(choice!=='Audit history'||!current())return;
  const result=await vscode.window.withProgress({location:vscode.ProgressLocation.Notification,title:'Auditing historical privacy',cancellable:true},
   async(progress,token)=>auditHistoricalPrivacy(currentStore,{patterns:access.patterns,rootPrefixes:access.rootPrefixes,singleRoot:access.singleRoot,
    isCancelled:()=>token.isCancellationRequested||!current(),
    onProgress:counts=>progress.report({message:`${counts.sessions} sessions · ${counts.events} events · ${counts.blobs} blobs`})}));
  if(!current())return;
  const coverage=result.incomplete?'Coverage incomplete.':'Bounded scope scanned.';
  void vscode.window.showInformationMessage(`Historical privacy audit. ${result.sessions} sessions, ${result.events} events, ${result.blobs} blobs, ${result.bytes} bytes charged, ${result.matchingEvents} events with likely credentials. ${coverage} Detection is heuristic.`);
 }catch(error){
  if(error instanceof RiskContentScanCancelledError)return;
  void vscode.window.showWarningMessage('Historical privacy audit could not finish. Coverage is incomplete.');
 }
}
function assertHistoricalFileAccess(file:string,policy=historicalAccessPolicy()):void{
 if(!isHistoricalPathVisible(file,policy.patterns,policy.rootPrefixes))throw new Error('Historical content is excluded or unavailable in this workspace');
}
async function readVisibleHistoricalFile(currentStore:HistoryStore,sessionId:string,sequence:number,file:string,maxBytes?:number,isCancelled:()=>boolean=()=>false):Promise<string|undefined>{
 const policy=historicalAccessPolicy();assertHistoricalFileAccess(file,policy);
 const content=await historicalFileReader.read(currentStore,sessionId,sequence,file,maxBytes,()=>isCancelled()||store!==currentStore||!historicalAccessMatches(policy),policy);
 if(store!==currentStore||!historicalAccessMatches(policy))throw new Error('Workspace exclusions changed; reopen the historical file');
 return content;
}
function riskSignalDetail(signal:RiskSignal):string{
 const evidence=signal.evidence.map(item=>`#${item.sequence} · ${item.kind} · ${item.eventId}${item.oldPath?` · ${item.oldPath} → ${item.path??'(path unavailable)'}`:item.path?` · ${item.path}`:''}`).join('\n');
 return `${signal.recommendation}\n${evidence}${signal.evidenceTruncated?`\nShowing ${signal.evidence.length} of ${signal.evidenceCount} matching event records.`:''}`;
}
async function reviewSessionRiskSignals():Promise<void>{
 if(shuttingDown||deactivated)return;
 await sessionReady;
 if(shuttingDown||deactivated)return;
 const roots=[...(vscode.workspace.workspaceFolders??[])];
 if(!roots.length){void vscode.window.showInformationMessage('Open a local workspace to review session risk signals.');return;}
 if(vscode.env.remoteName||roots.some(root=>root.uri.scheme!=='file')){void vscode.window.showInformationMessage('Session risk review is available only for local file-system workspaces.');return;}
 if(workspaceTransitioning){void vscode.window.showInformationMessage('Wait for the workspace change to finish before reviewing session risk signals.');return;}
 const currentStore=store,rootSignature=workspaceRootSignature(roots),generation=workspaceGeneration;
 if(!currentStore||workspaceIdentity(roots)!==currentStore.workspaceId){void vscode.window.showInformationMessage('Parallax history is not ready for this workspace.');return;}
 const selectedSessionId=viewedSessionId??session?.id;
 if(!selectedSessionId){void vscode.window.showInformationMessage('Select a Parallax history session before reviewing risk signals.');return;}
 const contextMatches=():boolean=>!shuttingDown&&!deactivated&&!workspaceTransitioning&&store===currentStore&&workspaceGeneration===generation&&workspaceRootSignature(vscode.workspace.workspaceFolders??[])===rootSignature&&workspaceIdentity(vscode.workspace.workspaceFolders??[])===currentStore.workspaceId&&(viewedSessionId??session?.id)===selectedSessionId;
 try{
  const access=historicalAccessPolicy(),isVisible=createHistoricalPathVisibility(access.patterns,access.rootPrefixes);
  const reviewCurrent=():boolean=>contextMatches()&&historicalAccessMatches(access);
  const selectedSession=await currentStore.getSession(selectedSessionId);
  if(!reviewCurrent())return;
  if(!selectedSession||selectedSession.workspaceId!==currentStore.workspaceId){void vscode.window.showInformationMessage('The selected Parallax history session is unavailable in this workspace.');return;}
  const policy=riskAnalysisPolicy(),settings=vscode.workspace.getConfiguration('parallax');
  const prohibited=validateProhibitedDependencies(settings.get<unknown>('riskSignals.prohibitedNpmPackages',[]));
  const prohibitedPython=validateProhibitedPythonDependencies(settings.get<unknown>('riskSignals.prohibitedPythonPackages',[]));
  const dependencyPolicyCurrent=()=>{
   const current=vscode.workspace.getConfiguration('parallax');
   return JSON.stringify(current.get<unknown>('riskSignals.prohibitedNpmPackages',[]))===JSON.stringify(prohibited)&&
    JSON.stringify(current.get<unknown>('riskSignals.prohibitedPythonPackages',[]))===JSON.stringify(prohibitedPython);
  };
  const agentPolicy={expectedPathGlobs:settings.get<string[]>('riskSignals.expectedPathGlobs',[]),
   testProfileIds:settings.get<string[]>('riskSignals.testProfileIds',[]),
   repairProfileIds:settings.get<string[]>('riskSignals.repairProfileIds',[]),
   repeatedFailureSeverity:settings.get<'off'|'info'|'warning'|'high'>('riskSignals.repeatedFailureSeverity','warning')};
  validateAgentRiskPolicy(agentPolicy);
  const extended=agentPolicy.expectedPathGlobs.length>0||agentPolicy.testProfileIds.length>0&&policy.severities['test-removal']!=='off'||
   agentPolicy.repairProfileIds.length>0&&agentPolicy.repeatedFailureSeverity!=='off';
  const agentPolicySignature=JSON.stringify(agentPolicy);
  const agentPolicyCurrent=():boolean=>JSON.stringify({
   expectedPathGlobs:vscode.workspace.getConfiguration('parallax').get<string[]>('riskSignals.expectedPathGlobs',[]),
   testProfileIds:vscode.workspace.getConfiguration('parallax').get<string[]>('riskSignals.testProfileIds',[]),
   repairProfileIds:vscode.workspace.getConfiguration('parallax').get<string[]>('riskSignals.repairProfileIds',[]),
   repeatedFailureSeverity:vscode.workspace.getConfiguration('parallax').get<'off'|'info'|'warning'|'high'>('riskSignals.repeatedFailureSeverity','warning'),
  })===agentPolicySignature;
  if(Object.values(policy.severities).every(severity=>severity==='off')&&!extended){void vscode.window.showInformationMessage('All session risk rules are disabled. No review was performed.');return;}
  const window=await readRecentRiskEvents((beforeSequence,limit)=>currentStore.eventPage(selectedSessionId,beforeSequence,limit));
  if(!reviewCurrent())return;
  const metadataSignals=analyzeSessionRiskSignals(window.events,currentStore.workspaceId,selectedSessionId,policy,new Set<string>(),isVisible);
  let secretExposureEventIds:ReadonlySet<string>=new Set<string>(),contentScanIncomplete=false;
  if(policy.severities['secret-exposure']!=='off'){
   const candidates=window.events.filter(event=>!!event.path&&
    ['create','modify','save','rename'].includes(event.kind)&&isVisible(event.path)&&(!event.oldPath||isVisible(event.oldPath)));
   const contentScan=await vscode.window.withProgress({location:vscode.ProgressLocation.Window,title:'Reviewing credential changes in bounded Parallax history',cancellable:true},async(_progress,token)=>{
    const cancelled=()=>token.isCancellationRequested||!reviewCurrent();
    let permitted:Set<string>;const verifiedPrevious=new Map<string,string>(),verifiedCreates=new Set<string>();
    try{
     permitted=await visibleHistoricalEventIds(currentStore,selectedSessionId,candidates,access.patterns,access.rootPrefixes,cancelled,undefined,verifiedPrevious,verifiedCreates);
     const scan=await reviewIntroducedCredentials(candidates.filter(event=>permitted.has(event.id)),{
      visible:isVisible,verifiedPrevious,verifiedCreates,read:(hash,maxBytes)=>currentStore.getContentBounded(hash,maxBytes),cancelled});
     return {...scan,incomplete:scan.incomplete||permitted.size!==candidates.length};
    }catch(error){if(cancelled())return undefined;throw error;}
   });
   if(!reviewCurrent())return;
   if(contentScan){secretExposureEventIds=contentScan.eventIds;contentScanIncomplete=contentScan.incomplete;}
   else contentScanIncomplete=true;
   if(!historicalAccessMatches(access)){void vscode.window.showInformationMessage('Parallax exclusions changed during the risk review. Run the review again to use the current exclusions.');return;}
  }
  let migrationIds:ReadonlySet<string>=new Set<string>(),migrationScanIncomplete=false;
  if(policy.severities['migration-destructive-sql']!=='off'){
   const candidates=window.events.filter(event=>(isMigrationSqlCandidate(event)||isAlembicMigrationCandidate(event))&&!!event.path&&isVisible(event.path)&&
    (!event.oldPath||isVisible(event.oldPath)));
   if(candidates.length){
    const scan=await vscode.window.withProgress({location:vscode.ProgressLocation.Window,title:'Reviewing bounded migration history',cancellable:true},async(_progress,token)=>{
     const cancelled=()=>token.isCancellationRequested||!reviewCurrent();
     let permitted:Set<string>;const verifiedPrevious=new Map<string,string>(),verifiedCreates=new Set<string>(),observedCreates=new Set<string>();
     try{permitted=await visibleHistoricalEventIds(currentStore,selectedSessionId,candidates,access.patterns,access.rootPrefixes,cancelled,undefined,verifiedPrevious,verifiedCreates,observedCreates);}
     catch{return undefined;}
     const result=await reviewIntroducedMigrations(candidates.filter(event=>permitted.has(event.id)),{
      visible:isVisible,verifiedPrevious,verifiedCreates,observedCreates,read:(hash,maxBytes)=>currentStore.getContentBounded(hash,maxBytes),cancelled
     });
     return {...result,incomplete:result.incomplete||permitted.size!==candidates.length};
    });
    if(!reviewCurrent())return;
    if(scan){migrationIds=scan.eventIds;migrationScanIncomplete=scan.incomplete;}else migrationScanIncomplete=true;
   }
  }
  let dependencyIds:ReadonlySet<string>=new Set<string>(),dependencyIncomplete=false;
  if((prohibited.length||prohibitedPython.length)&&policy.severities['dependency-policy']!=='off'){
   const candidates=window.events.filter(event=>!!event.path&&(prohibited.length&&event.path.split('/').at(-1)==='package.json'||prohibitedPython.length&&isPythonRequirementsPath(event.path))&&
    ['create','modify','save'].includes(event.kind)&&isVisible(event.path)&&(!event.oldPath||isVisible(event.oldPath)));
   const scan=await vscode.window.withProgress({location:vscode.ProgressLocation.Window,title:'Reviewing recorded dependency declarations',cancellable:true},async(_progress,token)=>{
    const cancelled=()=>token.isCancellationRequested||!reviewCurrent()||!dependencyPolicyCurrent();
    let permitted:Set<string>;const verifiedPrevious=new Map<string,string>(),verifiedCreates=new Set<string>(),observedCreates=new Set<string>();
    try{permitted=await visibleHistoricalEventIds(currentStore,selectedSessionId,candidates,access.patterns,access.rootPrefixes,cancelled,undefined,verifiedPrevious,verifiedCreates,observedCreates);}
    catch{return undefined;}
    const result=await reviewProhibitedDependencies(candidates.filter(event=>permitted.has(event.id)),{
     prohibited,prohibitedPython,visible:isVisible,verifiedPrevious,verifiedCreates,observedCreates,read:(hash,maxBytes)=>currentStore.getContentBounded(hash,maxBytes),cancelled});
    return {...result,incomplete:result.incomplete||permitted.size!==candidates.length};
   });
   if(!reviewCurrent()||!dependencyPolicyCurrent())return;
   if(scan){dependencyIds=scan.eventIds;dependencyIncomplete=scan.incomplete;}else dependencyIncomplete=true;
  }
  const signals=secretExposureEventIds.size||migrationIds.size||dependencyIds.size?
   analyzeSessionRiskSignals(window.events,currentStore.workspaceId,selectedSessionId,policy,secretExposureEventIds,isVisible,migrationIds,dependencyIds):metadataSignals;
  let extraItems:vscode.QuickPickItem[]=[],extraSignals:AgentRiskSignal[]=[],extraIncomplete=false;
  if(extended){
   const base=path.join(activeContext!.globalStorageUri.fsPath,currentStore.workspaceId);
   const tasks=new TaskActivityStore(path.join(base,'black-box'),currentStore.workspaceId),
    verification=new VerificationStore(path.join(base,'verification'),currentStore.workspaceId);
   const [taskRead,runRead,linkRead]=await Promise.allSettled([tasks.runs(),verification.runs(),verification.historyLinks()]);
   if(!reviewCurrent()||!agentPolicyCurrent())return;
   const taskRows=taskRead.status==='fulfilled'?taskRead.value:[],runRows=runRead.status==='fulfilled'?runRead.value:[],
    linkRows=linkRead.status==='fulfilled'?linkRead.value:[];
   const review=analyzeAgentRiskSignals({workspaceId:currentStore.workspaceId,sessionId:selectedSessionId,events:window.events,
    tasks:taskRows.slice(0,1000),verificationRuns:runRows.slice(0,2500),verificationLinks:linkRows.slice(0,5000),
    policy:agentPolicy,coverage:{events:!window.truncated,tasks:taskRead.status==='fulfilled'&&taskRows.length<=1000,
     verification:runRead.status==='fulfilled'&&linkRead.status==='fulfilled'&&runRows.length<=2500&&linkRows.length<=5000},isPathVisible:isVisible});
   extraIncomplete=!review.coverage.events||!review.coverage.tasks||!review.coverage.verification;
   extraSignals=review.signals.filter(signal=>signal.ruleId==='task-scope'||signal.ruleId==='repeated-verification-failure'||
    signal.ruleId==='test-execution-not-observed'&&policy.severities['test-removal']!=='off');
   extraItems=extraSignals.map(signal=>({
     label:`${signal.severity.toUpperCase()} · ${signal.title}`,description:signal.summary,
     detail:signal.verificationRunIds?.length?'Verification runs: '+signal.verificationRunIds.join(', '):signal.evidence.map(item=>`#${item.sequence} · ${item.path??''}${item.taskRunIds?.length?` · task ${item.taskRunIds.join(', ')}`:''}`).join(' · '),
   }));
  }
  const coverageNote=`${window.truncated?' The scan reached its 2,000-event limit; older events may be omitted.':''}${contentScanIncomplete?' The secret scan reached a content-read limit; some stored text was not inspected.':''}${extraIncomplete?' Some task or verification evidence is incomplete.':''}${migrationScanIncomplete?' Migration SQL coverage is incomplete.':''}${dependencyIncomplete?' Dependency policy coverage is incomplete.':''}`;
  if(!signals.length&&!extraItems.length){void vscode.window.showInformationMessage(`No configured risk pattern was found in the ${window.events.length.toLocaleString()} recent event(s) inspected. This is not an overall safety assessment.${coverageNote}`);return;}
  const items: vscode.QuickPickItem[]=[...signals.map(signal=>({label:`${signal.severity.toUpperCase()} · ${signal.title}`,description:signal.summary,detail:riskSignalDetail(signal)})),...extraItems];
  const coverage=`${window.truncated?' · 2,000-event limit reached; older events may be omitted':''}${contentScanIncomplete?' · secret content scan reached its read limit; some text was not inspected':''}${extraIncomplete?' · task or verification evidence incomplete':''}${migrationScanIncomplete?' Migration SQL coverage is incomplete.':''}${dependencyIncomplete?' Dependency policy coverage is incomplete.':''}`;
  if(!reviewCurrent()||!agentPolicyCurrent())return;
  const selected=await vscode.window.showQuickPick(items,{title:'Parallax Session Risk Review',placeHolder:`Advisory path and event-pattern signals for the selected session${coverage}. Heuristics are not proof of causation or a vulnerability.`,matchOnDescription:true,matchOnDetail:true});
  if(!selected||!reviewCurrent()||!agentPolicyCurrent())return;
  const selectedExtra=extraSignals[extraItems.indexOf(selected)];
  if(selectedExtra){
   const runIds=selectedExtra.verificationRunIds??[];
   if(runIds.length&&activeContext){
    const chosen=await vscode.window.showQuickPick(runIds.map(runId=>({label:runId})),{
     title:'Linked verification runs',placeHolder:selectedExtra.summary});
    if(chosen&&reviewCurrent()&&agentPolicyCurrent())await showVerificationHistory(activeContext,chosen.label);
   }else{
    await vscode.window.showInformationMessage(selectedExtra.summary,{modal:true,detail:selectedExtra.evidence
     .map(item=>`#${item.sequence} - ${item.path??''}${item.taskRunIds?.length?' - task '+item.taskRunIds.join(', '):''}`).join('\n')});
   }
   return;
  }
  const signal=signals[items.indexOf(selected)];
  if(signal){
   const action=await vscode.window.showQuickPick(['Close','Explain with local AI'],{title:'Risk signal · '+signal.title});
   if(action==='Explain with local AI'&&reviewCurrent()&&agentPolicyCurrent())
    await explainLocalEvidence('Risk signal',[
     {id:'E1',observation:'Configured rule '+signal.ruleId+' produced '+signal.severity+' severity.'},
     {id:'E2',observation:'The rule matched '+signal.evidenceCount+' recorded event(s). This is an advisory heuristic.'},
    ],{E1:'Rule '+signal.ruleId,E2:'Session '+selectedSessionId},()=>reviewCurrent()&&agentPolicyCurrent());
  }
 }catch(error){
  if(error instanceof RiskContentScanCancelledError||error instanceof DependencyReviewCancelledError)return;
  if(contextMatches())void vscode.window.showErrorMessage('Could not review session risk signals because recent Parallax event or content evidence could not be read completely.');
 }
}
type HistorySearchQuickPickItem=vscode.QuickPickItem&{result?:HistorySearchResult;continueSearch?:boolean};
async function showCausalExperimentHistory(context:vscode.ExtensionContext):Promise<void>{
 const history=store;
 if(!history){void vscode.window.showInformationMessage('Open a workspace with Parallax history first.');return;}
 const results=new CausalResultStore(path.join(context.globalStorageUri.fsPath,history.workspaceId),history.workspaceId);
 try{
  const {reports,unavailable,unreadableIds}=await results.list();
  if(store!==history||shuttingDown||deactivated)return;
  if(unreadableIds.length){
   const action=await vscode.window.showWarningMessage(unavailable+' causal report(s) are unreadable.','Review unreadable reports','View readable reports');
   if(action==='Review unreadable reports'&&store===history){
    const id=await vscode.window.showQuickPick(unreadableIds,{title:'Select unreadable causal report'});
    if(!id||store!==history)return;
    const confirmed=await vscode.window.showWarningMessage('Delete unreadable report '+id+'? Its contents cannot be displayed.',{modal:true},'Delete report');
    if(confirmed==='Delete report'&&store===history)await results.removeUnreadable(id);
    return;
   }
   if(action!=='View readable reports'||store!==history)return;
  }
  if(!reports.length){void vscode.window.showInformationMessage(unavailable?'Some causal reports are unreadable.':'No saved causal experiment reports.');return;}
  const selected=await vscode.window.showQuickPick(reports.map(report=>({
   label:report.result.status+' · '+new Date(report.createdAt).toLocaleString(),
   description:report.result.observations.length+' executions · cleanup '+report.result.cleanup,
   detail:'Investigation '+report.fingerprint.slice(0,12),report,
  })),{title:'Causal experiment history',placeHolder:unavailable?unavailable+' unreadable report(s) omitted':'Select a saved report'});
  if(!selected||store!==history||shuttingDown||deactivated)return;
  const action=await vscode.window.showQuickPick(['View evidence','Delete report'],{title:'Causal experiment report'});
  if(!action||store!==history||shuttingDown||deactivated)return;
  if(action==='Delete report'){
   const confirmed=await vscode.window.showWarningMessage('Delete this local experiment report?',{modal:true},'Delete report');
   if(confirmed==='Delete report'&&store===history)await results.remove(selected.report.id);
   return;
  }
  await showCausalReportDocument(selected.report,()=>store===history&&!shuttingDown&&!deactivated);
 }catch(error){if(store===history&&!shuttingDown&&!deactivated)void vscode.window.showWarningMessage('Could not inspect causal reports. '+String(error));}
}
async function showCausalReportDocument(r:StoredCausalResult,current:()=>boolean):Promise<void>{
  const content=[
   'Causal experiment evidence','Investigation: '+r.fingerprint,'Session: '+r.sessionId,
   'Passing run: '+r.passingRunId,'Failing run: '+r.failingRunId,'Status: '+r.result.status,
   'Cleanup: '+r.result.cleanup,'Reason: '+(r.result.reason??'none'),
   'Selected change IDs: '+r.result.units.join(', '),'',
   'Each observation describes a tested set of change IDs.',
   ...r.result.observations.map((row,index)=>(index+1)+'. '+row.outcome+' · '+row.units.join(', ')),
   '', 'Results apply to the tested conditions. A saved report cannot authorize recovery.',
  ].join('\n');
  const document=await vscode.workspace.openTextDocument({language:'plaintext',content});
  if(current())await vscode.window.showTextDocument(document,{preview:true});
}

async function showConfigurationHistory():Promise<void>{
 const history=store;
 if(!history||shuttingDown||deactivated){void vscode.window.showInformationMessage('Open a workspace with Parallax history first.');return;}
 const policy=historicalAccessPolicy(),visible=createHistoricalPathVisibility(policy.patterns,policy.rootPrefixes);
 const current=()=>store===history&&historicalAccessMatches(policy)&&!shuttingDown&&!deactivated;
 try{
  const result=await vscode.window.withProgress({location:vscode.ProgressLocation.Window,title:'Reviewing configuration history',cancellable:true},
   async(_progress,token)=>listConfigurationHistory(history,{patterns:policy.patterns,rootPrefixes:policy.rootPrefixes,
    isCancelled:()=>token.isCancellationRequested||!current()}));
  if(!current())return;
  if(!result.changes.length){void vscode.window.showInformationMessage(result.incomplete?'No matching changes in the scanned history. Coverage was incomplete.':'No recorded dependency, configuration or migration changes were found.');return;}
  const picked=await vscode.window.showQuickPick(result.changes.map(change=>({
   label:change.path,description:`${change.kind} · ${change.change} · ${new Date(change.timestamp).toLocaleString()}`,
   detail:`${change.sessionId.slice(0,8)} · #${change.sequence}`,change,
  })),{title:'Dependency, configuration and migration history',placeHolder:result.incomplete?'Showing bounded history · coverage incomplete':'Choose a recorded change',matchOnDescription:true,matchOnDetail:true});
  if(!picked||!current())return;
  const change=picked.change;
  const uri=(sequence:number,name:string)=>vscode.Uri.from({scheme:'parallax-history',path:`/${sequence}/${path.posix.basename(name)}`,
   query:JSON.stringify({sessionId:change.sessionId,sequence,path:name})});
  if(!visible(change.path)||change.oldPath&&!visible(change.oldPath))return;
  const beforePath=change.oldPath??change.path;
  if(change.change==='baseline'||change.change==='create'){
   await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri(change.sequence,change.path)),{preview:true});return;
  }
  if(change.change==='delete'){
   await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri(change.sequence-1,beforePath)),{preview:true});return;
  }
  await vscode.commands.executeCommand('vscode.diff',uri(change.sequence-1,beforePath),uri(change.sequence,change.path),
   `${change.path} · recorded change`,{preview:true});
 }catch(error){if(!(error instanceof HistorySearchCancelledError)&&current())void vscode.window.showWarningMessage(`Could not review configuration history: ${String(error)}`);}
}

async function searchTimelineHistory(_context:vscode.ExtensionContext):Promise<void>{
 if(shuttingDown||deactivated)return;
 await sessionReady;const currentStore=store;if(!currentStore){void vscode.window.showInformationMessage('Open a workspace before searching Parallax history.');return;}
 const input=await vscode.window.showInputBox({title:'Search Parallax History',prompt:'Search recorded paths, event types, checkpoint names, and session metadata. File contents are not searched.',placeHolder:'path:src/fix.ts kind:modify after:2026-12-01',validateInput:value=>{try{parseHistorySearchQuery(value);return undefined;}catch(error){return error instanceof Error?error.message:'Invalid search query';}}});
 if(input===undefined||shuttingDown||deactivated||store!==currentStore)return;
 try{
  const access=historicalAccessPolicy(),current=()=>!shuttingDown&&!deactivated&&store===currentStore&&historicalAccessMatches(access);
  let cursor:HistorySearchCursor|undefined,selected:HistorySearchResult|undefined;
  while(!selected){
   const page=await vscode.window.withProgress({location:vscode.ProgressLocation.Window,title:'Searching Parallax History',cancellable:true},
    async(progress,token)=>searchHistoryPage(currentStore,input,{excludePatterns:access.patterns,multiRootPrefixes:access.rootPrefixes,isCancelled:()=>token.isCancellationRequested||!current(),
     onProgress:state=>progress.report({message:`${state.scannedSequenceSlots.toLocaleString()} history positions scanned`})},cursor));
   if(!current())return;
   const items:HistorySearchQuickPickItem[]=page.results.map(result=>({label:result.title,description:`${new Date(result.timestamp).toLocaleString()} · ${result.sessionId.slice(0,8)} · #${result.sequence}`,detail:result.detail,result}));
   if(page.nextCursor)items.push({label:'Search older history…',description:'Continue the bounded search',alwaysShow:true,continueSearch:true});
   if(!items.length){void vscode.window.showInformationMessage(page.incomplete?'No matches found. Catalog coverage was incomplete.':'No matching recorded history was found.');return;}
   const picked=await vscode.window.showQuickPick(items,{title:'Parallax History Search',
    placeHolder:`${page.results.length} result(s) in this slice${page.incomplete?' · catalog coverage incomplete':''}`,matchOnDescription:true,matchOnDetail:true});
   if(!picked||!current())return;
   if(picked.continueSearch&&page.nextCursor){cursor=page.nextCursor;continue;}
   if(!picked.result)return;selected=picked.result;
  }
  await vscode.commands.executeCommand('parallax.timeline.focus');await provider?.focusSearchResult(selected.sessionId,selected.sequence,selected.type==='event');
 }catch(error){if(error instanceof HistorySearchCancelledError)return;if(!shuttingDown&&!deactivated)void vscode.window.showErrorMessage(`Could not search local Parallax history: ${String(error)}`);}
}
type HistoricalContentQuickPickItem=vscode.QuickPickItem&{result?:HistoricalContentSearchResult;continueSearch?:boolean};
function historicalContentStatus(page:HistoricalContentSearchPage):string{
 const descriptions:Record<HistoricalContentLimit,string>={catalog:'incomplete session catalog coverage',baseline:'unavailable or incomplete baseline manifests',provenance:'unavailable or excluded path provenance','sessions':'the 100-session search limit', 'sequence-slots':'the 25,000-event-position scan limit','unique-blobs':'the 500-unique-blob limit','blob-bytes':'the 2 MiB per-blob limit','total-bytes':'the 32 MiB total-read limit',results:'the 200-result limit'};
 const notes:string[]=[];if(page.limitReached.length)notes.push(`Reached ${page.limitReached.map(limit=>descriptions[limit]).join(' and ')}`);else if(page.truncated&&!page.skippedBlobs)notes.push('The search ended before all eligible history could be checked');if(page.skippedBlobs)notes.push(`${page.skippedBlobs} missing, unreadable, corrupt, invalid-UTF-8, or size-limited content blob(s) were skipped`);return notes.join(' · ');
}
async function searchHistoricalContentCommand(scope?:{sessionId:string;path:string}):Promise<void>{
 if(shuttingDown||deactivated)return;
 await sessionReady;const currentStore=store;if(!currentStore){void vscode.window.showInformationMessage('Open a workspace before searching historical file content.');return;}const sameWorkspace=():boolean=>!workspaceTransitioning&&store===currentStore&&workspaceIdentity(vscode.workspace.workspaceFolders??[])===currentStore.workspaceId&&(!scope||viewedSessionId===scope.sessionId);
 const input=await vscode.window.showInputBox({title:'Search Historical Content',prompt:scope?`Search recorded text in ${scope.path}. All text terms must match the same version.`:'Search text in recorded file versions. All text terms must match the same version. Current exclusions apply.',placeHolder:'"old error message" path:src/ kind:modify after:2026-12-01',validateInput:value=>{try{const query=parseHistorySearchQuery(value);if(!query.clauses.some(clause=>clause.field==='text'))return'Enter at least one text term to search historical content';if(query.clauses.some(clause=>clause.field==='checkpoint'))return'Checkpoint filters are not supported for historical content search';return undefined;}catch(error){return error instanceof Error?error.message:'Invalid search query';}}});
 if(input===undefined||shuttingDown||deactivated||!sameWorkspace())return;
 try{
  const access=historicalAccessPolicy();
  const searchCurrent=():boolean=>!shuttingDown&&!deactivated&&sameWorkspace()&&historicalAccessMatches(access);
  let cursor:ContentSearchCursor|undefined,selected:HistoricalContentSearchResult|undefined;
  while(!selected){
   const page=await vscode.window.withProgress({location:vscode.ProgressLocation.Window,title:'Searching Historical Content',cancellable:true},
    async(progress,token)=>searchHistoricalContentPage(currentStore,input,{excludePatterns:access.patterns,multiRootPrefixes:access.rootPrefixes,singleRoot:access.singleRoot,scope,
     isCancelled:()=>token.isCancellationRequested||!searchCurrent(),onProgress:state=>progress.report({message:`${state.scannedSequenceSlots.toLocaleString()} positions scanned · ${state.blobsRead.toLocaleString()} blobs verified`})},cursor));
   if(!searchCurrent())return;
   const status=historicalContentStatus(page),items:HistoricalContentQuickPickItem[]=page.results.map(result=>({label:result.path,description:`${new Date(result.timestamp).toLocaleString()} · ${result.sessionId.slice(0,8)} · #${result.sequence}`,detail:result.snippet,result}));
   if(page.nextCursor)items.push({label:'Continue searching history…',description:'Search the next bounded slice',alwaysShow:true,continueSearch:true});
   if(!items.length){void vscode.window.showInformationMessage(status?`No matching historical content was found. ${status}.`:'No matching recorded file content was found.');return;}
   const picked=await vscode.window.showQuickPick(items,{title:'Historical Content Search',
    placeHolder:`${page.results.length} matching version(s) in this slice${status?` · ${status}`:''}`,matchOnDescription:true,matchOnDetail:true});
   if(!picked)return;
   if(!searchCurrent()){
    try{if(picked.result&&sameWorkspace()&&!isHistoricalPathVisible(picked.result.path,historicalAccessPolicy().patterns,historicalAccessPolicy().rootPrefixes))
     void vscode.window.showInformationMessage('This historical path is now excluded by Parallax settings.');}catch{/* Workspace changed. */}
    return;
   }
   if(picked.continueSearch&&page.nextCursor){cursor=page.nextCursor;continue;}
   if(!picked.result)return;selected=picked.result;
  }
  if(!searchCurrent()){
   try{if(sameWorkspace()&&!isHistoricalPathVisible(selected.path,historicalAccessPolicy().patterns,historicalAccessPolicy().rootPrefixes))
    void vscode.window.showInformationMessage('This historical path is now excluded by Parallax settings.');}catch{/* Workspace changed. */}
   return;
  }
  const location=historyLocation(selected.path);if(!location){void vscode.window.showInformationMessage('This result belongs to a workspace folder that is no longer open.');return;}
  assertHistoricalFileAccess(selected.path,access);
  const uri=vscode.Uri.from({scheme:'parallax-history',path:`/${selected.sequence}/${path.posix.basename(selected.path)}`,query:JSON.stringify({sessionId:selected.sessionId,sequence:selected.sequence,path:selected.path})});
  const document=await vscode.workspace.openTextDocument(uri);if(!searchCurrent())return;await vscode.window.showTextDocument(document,{preview:true});
 }catch(error){if(error instanceof HistorySearchCancelledError)return;if(!shuttingDown&&!deactivated)void vscode.window.showErrorMessage(`Could not search historical file content: ${String(error)}`);}
}
type TemporalSymbolQuickPickItem=vscode.QuickPickItem&{result?:TemporalSymbolSearchResult};
function temporalSymbolStatus(page:TemporalSymbolSearchPage):string{
 const descriptions:Record<TemporalSymbolLimit,string>={'event-window':'the 2,000-event window','baseline-manifest':'the baseline manifest limit or unavailable baseline','unique-blobs':'the 500-blob limit','file-bytes':'the 512 KiB per-file limit','total-bytes':'the 32 MiB total-read limit',results:'the 200-result limit','command-time':'the 30-second command deadline','unsupported-source':'unsupported source languages','unsupported-syntax':'unsupported declaration forms','syntax-diagnostics':'files with syntax diagnostics','unreadable-content':'missing, corrupt, or invalid-UTF-8 content','credential-like':'likely credential-bearing content','parser-resource-limit':'parser time or AST-size limits','parser-failure':'parser worker failures'};
 const notes:string[]=[];if(page.limitReached.length)notes.push(`Coverage is incomplete: ${page.limitReached.map(limit=>descriptions[limit]).join(', ')}`);if(page.oversizedFiles)notes.push(`${page.oversizedFiles} oversized source file(s) skipped`);if(page.syntaxDiagnosticFiles)notes.push(`${page.syntaxDiagnosticFiles} file(s) had syntax diagnostics`);if(page.unsupportedDeclarations)notes.push(`${page.unsupportedDeclarations} unsupported declaration form(s) found`);if(page.unsupportedSourceFiles)notes.push(`${page.unsupportedSourceFiles} file version(s) used an unsupported source language`);if(page.credentialLikeBlobs)notes.push(`${page.credentialLikeBlobs} likely credential-bearing blob(s) skipped`);if(page.unreadableBlobs)notes.push(`${page.unreadableBlobs} missing, corrupt, or invalid-UTF-8 blob(s) skipped`);if(page.parserFailures)notes.push(`${page.parserFailures} parser worker failure(s)`);return notes.join(' · ');
}
async function searchHistoricalSymbolCommand():Promise<void>{
 if(shuttingDown||deactivated)return;
 await sessionReady;const currentStore=store;if(!currentStore){void vscode.window.showInformationMessage('Open a workspace before searching historical symbols.');return;}
 const selectedSessionId=viewedSessionId??session?.id;if(!selectedSessionId){void vscode.window.showInformationMessage('Select a Parallax history session before searching for a historical symbol.');return;}
 const roots=[...(vscode.workspace.workspaceFolders??[])],generation=workspaceGeneration,rootSignature=workspaceRootSignature(roots);let contextChanged=false;
 const sameWorkspaceSession=():boolean=>!deactivated&&!shuttingDown&&!workspaceTransitioning&&store===currentStore&&workspaceGeneration===generation&&workspaceRootSignature(vscode.workspace.workspaceFolders??[])===rootSignature&&workspaceIdentity(vscode.workspace.workspaceFolders??[])===currentStore.workspaceId&&(viewedSessionId??session?.id)===selectedSessionId;
 const input=await vscode.window.showInputBox({title:'Search Historical Symbol',prompt:'Find an exact, case-sensitive TypeScript, JavaScript or Python declaration name in the selected session. Results are syntax-only.',placeHolder:'MyFunction',validateInput:value=>/^[$#_\p{ID_Start}][$#\p{ID_Continue}]{0,127}$/u.test(value.trim())?undefined:'Enter one identifier name up to 128 characters.'});
 if(input===undefined||!sameWorkspaceSession())return;
 try{
  const configured=vscode.workspace.getConfiguration('parallax').get<unknown>('excludePatterns',[]),patterns=Array.isArray(configured)?configured.filter((item):item is string=>typeof item==='string'):[],exclusionSignature=JSON.stringify(patterns),rootsNow=vscode.workspace.workspaceFolders??[],multiRootPrefixes=rootsNow.length>1?rootsNow.map(root=>hashContent(root.uri.toString()).slice(0,12)):[];
  const currentPatterns=():string[]=>{const value=vscode.workspace.getConfiguration('parallax').get<unknown>('excludePatterns',[]);return Array.isArray(value)?value.filter((item):item is string=>typeof item==='string'):[];};
  const searchStillCurrent=():boolean=>{if(!sameWorkspaceSession()||JSON.stringify(currentPatterns())!==exclusionSignature){contextChanged=true;return false;}return true;};
  let page:TemporalSymbolSearchPage|undefined;
  await vscode.window.withProgress({location:vscode.ProgressLocation.Window,title:'Searching Historical Symbols',cancellable:true},async(progress,token)=>{
   const found=await searchHistoricalSymbol(currentStore,selectedSessionId,input,{excludePatterns:patterns,multiRootPrefixes,isPathExcluded:()=>!searchStillCurrent(),isCancelled:()=>token.isCancellationRequested||!searchStillCurrent(),onProgress:state=>progress.report({message:`${state.scannedEvents.toLocaleString()} events · ${state.blobsRead.toLocaleString()} verified source version(s) · ${(state.bytesRead/1024).toFixed(0)} KiB`})});
   if(token.isCancellationRequested)throw new TemporalSymbolSearchCancelledError();page=found;
  });
  if(!searchStillCurrent()||!page){if(contextChanged&&!shuttingDown&&!deactivated)void vscode.window.showInformationMessage('The workspace, selected session, or exclusions changed during symbol search. Rerun the search.');return;}
  if(!page.results.length){const status=temporalSymbolStatus(page);const scope='This search covers the original baseline and event-linked versions in this session. Pruned events and other sessions are outside its scope.';void vscode.window.showInformationMessage(`${page.truncated?'No match was found in the complete part of the symbol history.':'No matching syntactic declaration was found in the searched versions.'}${status?` ${status}.`:''} ${scope}`);return;}
  const status=temporalSymbolStatus(page),items:TemporalSymbolQuickPickItem[]=page.results.map(result=>({label:`${result.name} — ${result.kind}`,description:`${result.path} · ${result.container.length?`${result.container.join('.')}.`:''}${result.line}:${result.column} · ${new Date(result.timestamp).toLocaleString()} · #${result.sequence}`,detail:`${result.origin==='baseline'?'Original baseline':'Recorded event'} · SHA-256 ${result.contentHash.slice(0,12)} · occurrence ${result.occurrence}${result.sameNameCountInVersion>1?` · ${result.sameNameCountInVersion} same-name declarations in this version`:''} · syntactic evidence only`,result}));
  const picked=await vscode.window.showQuickPick(items,{title:'Historical Symbol Results',placeHolder:`${page.results.length} result(s)${status?` · ${status}`:''} · names do not establish semantic identity`,matchOnDescription:true,matchOnDetail:true});
  if(!picked?.result||!searchStillCurrent())return;
  const selected=picked.result,location=historyLocation(selected.path);if(!location){void vscode.window.showInformationMessage('This historical symbol belongs to a workspace folder that is no longer open.');return;}
  if(!isHistoricalPathVisible(selected.path,patterns,multiRootPrefixes)){void vscode.window.showInformationMessage('This historical path is now excluded by Parallax settings.');return;}
  if(!searchStillCurrent())return;
  const uri=vscode.Uri.from({scheme:'parallax-history',path:`/${selected.sequence}/${path.posix.basename(selected.path)}`,query:JSON.stringify({sessionId:selected.sessionId,sequence:selected.sequence,path:selected.path})});
  const document=await vscode.workspace.openTextDocument(uri);if(!searchStillCurrent())return;const editor=await vscode.window.showTextDocument(document,{preview:true}),position=new vscode.Position(selected.line-1,selected.column-1);editor.selection=new vscode.Selection(position,position);editor.revealRange(new vscode.Range(position,position),vscode.TextEditorRevealType.InCenter);
 }catch(error){if(error instanceof TemporalSymbolSearchCancelledError){if(contextChanged&&!shuttingDown&&!deactivated)void vscode.window.showInformationMessage('The workspace, selected session, or exclusions changed during symbol search. Rerun the search.');return;}if(!shuttingDown&&!deactivated)void vscode.window.showErrorMessage('Could not search local symbol history. The selected history or parser worker was unavailable.');}
}
interface VerificationManifestCapture {state:ReturnType<typeof createVerificationState>;files:Record<string,string>;patterns:string[];}
function verificationExclusionsMatch(patterns:readonly string[]):boolean{return JSON.stringify(vscode.workspace.getConfiguration('parallax').get<string[]>('excludePatterns',[]))===JSON.stringify(patterns);}
function lastKnownWorkingStateWorkspaceMatches(workspaceId:string):boolean{if(process.env.PARALLAX_TEST_HOOKS==='true'&&testLkwWorkspaceIdentityChanged)return false;return workspaceIdentity(vscode.workspace.workspaceFolders??[])===workspaceId;}
async function captureVerificationManifest(context:vscode.ExtensionContext,roots:readonly vscode.WorkspaceFolder[]):Promise<VerificationManifestCapture>{
 const config=vscode.workspace.getConfiguration('parallax'),patterns=config.get<string[]>('excludePatterns',[]);
 const descriptors=roots.map(root=>{
  if(root.uri.scheme!=='file')return {uri:root.uri.toString(),patterns,secretDetectionEnabled:config.get<boolean>('secretDetectionEnabled',true)};
  const managed=isManagedExperimentWorkspaceRoot(path.resolve(root.uri.fsPath),path.resolve(context.globalStorageUri.fsPath));
  return {uri:root.uri.toString(),path:root.uri.fsPath,patterns:managed?[...patterns,EXPERIMENT_WORKSPACE_MARKER]:patterns,
   excludedStoragePath:managed?undefined:context.globalStorageUri.fsPath,secretDetectionEnabled:config.get<boolean>('secretDetectionEnabled',true)};
 });
 const {files,complete:inventoryComplete,omitted}=await collectVerificationManifest(descriptors);
 let complete=inventoryComplete;
 complete&&=workspaceIdentity(vscode.workspace.workspaceFolders??[])===workspaceIdentity(roots);
 return{state:createVerificationState(files,complete,omitted),files,patterns};
}
async function compareLinkedVerificationPaths(history:VerificationStore,state:LastKnownWorkingState,currentFiles:Record<string,string>,patterns:string[],roots:readonly vscode.WorkspaceFolder[]):Promise<{diff:VerificationManifestPathDiff;excludedPaths:number;sessionId:string;sequence:number}|undefined>{
 const activeStore=store,workspaceId=workspaceIdentity(roots);if(!activeStore||activeStore.workspaceId!==workspaceId)return;
 return locateVerifiedWorkspacePaths(activeStore,history,state,currentFiles,patterns,roots.map(root=>root.uri.toString()),workspaceReferenceReader,
  ()=>shuttingDown||deactivated||store!==activeStore||workspaceIdentity(vscode.workspace.workspaceFolders??[])!==workspaceId||!verificationExclusionsMatch(patterns));
}
async function openLastKnownWorkingStateCopy(context:vscode.ExtensionContext,state:LastKnownWorkingState,endpoint:{sessionId:string;sequence:number},workspaceId:string,patterns:string[]):Promise<void>{
 const confirmation=await vscode.window.showWarningMessage('Open this verified state as a bounded editable copy in a new VS Code window? Parallax will not run the profile or recorded commands, but this is not a security sandbox and other extensions may run code.',{modal:true},'Open Historical Copy');if(confirmation!=='Open Historical Copy'||shuttingDown||deactivated)return;
 const contextMatches=()=>!shuttingDown&&!deactivated&&lastKnownWorkingStateWorkspaceMatches(workspaceId)&&workspaceIdentity(vscode.workspace.workspaceFolders??[])===workspaceId&&store?.workspaceId===workspaceId&&verificationExclusionsMatch(patterns);
 if(!contextMatches()){void vscode.window.showWarningMessage('Workspace context or exclusion settings changed. No historical copy was opened.');return;}
 let materialized:Awaited<ReturnType<typeof materializeVerificationEndpoint>>|Awaited<ReturnType<typeof materializeVerifiedMultiRootPreview>>|undefined,tracked:TrackedLastKnownWorkingStatePreview|undefined;
 try{
  if(!(await removePreviousLastKnownWorkingStatePreview(context)))return;
  const vacant=await readLkwPreviewState(context);
  if(vacant.value!==null)throw new Error('Preview tracking changed in another window. Retry the operation.');
  if(!contextMatches()){void vscode.window.showWarningMessage('Workspace context or exclusion settings changed. No historical copy was opened.');return;}
  const activeStore=store;if(!activeStore||activeStore.workspaceId!==workspaceId)throw new Error('The active history store no longer matches this verification workspace.');
  const marker:LastKnownWorkingStatePreviewMarker={schemaVersion:1,kind:'last-known-working-state-preview',workspaceId,runId:state.run.runId,fingerprint:state.fingerprint,token:randomUUID()};
  const verification=new VerificationStore(path.join(context.globalStorageUri.fsPath,workspaceId,'verification'),workspaceId);
  const roots=vscode.workspace.workspaceFolders??[];
  if(roots.length>1){
   materialized=await materializeVerifiedMultiRootPreview(activeStore,verification,state.run.runId,roots.map(root=>root.uri.toString()),{excludePatterns:patterns,secretDetectionEnabled:secretDetectionEnabled(),isCancelled:()=>!contextMatches()});
  }else{
   materialized=await materializeVerificationEndpoint(activeStore,verification,state.run.runId,'after',{excludePatterns:patterns,secretDetectionEnabled:secretDetectionEnabled()});
   await fs.writeFile(path.join(materialized.root,LAST_KNOWN_WORKING_STATE_PREVIEW_MARKER),JSON.stringify(marker),{encoding:'utf8',flag:'wx'});
  }
  const candidate={root:materialized.root,marker:'marker' in materialized?materialized.marker:marker};
  await lkwPreviewStore(context).compareAndSet(vacant.revision,candidate);tracked=candidate;
  if(!contextMatches()){await removeTrackedLastKnownWorkingStatePreview(context,tracked);tracked=undefined;materialized=undefined;void vscode.window.showWarningMessage('Workspace context or exclusion settings changed while preparing the copy. No historical copy was opened.');return;}
  const opened=await vscode.commands.executeCommand<boolean>('vscode.openFolder',vscode.Uri.file('workspaceFile' in materialized?materialized.workspaceFile:materialized.root),true);
  if(opened===false){await removeTrackedLastKnownWorkingStatePreview(context,tracked);tracked=undefined;materialized=undefined;void vscode.window.showWarningMessage('VS Code did not open the historical copy. The temporary files were removed.');return;}
  void vscode.window.showInformationMessage(`Opened the ${state.profileId} passing state at history sequence ${endpoint.sequence} in a separate temporary workspace. Close that window, then run “Parallax: Clean Up Isolated Last Known Working State” to delete it.`);
 }catch(error){
  if(tracked){try{await removeTrackedLastKnownWorkingStatePreview(context,tracked);}catch(cleanupError){console.error('Parallax could not clean the failed Last Known Working State copy',cleanupError);if(!shuttingDown&&!deactivated)void vscode.window.showWarningMessage(`The temporary historical copy may remain at ${tracked.root}. Close any preview window, then retry the cleanup command.`);}}
  else if(materialized)try{await materialized.dispose();}catch(cleanupError){console.error('Parallax could not dispose the failed Last Known Working State copy',cleanupError);if(!shuttingDown&&!deactivated)void vscode.window.showWarningMessage(`The temporary historical copy may remain at ${materialized.root}. Remove that generated temporary folder manually.`);}
  if(error instanceof CausalMaterializationError)try{await error.cleanup();}catch(cleanupError){console.error('Parallax could not retry causal materialization cleanup',cleanupError);if(!shuttingDown&&!deactivated)void vscode.window.showWarningMessage(`A partial historical copy may remain at ${error.temporaryRoot}. Remove that generated temporary folder manually.`);}
  if(!shuttingDown&&!deactivated)void vscode.window.showErrorMessage(`Could not open the verified historical state: ${String(error)}`);
 }
}
interface VerificationEndpointCapture{state:ReturnType<typeof createVerificationState>;historyPoint?:{sessionId:string;sequence:number;rootCount:number};recoveryMatched?:boolean;}
async function captureVerificationEndpoint(context:vscode.ExtensionContext,roots:readonly vscode.WorkspaceFolder[],workspaceId:string,recovery?:RecoveryVerificationReference[],isCancelled:()=>boolean=()=>false):Promise<VerificationEndpointCapture>{
 const checkCancellation=()=>{if(isCancelled())throw new WorkspaceReferenceCancelledError();};checkCancellation();
 const beforeFailures=await drainCaptureWork();checkCancellation();
 const captured=await schedule(async()=>{checkCancellation();return{manifest:await captureVerificationManifest(context,roots),sessionId:session?.id};});checkCancellation();
 const afterFailures=await drainCaptureWork();checkCancellation();const state=captured.manifest.state;
 if(beforeFailures.length||afterFailures.length||!state.complete||!recording||!store||!session||session.id!==captured.sessionId||session.workspaceId!==workspaceId||workspaceIdentity(vscode.workspace.workspaceFolders??[])!==workspaceId||!eventSequencer||eventSequencer.sequence!==seq)return{state};
 const activeStore=store,activeSession=session,sequence=seq,patterns=vscode.workspace.getConfiguration('parallax').get<string[]>('excludePatterns',[]);
 try{
  const prefixes=verificationRootPrefixes(roots.map(root=>root.uri.toString())),isVisible=createHistoricalPathVisibility(patterns,prefixes);
  const references=await workspaceReferenceReader.read(activeStore,activeSession.id,sequence,()=>isCancelled()||shuttingDown||deactivated||store!==activeStore||session?.id!==activeSession.id||!recording||eventSequencer?.sequence!==sequence||!verificationExclusionsMatch(patterns)),visible=Object.fromEntries(references.entries.filter(([relativePath])=>isVisible(relativePath)));
  if(canonicalManifestFingerprint(visible)!==state.fingerprint)return{state};
  if(store!==activeStore||session?.id!==activeSession.id||!recording||eventSequencer?.sequence!==sequence)return{state};
  let recoveryMatched=false;
  if(recovery?.length&&recovery.length<=32){
   const policy=historicalAccessPolicy();
   recoveryMatched=true;
   for(const reference of recovery){
    if(reference.sessionId!==activeSession.id||reference.sequence>=Number.MAX_SAFE_INTEGER){recoveryMatched=false;break;}
    const event=(await activeStore.eventsBetween(reference.sessionId,reference.sequence-1,reference.sequence,1))[0];
    if(!event?.path||!isHistoricalPathVisible(event.path,policy.patterns,policy.rootPrefixes)||
     !matchesRecoveryVerificationReference(reference,event,captured.manifest.files,activeSession.id,sequence)){recoveryMatched=false;break;}
   }
   if(store!==activeStore||session?.id!==activeSession.id||!recording||eventSequencer?.sequence!==sequence||
    !historicalAccessMatches(policy)||!verificationExclusionsMatch(captured.manifest.patterns))return{state};
  }
  return{state,historyPoint:{sessionId:activeSession.id,sequence,rootCount:roots.length},...(recovery?{recoveryMatched}:{})};
 }catch(error){if(error instanceof WorkspaceReferenceCancelledError)checkCancellation();else console.warn('Parallax could not validate a verification endpoint against recorded history',error);return{state};}
}
function installGit(_context:vscode.ExtensionContext,_workspaceRoot:vscode.WorkspaceFolder,generation:number):void{const extension=vscode.extensions.getExtension<unknown>('vscode.git');if(!extension)return;void extension.activate().then(async exports=>{await sessionReady;if(deactivated||generation!==workspaceGeneration)return;const getApi=exports&&typeof exports==='object'?(exports as {getAPI?:unknown}).getAPI:undefined;if(typeof getApi!=='function')return;const api=asGitApi((getApi as (this:unknown,version:number)=>unknown).call(exports,1));if(!api)return;const observer=new GitAwareness(api,transition=>{if(stopping||deactivated)return;enqueue(()=>recordGitTransition(transition));});if(deactivated||generation!==workspaceGeneration){observer.dispose();return;}workspaceResources.push({dispose:()=>observer.dispose()});}).then(undefined,(error:unknown)=>console.warn('Parallax Git API unavailable',error));}
async function recordGitTransition(transition:GitTransition):Promise<void>{
 if(stopping||deactivated||workspaceTransitioning||isolatedPreviewWorkspace||!recording||!store||!session)return;
 const remoteRoot=(vscode.workspace.workspaceFolders??[]).find(root=>root.uri.scheme==='vscode-remote'&&nativeWorkspaceUri(root.uri)&&insidePath(root.uri.fsPath,transition.repository));
 const uri=remoteRoot?vscode.Uri.joinPath(remoteRoot.uri,...path.relative(remoteRoot.uri.fsPath,transition.repository).split(path.sep).filter(Boolean)):vscode.Uri.file(transition.repository);
 const folder=vscode.workspace.getWorkspaceFolder(uri);
 if(!folder||!nativeWorkspaceUri(folder.uri)||!nativeWorkspaceUri(uri))return;
 const repository=relative(uri),location=historyLocation(repository);
 if(!location||location.folder.uri.toString()!==folder.uri.toString())return;
 const patterns=vscode.workspace.getConfiguration('parallax').get<string[]>('excludePatterns',[]);
 if(isExcludedDirectory(location.relative,patterns))return;
 await record({kind:transition.kind,metadata:{repository,previousCommit:transition.previousCommit??'',commit:transition.commit??'',previousRef:transition.previousRef??'',ref:transition.ref??''}});
}
function handleRenames(files:readonly {oldUri:vscode.Uri;newUri:vscode.Uri}[]):void{if(workspaceTransitioning||isolatedPreviewWorkspace)return;const patterns=vscode.workspace.getConfiguration('parallax').get<string[]>('excludePatterns',[]);for(const file of files){const oldPath=relative(file.oldUri),newPath=relative(file.newUri),decision=visibleRename(historyLocation(oldPath)?.relative??oldPath,historyLocation(newPath)?.relative??newPath,patterns);if(!decision){enqueue(async()=>{lastHash.delete(oldPath);});continue;}if(decision.kind==='rename')enqueue(async()=>{const hash=lastHash.get(oldPath);lastHash.delete(oldPath);if(hash)lastHash.set(newPath,hash);await record({kind:'rename',path:newPath,oldPath});});else if(decision.kind==='delete')enqueue(async()=>{lastHash.delete(oldPath);await record({kind:'delete',path:oldPath});});else enqueue(async()=>{lastHash.delete(oldPath);await capture(file.newUri,'create',newPath);});}}
function relative(uri:vscode.Uri):string { const root=vscode.workspace.getWorkspaceFolder(uri);if(!root)return'';const roots=vscode.workspace.workspaceFolders??[];const prefix=roots.length>1?`@${hashContent(root.uri.toString()).slice(0,12)}/`:'';return prefix+path.relative(root.uri.fsPath,uri.fsPath).replace(/\\/g,'/'); }
function historyLocation(historyPath:string):{folder:vscode.WorkspaceFolder;relative:string}|undefined{const roots=vscode.workspace.workspaceFolders??[];if(roots.length>1&&historyPath.startsWith('@')){const slash=historyPath.indexOf('/');if(slash<0)return;const key=historyPath.slice(1,slash),folder=roots.find(r=>hashContent(r.uri.toString()).slice(0,12)===key);return folder?{folder,relative:historyPath.slice(slash+1)}:undefined;}const folder=roots[0];return folder?{folder,relative:historyPath}:undefined;}
async function beginSession():Promise<void>{
 if(!store)return;const baselineStore=store;let startedSession:Session|undefined;baselineInProgress=true;baselineChanged=false;
 try{await store.acquireWriterLease();
  lastHash.clear();recentDeletes.clear();confirmedDeletes.clear();
  seq=0;checkpointActivity.checkpoint();session=await store.startSession();startedSession=session;eventSequencer=new HistoryEventSequencer(store,session.workspaceId,session.id,()=>vscode.workspace.getConfiguration('parallax').get<number>('maxEventsPerSession',10000),error=>console.error('Parallax event was persisted, but post-append storage maintenance failed',error));viewedSessionId=session.id;await record({kind:'session-start'});
  const roots=vscode.workspace.workspaceFolders??[],rootSignature=workspaceRootSignature(roots);
  let inventory={files:{} as Record<string,string>,omittedPaths:[] as string[],omissionsTruncated:false,complete:false};
  // Watcher notifications can arrive just after a recording restart. Retry the
  // inventory when they overlap the scan rather than immediately keeping an
  // incomplete baseline from a transient change.
  await runBaselineAttempts(async attempt=>{
   baselineChanged=false;lastHash.clear();
   const settings=vscode.workspace.getConfiguration('parallax'),patterns=settings.get<string[]>('excludePatterns',[]),
    detectSecrets=settings.get<boolean>('secretDetectionEnabled',true),policyKey=JSON.stringify([patterns,detectSecrets]);
   const policyCurrent=():boolean=>{
    if(workspaceRootSignature(vscode.workspace.workspaceFolders??[])!==rootSignature)throw new Error('Workspace changed during baseline capture');
    const live=vscode.workspace.getConfiguration('parallax');
    return JSON.stringify([live.get<string[]>('excludePatterns',[]),live.get<boolean>('secretDetectionEnabled',true)])===policyKey;
   };
   inventory={files:{},omittedPaths:[],omissionsTruncated:false,complete:true};
   let filesLeft=5000,bytesLeft=64*1024*1024;
   for(const root of roots){
    if(filesLeft<=0||bytesLeft<=0){inventory.complete=false;inventory.omissionsTruncated=true;continue;}
   if(!nativeWorkspaceUri(root.uri)){inventory.complete=false;continue;}
    let lastPolicyCheck=0;
    const part=await inventoryWorkspace(root.uri.fsPath,patterns,{maxFiles:filesLeft,maxBytes:bytesLeft,excludedStoragePath:contextStoragePath(),secretDetectionEnabled:detectSecrets,
     isCancelled:()=>{
      if(store!==baselineStore||shuttingDown||deactivated)return true;
      const now=Date.now();if(now-lastPolicyCheck<100)return false;
      lastPolicyCheck=now;return !policyCurrent();
     }});
    filesLeft-=part.filesInspected;bytesLeft-=part.bytesReserved;
    if(!policyCurrent()){baselineChanged=true;inventory={files:{},omittedPaths:[],omissionsTruncated:true,complete:false};lastHash.clear();return false;}
    if(baselineChanged&&attempt<2)return false;
   for(const [name,hash] of Object.entries(part.files)){
    if(!policyCurrent()){baselineChanged=true;inventory={files:{},omittedPaths:[],omissionsTruncated:true,complete:false};lastHash.clear();return false;}
    const key=roots.length>1?`@${hashContent(root.uri.toString()).slice(0,12)}/${name}`:name;Object.defineProperty(inventory.files,key,{value:hash,enumerable:true,writable:true,configurable:true});
    const content=part.contents[name];if(content!==undefined)await baselineStore.storeContent(content);lastHash.set(key,hash);
   }
   for(const omitted of part.omittedPaths)if(inventory.omittedPaths.length<500)inventory.omittedPaths.push(roots.length>1?('@'+hashContent(root.uri.toString()).slice(0,12)+'/'+omitted):omitted);else inventory.omissionsTruncated=true;inventory.omissionsTruncated=inventory.omissionsTruncated||part.omissionsTruncated;inventory.complete=inventory.complete&&part.complete;
   }
   if(!policyCurrent()){baselineChanged=true;inventory={files:{},omittedPaths:[],omissionsTruncated:true,complete:false};lastHash.clear();return false;}
   return !baselineChanged;
  });
  inventory.complete=inventory.complete&&!baselineChanged;baselineInProgress=false;
  await record({kind:'workspace-baseline',metadata:{files:String(Object.keys(inventory.files).length),complete:String(inventory.complete)}});
  await store.snapshot(session.id,seq,inventory.files,inventory.complete,inventory.omittedPaths,inventory.omissionsTruncated);
 }catch(error){
  baselineInProgress=false;
  if(store===baselineStore&&startedSession&&session===startedSession){
   try{await baselineStore.endSession(startedSession);}catch(cleanupError){console.error('Could not close the failed recording session',cleanupError);}
   session=undefined;eventSequencer=undefined;seq=0;lastHash.clear();
   if(viewedSessionId===startedSession.id)viewedSessionId=undefined;
  }
  await baselineStore.releaseWriterLease();throw error;
 }
}
async function shutdown():Promise<void>{
  shuttingDown=true;historicalFileReader.dispose();workspaceReferenceReader.dispose();if(agentHookControlTimer)clearInterval(agentHookControlTimer);if(agentActivityRefreshTimer)clearInterval(agentActivityRefreshTimer);clearPendingDiagnosticActivity();const failures:unknown[]=[];try{if(activeContext)await refreshAgentHookControl(activeContext);}catch(error){failures.push(error);}
 try{await diagnosticActivityQueue.drain();}catch(error){failures.push(error);}
 for(const resource of taskActivitySubscriptions.splice(0).reverse())try{resource.dispose();}catch(error){failures.push(error);}
 for(const cancellation of activeVerificationCancellations)try{cancellation.cancel();}catch(error){failures.push(error);}
 for(const cancellation of activeExperimentCancellations)try{cancellation.cancel();}catch(error){failures.push(error);}
 failures.push(...await settleAll(activeVerificationTasks));
 failures.push(...await settleAll(activeExperimentTasks));
  try{await taskActivityQueue.drain();}catch(error){failures.push(error);}
 try{await terminalActivityQueue.drain();}catch(error){failures.push(error);}activeTerminalCaptures.clear();
 try{await debugActivityQueue.drain();}catch(error){failures.push(error);}activeDebugCaptures.clear();
 try{await workspaceTransitions.drain();}catch(error){failures.push(error);}
 deactivated=true;stopping=true;
 try{await recordingTransitions.drain();}catch(error){failures.push(error);}
 failures.push(...await drainCaptureWork());recording=false;failures.push(...await closeActiveSession());
 for(const resource of workspaceResources.splice(0).reverse())try{resource.dispose();}catch(error){failures.push(error);}
 if(snapshotTimer)clearInterval(snapshotTimer);if(checkpointTimer)clearInterval(checkpointTimer);
 if(failures.length)console.error(`Parallax shutdown completed with ${failures.length} history or lifecycle failure(s)`,failures);
}
async function workspacePathDefinitelyAbsent(uri:vscode.Uri):Promise<boolean>{if(!nativeWorkspaceUri(uri))return false;const folder=vscode.workspace.getWorkspaceFolder(uri);if(!folder||!nativeWorkspaceUri(folder.uri))return false;const relativePath=path.relative(folder.uri.fsPath,uri.fsPath);if(!relativePath||!insidePath(folder.uri.fsPath,uri.fsPath))return false;const segments=relativePath.split(path.sep).filter(Boolean);let cursor=folder.uri.fsPath;for(let index=0;index<segments.length;index++){cursor=path.join(cursor,segments[index]!);let stat;try{stat=await fs.lstat(cursor);}catch(error){const code=(error as NodeJS.ErrnoException)?.code;if(code==='ENOENT'||code==='ENOTDIR')return true;throw error;}if(stat.isSymbolicLink())return false;if(index<segments.length-1&&!stat.isDirectory())return true;}return false;}
async function processPending(uri:vscode.Uri,kind:'create'|'modify'|'delete',historyPath:string):Promise<void>{if(workspaceTransitioning||isolatedPreviewWorkspace)return;if(kind==='delete'){if(!nativeWorkspaceUri(uri)){if(confirmedDeletes.has(historyPath))return;lastHash.delete(historyPath);await record({kind,path:historyPath});rememberConfirmedDelete(historyPath);return;}const folder=vscode.workspace.getWorkspaceFolder(uri);if(!folder||!nativeWorkspaceUri(folder.uri))return;if(!(await workspacePathDefinitelyAbsent(uri))){recentDeletes.delete(historyPath);const present=await capture(uri,lastHash.has(historyPath)?'modify':'create',historyPath);if(present)confirmedDeletes.delete(historyPath);if(!(await workspacePathDefinitelyAbsent(uri)))return;}if(confirmedDeletes.has(historyPath))return;recentDeletes.set(historyPath,Date.now());lastHash.delete(historyPath);await record({kind,path:historyPath});rememberConfirmedDelete(historyPath);return;}const present=await capture(uri,kind,historyPath);if(present){confirmedDeletes.delete(historyPath);recentDeletes.delete(historyPath);}}
function rememberConfirmedDelete(historyPath:string):void{confirmedDeletes.delete(historyPath);confirmedDeletes.set(historyPath,true);const configured=vscode.workspace.getConfiguration('parallax').get<number>('maxEventsPerSession',10000),limit=Math.max(256,Math.min(100000,Number.isSafeInteger(configured)?configured:10000));while(confirmedDeletes.size>limit)confirmedDeletes.delete(confirmedDeletes.keys().next().value!);}
async function flushPending():Promise<void>{ for(const [key,item] of pending){clearTimeout(item.timer);pending.delete(key);enqueue(()=>processPending(item.uri,item.kind,item.historyPath));}await eventPipeline; }
async function drainCaptureWork():Promise<unknown[]>{const failures:unknown[]=[];if(stopping||deactivated||shuttingDown){debugCaptureGeneration++;activeDebugCaptures.clear();}try{await debugActivityQueue.drain();}catch(error){failures.push(error);}try{await sessionReady;}catch(error){failures.push(error);}try{await flushPending();}catch(error){failures.push(error);}while(inFlight.size)failures.push(...await settleAll(inFlight));try{await eventPipeline;}catch(error){failures.push(error);}return failures;}
async function closeActiveSession():Promise<unknown[]>{const failures:unknown[]=[],activeSession=session,activeStore=store;if(activeSession&&activeStore){try{await record({kind:'session-end'});}catch(error){failures.push(error);}try{await activeStore.endSession(activeSession);}catch(error){failures.push(error);}session=undefined;}try{await activeStore?.releaseWriterLease();}catch(error){failures.push(error);}return failures;}
function setRecording(value:boolean):Promise<void>{
 return recordingTransitions.run(async()=>{
  if(value&&historyDeletionBusy){
   void vscode.window.showWarningMessage('Finish history maintenance before starting recording.');
   return;
  }
  await applyRecordingState(value);
 });
}
async function applyRecordingState(value:boolean):Promise<void>{if(stopping||deactivated)return;if(value&&!workspaceRecordingEnabled(value,isolatedPreviewWorkspace)){recording=false;void vscode.window.showWarningMessage('Parallax recording is disabled in this isolated historical copy.');return;}if(!value&&recording){stopping=true;clearPendingDiagnosticActivity();const failures:unknown[]=[];try{try{await diagnosticActivityQueue.drain();}catch(error){failures.push(error);}try{await terminalActivityQueue.drain();}catch(error){failures.push(error);}activeTerminalCaptures.clear();failures.push(...await drainCaptureWork());recording=false;failures.push(...await closeActiveSession());}finally{stopping=false;}if(failures.length){console.error(`Parallax stopped recording with ${failures.length} history persistence failure(s)`,failures);void vscode.window.showWarningMessage('Parallax stopped recording, but some history operations failed. Check the Extension Host log.');}else void vscode.window.showInformationMessage('Parallax recording stopped.');return;}recording=value;void vscode.window.showInformationMessage(`Parallax recording ${value?'started':'stopped'}.`);if(value){await sessionReady;if(!session){sessionReady=beginSession();try{await sessionReady;}catch(error){recording=false;try{await store?.releaseWriterLease();}finally{sessionReady=Promise.resolve();}throw error;}}}}
function configureTimers():void {
 if(snapshotTimer)clearInterval(snapshotTimer);if(checkpointTimer)clearInterval(checkpointTimer);
 const c=vscode.workspace.getConfiguration('parallax'),interval=Math.max(1,c.get<number>('snapshotIntervalMinutes',30));
 snapshotTimer=setInterval(()=>{if(recording)void schedule(createSnapshot).catch(error=>console.error('Parallax snapshot failed',error));},interval*60000);
 if(checkpointTriggerEnabled(c.get<unknown>('automaticCheckpointTriggers',[]),'interval')){
  const configured=c.get<number>('checkpointIntervalMinutes',60),minutes=Number.isSafeInteger(configured)?Math.max(5,Math.min(1440,configured)):60;
  checkpointTimer=setInterval(()=>{
   const history=store,active=session;if(!recording||!history||!active)return;
   void schedule(()=>createPolicyCheckpoint('interval',history,active.id)).catch(error=>console.error('Parallax automatic checkpoint failed',error));
  },minutes*60000);
 }
}
function queueFile(uri:vscode.Uri,kind:'create'|'modify'|'delete'):void { if(baselineInProgress)baselineChanged=true;if(workspaceTransitioning||isolatedPreviewWorkspace||stopping||!recording||!store||!session)return; const rel=relative(uri); const patterns=vscode.workspace.getConfiguration('parallax').get<string[]>('excludePatterns',[]); if(!rel||isExcluded(historyLocation(rel)?.relative??rel,patterns))return;const now=Date.now();if(kind==='delete'){const previous=recentDeletes.get(rel);if(previous!==undefined&&now-previous<1000)return;recentDeletes.delete(rel);recentDeletes.set(rel,now);while(recentDeletes.size>256)recentDeletes.delete(recentDeletes.keys().next().value!);}else recentDeletes.delete(rel);const old=pending.get(rel); if(old)clearTimeout(old.timer);const coalescedKind:'create'|'modify'|'delete'=old?.kind==='create'&&kind==='modify'?'create':kind; const ms=Math.max(0,vscode.workspace.getConfiguration('parallax').get<number>('debounceMs',1000)); const entry={uri,kind:coalescedKind,historyPath:rel,timer:setTimeout(()=>{pending.delete(rel);track(sessionReady.then(()=>schedule(()=>processPending(uri,coalescedKind,rel))));},ms)};pending.set(rel,entry); }
function insidePath(root:string,target:string):boolean{const relativePath=path.relative(root,target);return relativePath===''||(!relativePath.startsWith(`..${path.sep}`)&&relativePath!=='..'&&!path.isAbsolute(relativePath));}
function nativeWorkspaceUri(uri:vscode.Uri):boolean{return isNativeWorkspaceUri(uri,vscode.env.remoteName,process.platform,process.env.WSL_DISTRO_NAME);}
async function safeWorkspaceRead(uri:vscode.Uri,maxBytes?:number):Promise<Buffer|undefined>{
 if(!nativeWorkspaceUri(uri))throw new Error('Only native workspace files are recorded');if(maxBytes!==undefined&&(!Number.isSafeInteger(maxBytes)||maxBytes<1))throw new Error('Invalid workspace read limit');
 const folder=vscode.workspace.getWorkspaceFolder(uri);if(!folder||!nativeWorkspaceUri(folder.uri)||folder.uri.scheme!==uri.scheme||folder.uri.authority!==uri.authority)throw new Error('File is outside a native workspace root');const root=await fs.realpath(folder.uri.fsPath),relativePath=path.relative(folder.uri.fsPath,uri.fsPath);if(!insidePath(folder.uri.fsPath,uri.fsPath))throw new Error('File is outside its workspace root');
 let cursor=folder.uri.fsPath;for(const part of relativePath.split(path.sep).filter(Boolean)){cursor=path.join(cursor,part);const stat=await fs.lstat(cursor);if(stat.isSymbolicLink())return undefined;}
 const relative=relativePath.split(path.sep).join('/'),limit=maxBytes??10*1024*1024;
 try{
  const metadata=await workspaceFileMetadata(root,relative);
  return await readBoundedWorkspaceFile(root,relative,limit,metadata);
 }catch(error){
  if(error instanceof WorkspaceFileError){
   if(error.code==='SIZE_LIMIT'){
    if(maxBytes!==undefined)throw new Error('Selective recovery is limited to files up to 2 MiB.');
    return undefined;
   }
   if(error.code==='UNSAFE_PATH'||error.code==='FILE_CHANGED')return undefined;
  }
  throw error;
 }
}
async function capture(uri:vscode.Uri,kind:'create'|'modify'|'save',recordedPath?:string):Promise<boolean>{
 if(workspaceTransitioning||isolatedPreviewWorkspace||!recording||!store||!session)return false;
 const rel=recordedPath??relative(uri);if(!rel||isExcluded(historyLocation(rel)?.relative??rel,vscode.workspace.getConfiguration('parallax').get<string[]>('excludePatterns',[])))return false;if(uri.scheme==='file'&&!vscode.workspace.getWorkspaceFolder(uri))return false;
 let bytes:Buffer|undefined;
 try{bytes=await safeWorkspaceRead(uri);}catch(error){const code=(error as NodeJS.ErrnoException)?.code;if(code==='ENOENT'||code==='ENOTDIR')return false;throw error;}
 if(!bytes)return false;if(!isSupportedText(bytes))return true;
  const text=decodeUtf8Text(bytes);if(vscode.workspace.getConfiguration('parallax').get<boolean>('secretDetectionEnabled',true)&&containsLikelySecret(text))return true;const hash=hashContent(text);if(lastHash.get(rel)===hash)return true;
 const previousHash=lastHash.get(rel),stored=await store.storeContent(text),eventKind=kind==='save'?'save':previousHash?'modify':kind;
 await record({kind:eventKind,path:rel,contentHash:stored,previousHash});
 lastHash.set(rel,stored);
 return true;
}
async function record(input:HistoryEventInput,backupOnly=false):Promise<void>{
 if(!store||!session)return;
  if(process.env.PARALLAX_TEST_HOOKS==='true'&&testNextRecordAppendFailure&&input.kind==='modify'&&input.path===testNextRecordAppendFailure.path&&input.contentHash===testNextRecordAppendFailure.contentHash){testNextRecordAppendFailure=undefined;throw new Error('injected selective recovery result-event failure');}
 const current=eventSequencer;if(!current||current.sequence!==seq)throw new Error('Parallax event sequence state is unavailable or inconsistent');
 await current.append(input);seq=current.sequence;if(!backupOnly)checkpointActivity.observe(input.kind,seq);
 const candidates=backupOnly?[]:checkpointTransitions(input);
 const policy=candidates.length?vscode.workspace.getConfiguration('parallax').get<unknown>('automaticCheckpointTriggers',[]):[];
 const trigger=candidates.find(candidate=>checkpointTriggerEnabled(policy,candidate)),history=store,active=session;
 if(trigger&&history&&active&&recording&&!stopping&&!workspaceTransitioning&&!isolatedPreviewWorkspace&&
  checkpointTransitionClaims.claim(active.id,trigger)){
  try{await createPolicyCheckpoint(trigger,history,active.id);}
  catch(error){if(!(error instanceof CheckpointTimelineError))checkpointTransitionClaims.release(active.id,trigger);
   if(!shuttingDown&&!deactivated)void vscode.window.showWarningMessage(`The observed change was recorded, but its automatic checkpoint failed: ${String(error)}`);}
 }
}
async function writeSnapshot(sessionId:string,sequence:number,access?:{visible:(path:string)=>boolean;current:()=>boolean}):Promise<void>{
 if(!store)throw new Error('History storage is unavailable');
 let baseline:Snapshot|undefined;for await(const candidate of store.snapshotCandidates(sessionId,sequence)){baseline=candidate;break;}const start=baseline?.sequence??0;
 const remaining=await store.eventsBetween(sessionId,start,sequence);let expected=start+1;
 for(const event of remaining){if(event.sequence!==expected++)throw new Error(`Cannot snapshot incomplete history at sequence ${expected-1}`);}
 const newest=(await store.eventPage(sessionId,Number.MAX_SAFE_INTEGER,1))[0];if(sequence>Math.max(start,newest?.sequence??0))throw new Error(`Cannot snapshot beyond available history at sequence ${sequence}`);
 const files=Object.fromEntries(replayContentReferences(remaining,sequence,baseline?.files,start));
 if(access&&(!access.current()||Object.keys(files).some(file=>!access.visible(file))))
  throw new Error('Current exclusions or workspace changes prevent creating a full checkpoint at this point.');
 // snapshot() verifies each referenced blob under its writer lease.
 await store.snapshot(sessionId,sequence,files,baseline?.inventoryComplete===true,baseline?.omittedPaths,baseline?.omissionsTruncated,access?.current);
}
async function createSnapshot():Promise<void>{if(workspaceTransitioning||isolatedPreviewWorkspace||!recording||!store||!session)return;const snapshotSession=session.id,sequence=seq;await writeSnapshot(snapshotSession,sequence);if(session?.id===snapshotSession)await record({kind:'snapshot'});}

class TimelineProvider implements vscode.WebviewViewProvider {
 private historyGeneration=0;
 private sessionPageGeneration=0;
 private checkpointCatalogGeneration=0;
 private postedHistorySession?:string;
 private fileReadGeneration=0;
 private comparisonReadGeneration=0;
 private checkpointReadGeneration=0;
 private unifiedReadGeneration=0;
 private reviewingRegressionRecovery=false;
 private experimenting=false;
 private experimentSelection?:{fingerprint:string;units:readonly string[];plan:CausalChangePlan};
 private investigation?:{history:HistoryStore;policy:ReturnType<typeof historicalAccessPolicy>;data:RegressionInvestigation;attribution?:Record<string,MutationAttribution>};
 private pendingFocus?:{sessionId:string;sequence:number;requireTarget:boolean};
  sendEmptyState():void{this.investigation=undefined;this.unifiedReadGeneration++;this.postedHistorySession=undefined;this.historyGeneration++;this.pendingFocus=undefined;this.view?.webview.postMessage({type:'history',events:[],hasMore:false,checkpoints:[],sessions:[],viewedSessionId:undefined,activeSessionId:undefined,recording:false,taskActivitySchemaVersion:1,taskActivities:[],taskActivitiesTruncated:false,taskActivityUnavailable:false,diagnosticActivitySchemaVersion:1,diagnosticObservations:[],diagnosticObservationsTruncated:false,diagnosticActivityUnavailable:false,agentActivitySchemaVersion:1,agentTurns:[],agentTurnsTruncated:false,agentActivityUnavailable:false,agentCaptureEnabled:vscode.workspace.getConfiguration('parallax').get<boolean>('blackBoxAgentCaptureEnabled',false)});}
 invalidateHistoricalActivity():void{
  this.unifiedReadGeneration++;this.investigation=undefined;this.experimentSelection=undefined;
  this.view?.webview.postMessage({type:'unified-reset',sessionId:viewedSessionId});
  this.view?.webview.postMessage({type:'regression-state',sessionId:viewedSessionId});
 }
 async showInvestigation(history:HistoryStore,data:RegressionInvestigation):Promise<void>{
  if(store!==history)return;
  const policy=historicalAccessPolicy(),visible=createHistoricalPathVisibility(policy.patterns,policy.rootPrefixes);
  let attribution:Record<string,MutationAttribution>|undefined;
  try{attribution=await regressionMutationAttribution(history,path.join(this.context.globalStorageUri.fsPath,history.workspaceId,AGENT_HOOK_DIR),
   data.sessionId,data.passingSequence,data.failingSequence,data.changes,p=>visible(p));}catch{/* optional evidence */}
  if(store!==history||!historicalAccessMatches(policy)||shuttingDown||deactivated)return;
  this.experimentSelection=undefined;this.investigation={history,policy,data,attribution};viewedSessionId=data.sessionId;await this.sendHistory();
 }
 private async loadUnified(sessionId:string,requestId:number,cursor?:UnifiedBlackBoxCursor):Promise<void>{
  const history=store,view=this.view;if(!history||!view||viewedSessionId!==sessionId)return;
  const generation=++this.unifiedReadGeneration,policy=historicalAccessPolicy(),visible=createHistoricalPathVisibility(policy.patterns,policy.rootPrefixes),base=path.join(this.context.globalStorageUri.fsPath,history.workspaceId);
  const current=()=>store===history&&this.view===view&&viewedSessionId===sessionId&&generation===this.unifiedReadGeneration&&historicalAccessMatches(policy);
  try{
   const attribution=await readMutationAttribution(history,path.join(base,AGENT_HOOK_DIR));
   if(!current())return;
   const page=await readUnifiedBlackBoxPage({history,attribution,verification:new VerificationStore(path.join(base,'verification'),history.workspaceId),
    tasks:new TaskActivityStore(path.join(base,'black-box'),history.workspaceId),
    diagnostics:new DiagnosticActivityStore(path.join(base,'black-box'),history.workspaceId),
    agents:new AgentActivityStore(path.join(base,AGENT_HOOK_DIR),history.workspaceId),
    agentBoundaries:{workspaceId:history.workspaceId,observations:async()=>{
     // A first page or explicit refresh reloads boundaries. Cursor pages reuse
     // the bounded cached view until its TTL expires.
     const result=await readAgentBoundaryView(this.context,history.workspaceId,!cursor);
     return {items:result.rows,incomplete:result.unavailable};
    }},
    terminals:new TerminalActivityStore(path.join(base,'black-box'),history.workspaceId),sessionId,
    debug:new DebugActivityStore(path.join(base,'black-box'),history.workspaceId),
    codexTools:new CodexToolActivityStore(path.join(base,'black-box'),history.workspaceId),
    isPathVisible:file=>visible(file)&&(policy.rootPrefixes.length>0||!/^@[a-f0-9]{12}\//i.test(file)),cursor,limit:100,isCancelled:()=>!current()});
   if(current())view.webview.postMessage({type:'unified-page',sessionId,requestId,page});
  }catch(error){if(current())view.webview.postMessage({type:'unified-error',sessionId,requestId,message:error instanceof Error?error.message:'Activity is unavailable'});}
 }
 private async loadOverview(sessionId:string,requestId:number):Promise<void>{
  const history=store,view=this.view,roots=[...(vscode.workspace.workspaceFolders??[])];
  if(!history||!view||(viewedSessionId??'')!==sessionId)return;
  const policy=historicalAccessPolicy(),current=()=>store===history&&this.view===view&&(viewedSessionId??'')===sessionId&&
   historicalAccessMatches(policy)&&!shuttingDown&&!deactivated;
  try{
   const verification=new VerificationStore(path.join(this.context.globalStorageUri.fsPath,history.workspaceId,'verification'),history.workspaceId);
   const runs=await verification.runs(),passing=runs.find(run=>run.status==='passed-same-endpoints');
   const storage=await measureWorkspaceStorage(history.storageDirectory,()=>!current());
   let state:'matches-passing'|'changed'|'inconclusive'|'no-passing-run'='no-passing-run';
   if(passing?.after&&vscode.workspace.isTrusted){
    const capture=await captureVerificationManifest(this.context,roots);
    const relation=verificationStateRelation(passing.after,capture.state);
    state=relation==='exact'?'matches-passing':relation==='spanned'?'changed':'inconclusive';
   }else if(passing?.after)state='inconclusive';
   if(current())view.webview.postMessage({type:'workspace-overview',sessionId,requestId,overview:{
    storage,state,recentFailures:runs.slice(0,20).filter(run=>run.status==='failed').length,
    ...(runs[0]?{latestVerification:{runId:runs[0].runId,profileId:runs[0].profileId,status:runs[0].status}}:{}),
    ...(passing?{lastPassing:{profileId:passing.profileId,startedAt:passing.startedAt}}:{}),
   }});
  }catch(error){if(current())view.webview.postMessage({type:'overview-error',sessionId,requestId,message:String(error)});}
 }
 private async loadWorkspaceTools(sessionId:string,requestId:number):Promise<void>{
  const history=store,view=this.view;
  if(!history||!view||(viewedSessionId??'')!==sessionId)return;
  const access=historicalAccessPolicy();
  const current=()=>store===history&&this.view===view&&(viewedSessionId??'')===sessionId&&
   historicalAccessMatches(access)&&!shuttingDown&&!deactivated;
  try{
   const experiments=await new ExperimentWorkspaceManager(this.context.globalStorageUri.fsPath).list();
   const copies=experiments.filter(copy=>copy.workspaceId===history.workspaceId);
   const items=await Promise.all(copies.map(async copy=>{
    const id=hashContent(vscode.Uri.file(copy.root).toString());
    const latest=await new VerificationStore(path.join(this.context.globalStorageUri.fsPath,id,'verification'),id).runs()
     .then(runs=>runs[0]).catch(()=>undefined);
    return {id:copy.id,name:copy.name??copy.id.slice(0,8),phase:copy.phase,status:copy.status,createdAt:copy.createdAt,
     ...(latest?{verification:{profileId:latest.profileId,status:latest.status,durationMs:latest.durationMs}}:{})};
   }));
   const page=await new DevelopmentMemoryStore(history.storageDirectory,history.workspaceId).list();
   const permitted=await visibleMemoryEventKeys(history,page.notes.slice(0,30).map(n=>n.evidence),access.patterns,access.rootPrefixes,()=>!current(),access.singleRoot);
   const resolve=memoryEvidenceResolver(history,access,true,permitted);
   const notes=[];let unavailable=page.unavailable;
   for(const note of page.notes.slice(0,30)){
    if(!current())return;
    if(!await resolve(note.evidence)){unavailable++;continue;}
    notes.push({id:note.id,text:note.text,createdAt:note.createdAt,category:note.category??'note',evidence:memoryEvidenceLabel(note.evidence)});
   }
   if(current())view.webview.postMessage({type:'workspace-tools',sessionId,requestId,tools:{
    experiments:items,notes,unavailableNotes:unavailable,moreNotes:page.notes.length>30}});
  }catch{
   if(current())view.webview.postMessage({type:'workspace-tools-error',sessionId,requestId});
  }
 }
 private async reviewRegressionRecovery(sessionId:string,fingerprint:string,experimental=false):Promise<void>{
  const selected=this.investigation,history=store,activeSession=session,journal=restoreJournalStore;
  const roots=vscode.workspace.workspaceFolders??[],root=roots[0];
  if(this.reviewingRegressionRecovery||!selected||selected.history!==history||selected.data.sessionId!==sessionId||
   selected.data.fingerprint!==fingerprint||!history||!activeSession||!journal||!recording||!vscode.workspace.isTrusted||
   roots.length!==1||root?.uri.scheme!=='file')return;
  const policy=selected.policy,rootPath=root.uri.fsPath,folderUri=root.uri.toString();
   const current=()=>!stopping&&!shuttingDown&&!deactivated&&!workspaceTransitioning&&!isolatedPreviewWorkspace&&recording&&vscode.workspace.isTrusted&&
   store===history&&session===activeSession&&restoreJournalStore===journal&&historicalAccessMatches(policy);
  this.reviewingRegressionRecovery=true;
  try{
   const verification=new VerificationStore(path.join(this.context.globalStorageUri.fsPath,history.workspaceId,'verification'),history.workspaceId);
   const fresh=await buildRegressionInvestigation(history,verification,selected.data.failingRunId,policy.patterns);
   if(!current()||fresh.fingerprint!==fingerprint)throw new Error('Investigation or workspace changed; investigate again');
   const selection=this.experimentSelection;
   if(experimental&&(!selection||selection.fingerprint!==fingerprint||!selection.units.length))
    throw new Error('Run a conclusive isolated experiment for this investigation first');
   const eligible=experimental?selection!.plan.units.filter(unit=>selection!.units.includes(unit.id)):[];
   if(experimental&&(eligible.length!==selection!.units.length||selection!.plan.investigationFingerprint!==fresh.fingerprint))
    throw new Error('Experimental selection changed');
   const items:(vscode.QuickPickItem&{changeId:string;unitId:string})[]=experimental?eligible.map(unit=>({label:unit.label,description:unit.kind,changeId:unit.changeId,unitId:unit.id,picked:true})):
    fresh.changes.map(change=>({label:change.path,description:change.kind,changeId:change.id,unitId:change.id,picked:false}));
   const choices=await vscode.window.showQuickPick(items,{title:'Choose changes to recover',placeHolder:'Select up to 32 changes to review',canPickMany:true});
   if(!choices?.length||!current())return;
   if(choices.length>32)throw new Error('Choose at most 32 files');
   const read=async(hash:string|undefined,sequence:number,file:string):Promise<string|undefined>=>{
    if(!hash)return undefined;
    const content=await historicalFileReader.read(history,sessionId,sequence,file,2*1024*1024,()=>!current(),policy);
    if(content===undefined||hashContent(content)!==hash)throw new Error(`Historical provenance is unavailable for ${file}`);
    return content;
   };
   const inputs=[];
   for(const changeId of new Set(choices.map(choice=>choice.changeId))){
    const change=fresh.changes.find(item=>item.id===changeId);
    if(!change)throw new Error('Recovery change is unavailable');
    if(!current()||!isHistoricalPathVisible(change.path,policy.patterns,policy.rootPrefixes))throw new Error('Workspace exclusions changed');
    const base=await read(change.afterHash,fresh.failingSequence,change.path),desired=await read(change.beforeHash,fresh.passingSequence,change.path);
    const target=experimental?await createCausalRecoveryTarget(change,selection!.plan.units.filter(unit=>unit.changeId===changeId),
     new Set(choices.filter(choice=>choice.changeId===changeId).map(choice=>choice.unitId)),
     desired===undefined?undefined:Buffer.from(desired,'utf8'),base===undefined?undefined:Buffer.from(base,'utf8')):{base,desired};
    inputs.push({path:change.path,...target,
     current:await readWorkspaceSelectiveCurrent(rootPath,change.path)});
   }
   const plan=await createWorkspaceSelectiveRecoveryPlan(inputs);
   if(!current())throw new Error('Workspace changed while preparing recovery');
   const conflicts=plan.files.filter(file=>file.status==='conflict'),ready=plan.files.filter(file=>file.status==='ready');
   if(conflicts.length){void vscode.window.showWarningMessage(`Recovery has conflicts in ${conflicts.map(file=>file.path).join(', ')}. No files were changed.`);return;}
   if(!ready.length){void vscode.window.showInformationMessage('The selected files already match the proposed recovery.');return;}
   const preview=ready.map(file=>{
    if(file.before===undefined||file.after===undefined){
     const text=file.after??file.before??'',prefix=file.after===undefined?'-':'+';
     return `${file.path}\n${file.preview}\n${text.split('\n').map(line=>prefix+line).join('\n')}`;
    }
    return `${file.path}\n${file.preview??''}`;
   }).join('\n\n');
   if(Buffer.byteLength(preview,'utf8')>4*1024*1024)throw new Error('Preview exceeds 4 MiB; select fewer files');
   const document=await vscode.workspace.openTextDocument({language:'diff',content:`Selective recovery preview\nSelected changes are based on passing and failing endpoints. Review each change before applying.\n\n${preview}`});
   if(!current())return;await vscode.window.showTextDocument(document,{preview:true});
   const profileWarning=fresh.profileMatch==='same'?'':' The verification configurations could not be established as matching.';
   const confirmation=`Apply the reviewed recovery to ${ready.length} file(s)? Current contents will be saved in the recovery journal.${profileWarning}`;
   let accepted=await vscode.window.showWarningMessage(confirmation,{modal:true},'Apply recovery','Explain with local AI');
   if(accepted==='Explain with local AI'&&current()){
    await explainLocalEvidence('Selective recovery plan',[
     {id:'E1',observation:'The reviewed plan has '+ready.length+' files ready and '+conflicts.length+' conflicts.'},
     {id:'E2',observation:'The plan uses recorded passing and failing endpoints. Profile comparison is '+fresh.profileMatch+'.'},
    ],{E1:'Recovery plan '+plan.fingerprint,E2:'Investigation '+fresh.fingerprint},current);
    if(!current())return;
    accepted=await vscode.window.showWarningMessage(confirmation,{modal:true},'Apply recovery');
   }
   if(accepted!=='Apply recovery'||!current())return;
   if(checkpointTriggerEnabled(vscode.workspace.getConfiguration('parallax').get<unknown>('automaticCheckpointTriggers',[]),'before-recovery')){
    await flushPending();if(!current())return;
   }
   const recovery=await vscode.window.withProgress({location:vscode.ProgressLocation.Notification,title:'Applying selective recovery',cancellable:true},
    async(_progress,token)=>applyReviewedWorkspacePlan({history,activeSession,journal,rootPath,folderUri,policy,current,plan},token));
   const action=await vscode.window.showInformationMessage('Selective recovery applied. Run a verification profile to check the result.','Run verification');
   if(action==='Run verification'&&current())await runVerification(this.context,recovery);
  }catch(error){if(!shuttingDown&&!deactivated)void vscode.window.showWarningMessage(`Selective recovery stopped. If a recovery journal exists, use Recover Interrupted Workspace Restore. ${String(error)}`);}
  finally{this.reviewingRegressionRecovery=false;}
 }
 private async runIsolatedRegressionExperiment(sessionId:string,fingerprint:string):Promise<void>{
  const selected=this.investigation,history=store;
  if(this.experimenting||!selected||!history||selected.history!==history||selected.data.sessionId!==sessionId||
   selected.data.fingerprint!==fingerprint||!historicalAccessMatches(selected.policy)||!vscode.workspace.isTrusted)return;
  const config=vscode.workspace.getConfiguration('parallax'),cgroup=config.get<string>('linuxExperimentCgroupPath',''),
   distro=config.get<string>('wslExperimentDistribution',''),windowsHost=process.platform==='win32'&&vscode.env.remoteName===undefined;
  const supportedWorkspace=()=>{const folders=vscode.workspace.workspaceFolders??[];return folders.length===1&&
   (isLinuxExperimentWorkspace(folders[0]!.uri,vscode.env.remoteName,process.platform,process.env.WSL_DISTRO_NAME)||
    windowsHost&&folders[0]!.uri.scheme==='file'&&folders[0]!.uri.authority==='');};
  if(!supportedWorkspace()){
   void vscode.window.showInformationMessage('Isolated experiments require a local Windows workspace with configured WSL, or a Linux extension host with a local or matching Remote WSL workspace.');return;
  }
  const profileSettings=JSON.stringify(config.get<unknown>('verificationProfiles',[]));
  if(windowsHost?!distro:!cgroup){void vscode.window.showInformationMessage(windowsHost?
   'Set Parallax WSL Experiment Distribution to an explicit WSL distribution with a delegated systemd user manager to enable isolated experiments.':
   'Set the Parallax Linux Experiment Cgroup Path user setting to an existing delegated cgroup v2 directory to enable isolated experiments.');return;}
  this.experimenting=true;
  const current=()=>!shuttingDown&&!deactivated&&!workspaceTransitioning&&store===history&&this.investigation===selected&&
   viewedSessionId===sessionId&&historicalAccessMatches(selected.policy)&&supportedWorkspace()&&vscode.workspace.isTrusted&&
   vscode.workspace.getConfiguration('parallax').get<string>('linuxExperimentCgroupPath','')===cgroup&&
   vscode.workspace.getConfiguration('parallax').get<string>('wslExperimentDistribution','')===distro&&
   JSON.stringify(vscode.workspace.getConfiguration('parallax').get<unknown>('verificationProfiles',[]))===profileSettings;
  try{
   const helperPath=path.join(this.context.extensionPath,'resources','linux-experiment.py'),
    limits={diskBytes:64*1024*1024,memoryBytes:256*1024*1024,tasks:32,timeoutMs:15000,maxRuns:32};
   const provider=windowsHost?new WslExperimentProvider({helperPath,distribution:distro,limits}):
    new LinuxExperimentProvider({helperPath,cgroupPath:cgroup,limits});
   const profiles=parseVerificationProfiles(config.get<unknown>('verificationProfiles',[]));
   const profile=profiles.find(item=>item.id===selected.data.profileId);
   const python=profile&&resolveCausalPythonProfile(profile,provider);
   if(!profile||!python)
    throw new Error('Select an exact supported Python unittest, pytest or doctest profile for the configured isolation provider, from the workspace root');
   const {framework,testId}=python;
   validateExperimentTarget({testId,category:'assertion',framework});
   const verification=new VerificationStore(path.join(this.context.globalStorageUri.fsPath,history.workspaceId,'verification'),history.workspaceId);
   const runs=await verification.runs(),expected=verificationProfileFingerprint(profile);
   if(!expected||![selected.data.passingRunId,selected.data.failingRunId].every(id=>runs.some(run=>run.runId===id&&run.profileFingerprint===expected)))
    throw new Error('Both runs must have matching evidence for the current verification profile');
   const category=await vscode.window.showQuickPick(['assertion','error'] as const,{title:'Select the observed Python test failure category',placeHolder:'Choose the failure category to reproduce'});
   if(!category||!current())return;
   const granularity=await vscode.window.showQuickPick([
    {label:'Whole files',mode:'file' as const,description:'Use one unit per changed file'},
    {label:'Text hunks',mode:'hunk' as const,description:'Split supported modifications into bounded text hunks'}
   ],{title:'Choose experiment granularity'});
   if(!granularity||!current())return;
   const plan=await vscode.window.withProgress({location:vscode.ProgressLocation.Notification,title:'Preparing causal change units',cancellable:true},
    async(_progress,token)=>buildCausalChangePlan(history,verification,selected.data,selected.policy.patterns,granularity.mode,()=>token.isCancellationRequested||!current()));
   if(!current())return;
   const target:CausalExperimentTarget={profile,testId,category:category==='assertion'?'assertion':'error',framework};
   const options={maxCalls:32,maxDurationMs:180000};
   const confirmation=describeRegressionExperiment(selected.data,provider,target,options,plan);
   const accepted=await vscode.window.showWarningMessage(`Run isolated ${category} experiment for ${target.testId} using ${plan.units.length} change units? Parallax will copy recorded workspace text into temporary local directories and save bounded result metadata locally. ${windowsHost?'A temporary delegated systemd user scope in WSL '+distro+' will be used. ':''}Workspace test code can falsify outcomes. Each run is limited to 64 MiB disk, 256 MiB memory, 32 tasks and 15 seconds. The search allows 32 runs and 3 minutes.`,{modal:true},'Run experiment');
   if(accepted!=='Run experiment'||!current())return;
   if(recording&&session&&checkpointTriggerEnabled(config.get<unknown>('automaticCheckpointTriggers',[]),'before-experiment')){
    const active=session;await flushPending();await schedule(()=>createPolicyCheckpoint('before-experiment',history,active.id));
    if(!current())return;
   }
   this.experimentSelection=undefined;
   this.view?.webview.postMessage({type:'regression-experiment-reset',sessionId,fingerprint});
   const cancellation=new vscode.CancellationTokenSource();
   activeExperimentCancellations.add(cancellation);
   const task=Promise.resolve(vscode.window.withProgress({location:vscode.ProgressLocation.Notification,title:'Running isolated regression experiment',cancellable:true},async(_progress,token)=>{
    const cancel=token.onCancellationRequested(()=>cancellation.cancel());
    try{
     const result=await runRegressionExperiment(history,verification,selected.data,selected.policy.patterns,provider,target,
      {...options,isCancelled:()=>cancellation.token.isCancellationRequested||!current()},confirmation,plan);
     if(result.cleanup!=='complete')void vscode.window.showWarningMessage(`Experiment cleanup is ${result.cleanup}.${result.cleanupPath?` Inspect ${result.cleanupPath}.`:''}`);
     if(current()){
      try{await new CausalResultStore(path.join(this.context.globalStorageUri.fsPath,history.workspaceId),history.workspaceId).add(selected.data,result,plan);}
      catch(error){if(current())void vscode.window.showWarningMessage('The causal result could not be saved locally. '+String(error));}
      if(!current())return;
      this.experimentSelection=result.status==='one-minimal'&&result.cleanup==='complete'?{fingerprint,units:[...result.units],plan}:undefined;
      this.view?.webview.postMessage({type:'regression-experiment',sessionId,fingerprint,result,
       unitLabels:plan.units.filter(unit=>result.units.includes(unit.id)).map(unit=>unit.label)});
     }
    }finally{cancel.dispose();activeExperimentCancellations.delete(cancellation);cancellation.dispose();}
   }));
   activeExperimentTasks.add(task);try{await task;}finally{activeExperimentTasks.delete(task);}
  }catch(error){if(current())void vscode.window.showWarningMessage(`Isolated experiment stopped: ${String(error)}`);}
  finally{this.experimenting=false;}
 }
 refresh():Promise<void>{return this.sendHistory();}
  async refreshAgentActivity():Promise<void>{const currentStore=store,view=this.view;if(!currentStore||!view?.visible)return;const [activity,boundaries]=await Promise.all([readAgentActivityTimeline(this.context,currentStore.workspaceId),readAgentBoundaryView(this.context,currentStore.workspaceId)]);if(store!==currentStore||this.view!==view||!view.visible)return;view.webview.postMessage({type:'agent-activity',agentBoundarySchemaVersion:1,agentBoundaries:recentAgentBoundaryView(boundaries.rows),agentBoundariesUnavailable:boundaries.unavailable,agentActivitySchemaVersion:1,agentTurns:activity.turns.map(turn=>({startedAt:turn.startedAt,...(turn.endedAt!==undefined?{endedAt:turn.endedAt}:{}),...(turn.durationMs!==undefined?{durationMs:turn.durationMs}:{}),state:turn.state})),agentTurnsTruncated:activity.truncated,agentActivityUnavailable:activity.unavailable,agentCaptureEnabled:vscode.workspace.getConfiguration('parallax').get<boolean>('blackBoxAgentCaptureEnabled',false)});}
 async focusSearchResult(sessionId:string,sequence:number,requireTarget:boolean):Promise<void>{if(!/^[\w-]+$/.test(sessionId)||!Number.isSafeInteger(sequence)||sequence<0||typeof requireTarget!=='boolean')return;await sessionReady;const currentStore=store;if(!currentStore)return;const selected=await currentStore.getSession(sessionId);if(store!==currentStore||!selected)return;viewedSessionId=sessionId;this.pendingFocus={sessionId,sequence,requireTarget};await this.sendHistory();}
 private view?:vscode.WebviewView;
 private viewSubscription?:vscode.Disposable;
  private visibilitySubscription?:vscode.Disposable;
 private testCausalWorkflowActive=false;
 constructor(private readonly context:vscode.ExtensionContext){if(process.env.PARALLAX_TEST_HOOKS==='true')context.subscriptions.push(
  vscode.commands.registerCommand('_parallax.testWslCausalWorkflow',async(action:unknown,apply:unknown=false)=>{
   const roots=vscode.workspace.workspaceFolders??[],root=roots[0];
   if(process.platform!=='linux'||vscode.env.remoteName!=='wsl'||roots.length!==1||root?.uri.scheme!=='file'||
    !/^\/var\/tmp\/parallax-wsl-causal-[a-f0-9]{32}\/workspace$/.test(root.uri.fsPath)||
    !vscode.workspace.isTrusted||typeof apply!=='boolean'||!['ready','inspect','verify','investigate','experiment','recover'].includes(String(action)))throw new Error('Invalid isolated WSL workflow fixture');
   if(await fs.realpath(root.uri.fsPath)!==root.uri.fsPath||vscode.workspace.workspaceFolders?.[0]?.uri.toString()!==root.uri.toString())
    throw new Error('Isolated workflow fixture root changed');
   await sessionReady;await flushPending();
   if(action==='ready')return {recording,sessionId:session?.id,workspaceId:store?.workspaceId,
    storageRoot:store?path.join(this.context.globalStorageUri.fsPath,store.workspaceId):undefined};
   if(this.testCausalWorkflowActive)throw new Error('Isolated workflow fixture is already active');
   const warnings:string[]=[],errors:string[]=[],information:string[]=[],previews:string[]=[],confirmations:string[]=[];
   const keys=['showQuickPick','showWarningMessage','showErrorMessage','showInformationMessage','showTextDocument','withProgress'] as const;
   const descriptors=keys.map(key=>[key,Object.getOwnPropertyDescriptor(vscode.window,key)] as const);
   const replace=(key:typeof keys[number],value:unknown)=>Object.defineProperty(vscode.window,key,{configurable:true,value});
   this.testCausalWorkflowActive=true;
   try{
   replace('showQuickPick',async(items:unknown,options?:{canPickMany?:boolean;title?:string})=>{
    if(!Array.isArray(items))throw new Error('Invalid fixture selection');
    if(options?.canPickMany){
     if(items.length!==2||items.some(item=>!item||!['a.txt (whole file)','b.txt (whole file)'].includes(item.label)))
      throw new Error('Unexpected recovery path');
     return items;
    }
    if(options?.title==='Select the observed Python test failure category')return items.find(item=>item==='assertion');
    if(options?.title==='Choose experiment granularity')return items.find(item=>item.mode==='file');
    if(action==='verify')return items.find(item=>item?.profile?.id==='wsl-causal-fixture');
    if(action==='investigate'&&options?.title==='Investigate a failed verification')return items[0];
    throw new Error('Unexpected fixture selection');
   });
   replace('showWarningMessage',async(message:unknown,...args:unknown[])=>{
    warnings.push(String(message));
    if(!args.some(arg=>!!arg&&typeof arg==='object'&&'modal' in arg))return undefined;
    confirmations.push(String(message));
    if(action==='verify'&&args.includes('Run verification'))return 'Run verification';
    if(action==='experiment'&&args.includes('Run experiment'))return 'Run experiment';
    if(action==='recover'&&args.includes('Apply recovery'))return apply?'Apply recovery':undefined;
    throw new Error('Unexpected fixture confirmation');
   });
   replace('showErrorMessage',async(message:unknown)=>{errors.push(String(message));});
   replace('showInformationMessage',async(message:unknown)=>{information.push(String(message));});
   replace('showTextDocument',async(document:vscode.TextDocument)=>{previews.push(document.getText());});
   replace('withProgress',async(_options:unknown,task:(progress:vscode.Progress<{message?:string;increment?:number}>,token:vscode.CancellationToken)=>Thenable<unknown>)=>{
    const cancellation=new vscode.CancellationTokenSource();
    try{return await task({report:()=>undefined},cancellation.token);}finally{cancellation.dispose();}
   });
    if(action==='verify'){
     const profiles=parseVerificationProfiles(vscode.workspace.getConfiguration('parallax').get<unknown>('verificationProfiles',[]));
     const profile=profiles.find(item=>item.id==='wsl-causal-fixture');
     if(!profile||profile.program!=='/usr/bin/python3'||profile.cwd!=='.'||JSON.stringify(profile.args)!==
      JSON.stringify(['-m','unittest','test_interaction.Interaction.test_combination']))throw new Error('Unexpected fixture verification profile');
     await vscode.commands.executeCommand('parallax.runVerification');
    }else if(action==='investigate')await vscode.commands.executeCommand('parallax.investigateRegression');
    else if(action==='experiment'||action==='recover'){
     const selected=this.investigation;
     if(!selected||selected.history!==store||selected.data.sessionId!==viewedSessionId)throw new Error('No current investigation');
     await this.message({type:action==='experiment'?'run-regression-experiment':'review-experimental-recovery',
      sessionId:selected.data.sessionId,fingerprint:selected.data.fingerprint});
    }
   }finally{
    try{for(const [key,descriptor] of descriptors){
     if(descriptor)Object.defineProperty(vscode.window,key,descriptor);else Reflect.deleteProperty(vscode.window,key);
    }}finally{this.testCausalWorkflowActive=false;}
   }
   const selected=this.investigation;
   return {sessionId:selected?.data.sessionId,changes:selected?.data.changes.map(change=>change.path)??[],profileMatch:selected?.data.profileMatch,
    units:this.experimentSelection?.plan.units.filter(unit=>this.experimentSelection?.units.includes(unit.id)).map(unit=>unit.path)??[],
    warnings,errors,information,previews,confirmations};
  }),
  vscode.commands.registerCommand('_parallax.testRestoreWorkspaceAt',(events:unknown,sequence:unknown,targetSession:unknown)=>{if(!Array.isArray(events)||typeof sequence!=='number'||!Number.isSafeInteger(sequence)||sequence<0||typeof targetSession!=='string'||!/^[\w-]{1,128}$/.test(targetSession))throw new Error('Invalid test restore target');return this.restoreWorkspaceAt(events as HistoryEvent[],sequence,targetSession);}),
  vscode.commands.registerCommand('_parallax.testRestoreFile',(historyPath:unknown,historical:unknown,events:unknown,sequence:unknown)=>{if(typeof historyPath!=='string'||historyPath.length>4096||!(historical===undefined||typeof historical==='string')||!Array.isArray(events)||typeof sequence!=='number'||!Number.isSafeInteger(sequence)||sequence<0)throw new Error('Invalid single-file restore test target');return this.restore(historyPath,historical as string|undefined,events as HistoryEvent[],sequence);}),
  vscode.commands.registerCommand('_parallax.testRestoreSelectedHunks',(historyPath:unknown,historical:unknown,events:unknown,sequence:unknown)=>{if(typeof historyPath!=='string'||historyPath.length>4096||typeof historical!=='string'||!Array.isArray(events)||typeof sequence!=='number'||!Number.isSafeInteger(sequence)||sequence<0)throw new Error('Invalid selective recovery test target');return this.restoreSelectedHunks(historyPath,historical,events as HistoryEvent[],sequence);}),
  vscode.commands.registerCommand('_parallax.testRecordHistoricalPathAlias',async(historyPath:unknown,content:unknown)=>{if(typeof historyPath!=='string'||historyPath.length>4096||(!historyPath.includes('/./')&&historyPath===historyPath.toLowerCase())||typeof content!=='string'||Buffer.byteLength(content,'utf8')>MAX_SELECTIVE_RECOVERY_CONTENT_BYTES)throw new Error('Invalid test historical path alias');const activeStore=store;if(!recording||!activeStore||!session)throw new Error('Test alias event requires active recording');const contentHash=await activeStore.storeContent(content);await record({kind:'create',path:historyPath,contentHash});return seq;}),
  vscode.commands.registerCommand('_parallax.testRestoreFromHistory',(type:unknown,historyPath:unknown,sequence:unknown,requestedSession:unknown)=>{if((type!=='restore'&&type!=='restore-selected-hunks')||typeof historyPath!=='string'||historyPath.length>4096||typeof sequence!=='number'||!Number.isSafeInteger(sequence)||sequence<0||!(requestedSession===undefined||typeof requestedSession==='string'))throw new Error('Invalid test historical restore target');const activeStore=store,requestSession=typeof requestedSession==='string'?requestedSession:viewedSessionId??session?.id;if(!activeStore||!requestSession)throw new Error('Test historical restore requires an active history store');return this.restoreFromHistory(activeStore,requestSession,type,historyPath,sequence,()=>true);})
 );}
  resolveWebviewView(view:vscode.WebviewView):void { this.postedHistorySession=undefined;this.viewSubscription?.dispose();this.visibilitySubscription?.dispose();this.view=view; view.webview.options={enableScripts:true,localResourceRoots:[vscode.Uri.joinPath(this.context.extensionUri,'media')]}; const nonce=randomUUID().replace(/-/g,''); const script=view.webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri,'media','main.js')); const style=view.webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri,'media','style.css')); view.webview.html=`<!doctype html><html lang="en"><head><title>Parallax History</title><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src ${view.webview.cspSource};"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="${style}"></head><body><div id="root"></div><script nonce="${nonce}" src="${script}"></script></body></html>`; this.viewSubscription=view.webview.onDidReceiveMessage(m=>void this.message(m).catch(error=>{const request=m&&typeof m==='object'?m as Record<string,unknown>:undefined;this.view?.webview.postMessage({type:'error',...(typeof request?.sessionId==='string'?{sessionId:request.sessionId}:{}),message:String(error)});}));this.visibilitySubscription=view.onDidChangeVisibility(()=>{if(view.visible)void this.refreshAgentActivity();});view.onDidDispose(()=>{this.checkpointReadGeneration++;this.fileReadGeneration++;this.comparisonReadGeneration++;this.viewSubscription?.dispose();this.visibilitySubscription?.dispose();this.viewSubscription=undefined;this.visibilitySubscription=undefined;if(this.view===view)this.view=undefined;}); void this.sendHistory().catch(error=>view.webview.postMessage({type:'error',message:String(error)})); }
 private async message(m:unknown):Promise<void>{
  if(!isWebviewMessage(m))return;
  const value=m,type=value.type;
  if(type==='bookmark-event'&&typeof value.sessionId==='string'&&typeof value.eventId==='string'&&typeof value.sequence==='number'){
   await bookmarkHistoricalEvent(value.sessionId,value.eventId,value.sequence);return;
  }
  if(type==='refresh'){await this.sendHistory();return;}
  if(type==='load-workspace-tools'&&typeof value.sessionId==='string'&&typeof value.requestId==='number'){
   await this.loadWorkspaceTools(value.sessionId,value.requestId);return;
  }
  if(type==='workspace-tool-action'&&typeof value.sessionId==='string'&&value.sessionId===(viewedSessionId??'')&&store&&!workspaceTransitioning){
   try{
   if(value.action==='create-experiment')await createExperimentWorkspace(this.context);
   else if(value.action==='manage-experiment'&&typeof value.id==='string')await manageExperimentWorkspaces(this.context,value.id);
   else if(value.action==='add-note')await addDevelopmentNote();
   else if(value.action==='manage-notes')await showDevelopmentNotes();
   else if(value.action==='show-knowledge')await showDevelopmentKnowledge();
   else if(value.action==='show-project-knowledge')await showDevelopmentKnowledge(true);
   else if(value.action==='explain-memory')await explainProjectKnowledge('memory');
   else if(value.action==='explain-architecture')await explainProjectKnowledge('architecture');
   else if(value.action==='export-bundle')await manageBugBundle('export');
   else if(value.action==='import-bundle')await manageBugBundle('import');
   else if(value.action==='start-agent-task')await manageManualAgentTask('start');
   else if(value.action==='review-agent-tasks')await manageManualAgentTask('review');
   else if(value.action==='export-memory')await exportOrPruneDevelopmentMemory('export');
   else if(value.action==='prune-memory')await exportOrPruneDevelopmentMemory('prune');
   else{
    const commands:Record<string,string>={'search-content':'parallax.searchHistoricalContent','search-symbol':'parallax.searchHistoricalSymbol',
     'symbol-history':'parallax.structuralSymbolHistory','semantic-history':'parallax.semanticSymbolHistory','change-impact':'parallax.analyzeChangeImpact','dependency-graph':'parallax.showDependencyGraph'};
    const command=commands[String(value.action)];if(command)await vscode.commands.executeCommand(command);
   }
   }finally{
    if((viewedSessionId??'')===value.sessionId&&['create-experiment','manage-experiment','add-note','manage-notes','prune-memory','show-knowledge','show-project-knowledge'].includes(String(value.action)))
     this.view?.webview.postMessage({type:'workspace-tools-changed',sessionId:value.sessionId});
   }
   return;
  }
  if(type==='load-overview'&&typeof value.sessionId==='string'&&typeof value.requestId==='number'){
   await this.loadOverview(value.sessionId,value.requestId);return;
  }
  if(type==='overview-action'){
   const commands:Record<string,string>={'run-verification':'parallax.runVerification','create-checkpoint':'parallax.createCheckpoint',
    'search-history':'parallax.searchHistory','manage-experiments':'parallax.manageExperimentWorkspaces',
    'summarize-session':'parallax.summarizeDevelopmentSession','dependency-graph':'parallax.showDependencyGraph'};
   const command=commands[String(value.action)];if(command)await vscode.commands.executeCommand(command);return;
  }
  if(type==='load-unified'&&typeof value.sessionId==='string'&&typeof value.requestId==='number'){
   await this.loadUnified(value.sessionId,value.requestId,value.cursor as UnifiedBlackBoxCursor|undefined);return;
  }
  if(type==='investigate-run'&&typeof value.sessionId==='string'&&value.sessionId===viewedSessionId&&typeof value.runId==='string'){
   await openRegressionInvestigation(this.context,value.runId,value.sessionId);return;
  }
  if(type==='explain-regression'&&typeof value.sessionId==='string'&&value.sessionId===viewedSessionId&&typeof value.fingerprint==='string'){
   const selected=this.investigation;
   if(!selected||selected.data.sessionId!==value.sessionId||selected.data.fingerprint!==value.fingerprint)return;
   const current=()=>this.investigation===selected&&store===selected.history&&viewedSessionId===selected.data.sessionId&&historicalAccessMatches(selected.policy);
   const data=selected.data,counts={added:0,modified:0,removed:0};
   for(const change of data.changes)counts[change.kind]++;
   await explainLocalEvidence('Regression investigation',[
    {id:'E1',observation:'Observed file differences: '+counts.added+' added, '+counts.modified+' modified, '+counts.removed+' removed. Excluded differences: '+data.excludedChanges+'.'},
    {id:'E2',observation:'Verification profile comparison: '+data.profileMatch+'. A passing and failing run were linked to recorded endpoints.'},
   ],{E1:'Investigation '+data.fingerprint,E2:'Runs '+data.passingRunId+' and '+data.failingRunId},current);return;
  }
  if((type==='review-regression-recovery'||type==='review-experimental-recovery')&&typeof value.sessionId==='string'&&value.sessionId===viewedSessionId&&typeof value.fingerprint==='string'){
   await this.reviewRegressionRecovery(value.sessionId,value.fingerprint,type==='review-experimental-recovery');return;
  }
  if(type==='run-regression-experiment'&&typeof value.sessionId==='string'&&value.sessionId===viewedSessionId&&typeof value.fingerprint==='string'){
   await this.runIsolatedRegressionExperiment(value.sessionId,value.fingerprint);return;
  }
  if(type==='analyze-regression-impact'&&typeof value.sessionId==='string'&&value.sessionId===viewedSessionId&&
   this.investigation&&this.investigation.data.fingerprint===value.fingerprint&&typeof value.changeId==='string'&&store){
   const data=this.investigation.data,change=data.changes.find(item=>item.id===value.changeId);
   if(change&&historicalAccessMatches(this.investigation.policy))
    await showHistoricalChangeImpact(store,data.sessionId,data.passingSequence,data.failingSequence,change.path);
   return;
  }
  if(type==='open-settings'){await vscode.commands.executeCommand('workbench.action.openSettings',extensionSettingsQuery(this.context.extension.packageJSON));return;}
  if(type==='recording'&&typeof value.enabled==='boolean'){await setRecording(value.enabled);await this.sendHistory();return;}
  if(type==='browse-checkpoints'&&store&&typeof value.sessionId==='string'&&value.sessionId===viewedSessionId){
   const history=store,sessionId=value.sessionId,current=()=>store===history&&viewedSessionId===sessionId&&!!this.view;
   const cursors:Array<{timestamp:number;id:string}|undefined>=[undefined];
   try{
    while(current()){
     const before=cursors.at(-1);
     const page=await checkpointBrowserPage(cursor=>history.sessionCheckpointsPage(sessionId,100,cursor,()=>!current()),sessionId,before);
     if(!current())return;
     const items:Array<vscode.QuickPickItem&{checkpointId?:string;action?:'next'|'previous'|'first'}>=page.items.map(checkpoint=>({
      label:checkpoint.name,description:`#${checkpoint.sequence} · ${new Date(checkpoint.timestamp).toLocaleString()}`,checkpointId:checkpoint.id,
     }));
     if(cursors.length>1)items.push({label:'Previous page',alwaysShow:true,action:'previous'});
     if(page.hasMore)items.push({label:'Next older checkpoints',alwaysShow:true,action:'next'});
     if(cursors.length===1&&before)items.push({label:'Return to newest checkpoints',alwaysShow:true,action:'first'});
     if(!items.length){void vscode.window.showInformationMessage('No checkpoints are available for this session.');return;}
     const picked=await vscode.window.showQuickPick(items,{title:'Browse session checkpoints',placeHolder:'Select a checkpoint or change page',matchOnDescription:true});
     if(!picked||!current())return;
     if(picked.action==='next'&&page.nextCursor){
      if(cursors.length===100)cursors.shift();
      cursors.push(page.nextCursor);continue;
     }
     if(picked.action==='previous'){cursors.pop();continue;}
     if(picked.action==='first'){cursors.splice(0,cursors.length,undefined);continue;}
     if(picked.checkpointId){
      this.view?.webview.postMessage({type:'browse-checkpoint-selected',sessionId,checkpointId:picked.checkpointId});return;
     }
    }
   }catch(error){if(current())void vscode.window.showWarningMessage('Could not browse checkpoints: '+String(error));}
   return;
  }
  if(type==='load-checkpoints'&&store&&typeof value.sessionId==='string'){
   const currentStore=store,generation=++this.checkpointCatalogGeneration,requestId=Number(value.requestId),sessionId=value.sessionId;
   const current=()=>store===currentStore&&viewedSessionId===sessionId&&generation===this.checkpointCatalogGeneration&&!!this.view;
   try{
    if(!current()||!await currentStore.getSession(sessionId)||!current())return;
    const page=await currentStore.sessionCheckpointsPage(sessionId,100,value.before as {timestamp:number;id:string},()=>!current());
    if(current())this.view?.webview.postMessage({type:'checkpoint-catalog-page',requestId,sessionId,
     items:page.items,hasMore:page.hasMore,complete:page.complete,nextCursor:page.nextCursor});
   }catch(error){
    if(current())this.view?.webview.postMessage({type:'checkpoint-catalog-page',requestId,sessionId,
     error:error instanceof Error?error.message:'Could not load older checkpoints.'});
   }
   return;
  }
  if(type==='load-sessions'&&store){
   const currentStore=store,generation=++this.sessionPageGeneration,requestId=Number(value.requestId);
   const before=value.before as {timestamp:number;id:string};
   const current=()=>store===currentStore&&generation===this.sessionPageGeneration&&!!this.view;
   try{
    const page=await currentStore.sessionsPage(100,before,()=>!current());if(!current())return;
    this.view?.webview.postMessage({type:'session-page',requestId,catalogId:currentStore.workspaceId,
     items:page.items,hasMore:page.hasMore,complete:page.complete,nextCursor:page.nextCursor});
   }catch(error){
    if(current())this.view?.webview.postMessage({type:'session-page',requestId,catalogId:currentStore.workspaceId,
     error:error instanceof Error?error.message:'Could not load older sessions.'});
   }
   return;
  }
  if(type==='open-session'&&typeof value.sessionId==='string'&&store){this.checkpointReadGeneration++;const currentStore=store,selected=await currentStore.getSession(value.sessionId);if(store===currentStore&&selected){viewedSessionId=value.sessionId;await this.sendHistory();}return;}
  if((type==='open-checkpoint'||type==='load-checkpoint-files')&&typeof value.checkpointId==='string'&&typeof value.requestId==='number'&&store){
   const currentStore=store,generation=++this.checkpointReadGeneration;
   const current=()=>!!this.view&&store===currentStore&&generation===this.checkpointReadGeneration;
   try{
    const checkpoint=await currentStore.getCheckpoint(value.checkpointId);if(!current())return;if(!checkpoint)throw new Error('Checkpoint is no longer available');
    if(type==='open-checkpoint'){
     viewedSessionId=checkpoint.sessionId;
     for(let attempt=0;attempt<3&&this.postedHistorySession!==checkpoint.sessionId;attempt++){await this.sendHistory();if(!current())return;}
     if(this.postedHistorySession!==checkpoint.sessionId)throw new Error('History changed while opening the checkpoint; try again');
    }
    const selected=()=>current()&&viewedSessionId===checkpoint.sessionId;if(!selected())return;
    const offset=type==='open-checkpoint'?0:Number(value.offset),key=type==='open-checkpoint'?undefined:String(value.snapshotKey);
    if(type==='open-checkpoint')this.view?.webview.postMessage({type:'select-sequence',requestId:value.requestId,sessionId:checkpoint.sessionId,sequence:checkpoint.sequence});
    const policy=historicalAccessPolicy();
    const page=await historicalFileReader.checkpointPage(currentStore,checkpoint.sessionId,checkpoint.sequence,offset,key,()=>!selected()||!historicalAccessMatches(policy),policy.patterns,policy.rootPrefixes);
    if(!historicalAccessMatches(policy))throw new Error('Workspace exclusions changed; reopen the checkpoint');
    if(selected())this.view?.webview.postMessage({type:'checkpoint-files',requestId:value.requestId,checkpointId:checkpoint.id,sessionId:checkpoint.sessionId,sequence:checkpoint.sequence,...page});
   }catch(error){if(current())this.view?.webview.postMessage({type:'error',requestType:'checkpoint',requestId:value.requestId,message:String(error)});}return;
  }
  if((type==='open-history'||type==='inspect'||type==='restore'||type==='restore-selected-hunks'||type==='restore-workspace'||type==='compare'||type==='load-older')&&typeof value.sessionId==='string'&&store&&viewedSessionId===value.sessionId){
   const currentStore=store,requestSession=value.sessionId;
   const stillCurrent=():boolean=>!!this.view&&store===currentStore&&viewedSessionId===requestSession;
   if(type==='load-older'&&typeof value.beforeSequence==='number'){try{if(!Number.isSafeInteger(value.beforeSequence)||value.beforeSequence<1)throw new Error('Invalid history position');const page=await currentStore.eventPage(requestSession,value.beforeSequence,100);if(stillCurrent())this.view?.webview.postMessage({type:'older-events',sessionId:requestSession,events:page,hasMore:page.length===100});}catch(error){if(stillCurrent())this.view?.webview.postMessage({type:'error',requestType:'load-older',sessionId:requestSession,message:String(error)});}return;}
   if(type==='open-history'&&typeof value.sequence==='number'&&typeof value.path==='string'){assertHistoricalFileAccess(value.path);const uri=vscode.Uri.from({scheme:'parallax-history',path:`/${value.sequence}/${path.posix.basename(value.path)}`,query:JSON.stringify({sessionId:requestSession,sequence:value.sequence,path:value.path})});const document=await vscode.workspace.openTextDocument(uri);if(stillCurrent())await vscode.window.showTextDocument(document,{preview:false});return;}
   if(type==='inspect'&&typeof value.sequence==='number'&&typeof value.path==='string'){
    const generation=++this.fileReadGeneration;this.comparisonReadGeneration++;
    const current=()=>stillCurrent()&&generation===this.fileReadGeneration;
    try{const content=await readVisibleHistoricalFile(currentStore,requestSession,value.sequence,value.path,undefined,()=>!current());if(current())this.view?.webview.postMessage({type:'content',requestId:value.requestId,sessionId:requestSession,sequence:value.sequence,path:value.path,content:content??'(No recorded content at this point)'});}
    catch(error){if(current())this.view?.webview.postMessage({type:'error',requestType:'inspect',requestId:value.requestId,sessionId:requestSession,message:String(error)});}return;
   }
   if((type==='restore'||type==='restore-selected-hunks')&&typeof value.sequence==='number'&&typeof value.path==='string'){
    try{await this.restoreFromHistory(currentStore,requestSession,type,value.path,value.sequence,stillCurrent);}catch(error){if(stillCurrent())this.view?.webview.postMessage({type:'error',sessionId:requestSession,message:String(error)});}return;
   }
   if(type==='restore-workspace'&&typeof value.sequence==='number'){try{const latest=(await currentStore.eventPage(requestSession,Number.MAX_SAFE_INTEGER,1))[0],events=latest?await currentStore.eventsBetween(requestSession,value.sequence,latest.sequence):[];if(stillCurrent())await this.restoreWorkspaceAt(events,value.sequence);}catch(error){if(stillCurrent())this.view?.webview.postMessage({type:'error',sessionId:requestSession,message:String(error)});}return;}
   if(type==='compare'&&typeof value.sequence==='number'&&typeof value.baseSequence==='number'&&typeof value.path==='string'){
    const generation=++this.comparisonReadGeneration,current=()=>stillCurrent()&&generation===this.comparisonReadGeneration;
    try{const [before,after,checkpointPage,baseEvents,selectedEvents]=await Promise.all([readVisibleHistoricalFile(currentStore,requestSession,value.baseSequence,value.path,undefined,()=>!current()),readVisibleHistoricalFile(currentStore,requestSession,value.sequence,value.path,undefined,()=>!current()),currentStore.checkpointsPage(1000),currentStore.eventsBetween(requestSession,value.baseSequence-1,value.baseSequence),currentStore.eventsBetween(requestSession,value.sequence-1,value.sequence)]),checkpoints=checkpointPage.items;
     if(!current())return;const baseTimestamp=baseEvents.find(e=>e.sequence===value.baseSequence)?.timestamp??checkpoints.find(c=>c.sessionId===requestSession&&c.sequence===value.baseSequence)?.timestamp??0,timestamp=selectedEvents.find(e=>e.sequence===value.sequence)?.timestamp??checkpoints.find(c=>c.sessionId===requestSession&&c.sequence===value.sequence)?.timestamp??0;
     this.view?.webview.postMessage({type:'comparison',requestId:value.requestId,sessionId:requestSession,before:before??'',after:after??'',diff:compareText(before??'',after??'',value.path),path:value.path,baseSequence:value.baseSequence,sequence:value.sequence,baseTimestamp,timestamp});
    }catch(error){if(current())this.view?.webview.postMessage({type:'error',requestType:'compare',requestId:value.requestId,sessionId:requestSession,message:String(error)});}return;
   }
  }
 }
 private async restoreFromHistory(currentStore:HistoryStore,requestSession:string,type:'restore'|'restore-selected-hunks',historyPath:string,sequence:number,stillCurrent:()=>boolean):Promise<void>{
  assertSafeRestorePath(historyPath);
  const location=historyLocation(historyPath);if(!location)throw new Error('The file belongs to a workspace folder that is not currently open');if(location.folder.uri.scheme!=='file')throw new Error('Restore is available only for local file-system workspace folders');
  if(isRestorePathExcluded(location.relative,vscode.workspace.getConfiguration('parallax').get<string[]>('excludePatterns',[])))throw new Error(type==='restore-selected-hunks'?'Excluded files cannot be selectively recovered':'Excluded files cannot be restored');
  const events=await currentStore.eventsBetween(requestSession,Math.max(0,sequence-1),sequence),historical=type==='restore-selected-hunks'?await readVisibleHistoricalFile(currentStore,requestSession,sequence,historyPath,MAX_SELECTIVE_RECOVERY_CONTENT_BYTES,()=>!stillCurrent()):await readVisibleHistoricalFile(currentStore,requestSession,sequence,historyPath,undefined,()=>!stillCurrent());
  if(!stillCurrent())return;
  if(type==='restore-selected-hunks')await this.restoreSelectedHunks(historyPath,historical,events,sequence);else await this.restore(historyPath,historical,events,sequence);
 }
 private async restoreSelectedHunks(historyPath:string,historical:string|undefined,events:HistoryEvent[],sequence:number):Promise<void>{
  assertSafeRestorePath(historyPath);
  if(historical===undefined)throw new Error('Selective recovery requires a recorded historical version of this file.');
  if(!events.some(event=>event.sequence<=sequence&&(event.path===historyPath||event.oldPath===historyPath)))throw new Error('This file has no recorded history at the selected point');
  const activeStore=store,activeSession=session,journalStore=restoreJournalStore,restoreContext:RestoreExecutionContext={historyStore:activeStore,session:activeSession,journalStore,generation:workspaceGeneration,rootSignature:workspaceRootSignature(vscode.workspace.workspaceFolders??[])},isContextCurrent=():boolean=>!deactivated&&!shuttingDown&&recording&&restoreExecutionContextMatches(restoreContext,{historyStore:store,session,journalStore:restoreJournalStore,generation:workspaceGeneration,rootSignature:workspaceRootSignature(vscode.workspace.workspaceFolders??[])});
  if(!activeStore||!activeSession||!journalStore||!isContextCurrent())throw new Error('Start recording before selective recovery so the current content can be preserved in history.');
  const location=historyLocation(historyPath);if(!location)throw new Error('The file belongs to a workspace folder that is not currently open');const {folder,relative:relativePath}=location;if(folder.uri.scheme!=='file')throw new Error('Selective recovery is available only for local file-system workspace folders');if(isRestorePathExcluded(relativePath,vscode.workspace.getConfiguration('parallax').get<string[]>('excludePatterns',[])))throw new Error('Excluded files cannot be selectively recovered');
  const uri=vscode.Uri.joinPath(folder.uri,...relativePath.split('/'));let current:string;let bytes:Buffer|undefined;
  try{bytes=await safeWorkspaceRead(uri,MAX_SELECTIVE_RECOVERY_CONTENT_BYTES);}catch(error){const code=(error as NodeJS.ErrnoException)?.code;if(code==='ENOENT'||code==='ENOTDIR')throw new Error('Selective recovery requires an existing current file.');throw error;}
  if(!bytes)throw new Error('Selective recovery requires an existing, non-symlink workspace file.');if(!isSupportedText(bytes))throw new Error('Only supported text files can be selectively recovered');current=decodeUtf8Text(bytes);
  assertRestoreContentsPassSecretDetection(current,historical);
  if(!isContextCurrent())throw new Error('Workspace roots changed while preparing selective recovery. No files were changed.');
  let plan=await createSelectiveRecoveryPlan(current,historical);const symbolPlan=createSymbolRecoveryPlan(relativePath,current,historical);
  const items:Array<{label:string;description:string;detail:string;index:number;indices:number[];symbolId?:string}>=groupSelectiveRecoveryHunksBySymbol(relativePath,current,historical,plan).map(group=>{
   const hunks=group.indices.map(index=>plan.hunks[index]!),added=hunks.reduce((sum,h)=>sum+h.added,0),removed=hunks.reduce((sum,h)=>sum+h.removed,0);
   return {label:group.label,description:`−${removed}  +${added}`,detail:group.symbol?'Select changes in this declaration.':'Select this historical text change.',index:group.indices[0]!,indices:group.indices};
  });
  symbolPlan.symbols.forEach((symbol,index)=>items.push({label:'Whole declaration · '+symbol.label,description:'Symbol',detail:'Replace this entire declaration with its historical version.',index:-1-index,indices:[],symbolId:symbol.id}));
  const selected=await vscode.window.showQuickPick(items,{canPickMany:true,title:`Choose historical changes in ${relativePath}`,placeHolder:'Select whole declarations or text changes. Use one selection type at a time.'});if(!selected?.length)return;
  const symbols=selected.flatMap(item=>item.symbolId?[item.symbolId]:[]);
  if(symbols.length&&symbols.length!==selected.length)throw new Error('Choose whole declarations or text changes separately, then preview again.');
  let indices:number[];
  if(symbols.length){
   const proposed=applySymbolRecovery(relativePath,current,historical,symbolPlan,symbols);
   plan=await createSelectiveRecoveryPlan(current,proposed);indices=plan.hunks.map(hunk=>hunk.index);
  }else indices=selected.flatMap(item=>item.indices);
  applySelectiveRecoveryHunks(current,plan,indices);const preview=createSelectiveRecoveryPreview(plan,indices,relativePath),document=await vscode.workspace.openTextDocument({language:'diff',content:`Selective recovery preview: ${relativePath}\nHistorical point: ${sequence}\nSelected ${indices.length} of ${plan.hunks.length} change(s)\nAdded ${preview.added}, removed ${preview.removed}\n\n${preview.patch}`});
  await vscode.window.showTextDocument(document,{preview:true});if(!isContextCurrent())throw new Error('Workspace roots changed while the selective recovery preview was open. No files were changed.');
  const confirmation=await vscode.window.showWarningMessage(`Apply ${indices.length} selected historical change(s) to ${relativePath}? The current version will be recorded first.`,{modal:true},'Apply Selected Changes');if(confirmation!=='Apply Selected Changes')return;
  if(!isContextCurrent())throw new Error('Workspace roots changed during selective recovery confirmation. No files were changed.');
  const currentHash=hashContent(current);
  let recovery:RecoveryVerificationReference|undefined;
  await schedule(async()=>{
   if(!isContextCurrent())throw new Error('Workspace roots changed before selective recovery could start. No files were changed.');
    if(isRestorePathExcluded(relativePath,vscode.workspace.getConfiguration('parallax').get<string[]>('excludePatterns',[])))throw new Error('Excluded files cannot be selectively recovered. No files were changed.');
   const bytes=await safeWorkspaceRead(uri,MAX_SELECTIVE_RECOVERY_CONTENT_BYTES);if(!bytes)throw new Error('Selective recovery requires an existing, non-symlink workspace file.');if(!isSupportedText(bytes))throw new Error('Only supported text files can be selectively recovered');const live=decodeUtf8Text(bytes);
   if(!isContextCurrent())throw new Error('Workspace roots changed before selective recovery could start. No files were changed.');
   if(hashContent(live)!==currentHash)throw new Error('Workspace file changed after the selective recovery preview; refresh and try again');
   const target=applySelectiveRecoveryHunks(live,plan,indices);assertRestoreContentsPassSecretDetection(live,target);
   const {backupHash,targetHash}=await prepareRecoveryContents(activeStore,live,target);
   if(!isContextCurrent())throw new Error('Workspace roots changed before selective recovery could start. No files were changed.');
   if(isRestorePathExcluded(relativePath,vscode.workspace.getConfiguration('parallax').get<string[]>('excludePatterns',[])))throw new Error('Excluded files cannot be selectively recovered. No files were changed.');
   await record({kind:'save',path:historyPath,contentHash:backupHash},true);
   if(!isContextCurrent())throw new Error('Workspace roots changed before selective recovery could start. No files were changed.');
   if(isRestorePathExcluded(relativePath,vscode.workspace.getConfiguration('parallax').get<string[]>('excludePatterns',[])))throw new Error('Excluded files cannot be selectively recovered. No files were changed.');
   const transactionId=randomUUID();
   await journalStore.write({transactionId,workspaceId:activeStore.workspaceId,sessionId:activeSession.id,createdAt:Date.now(),entries:[{folderUri:folder.uri.toString(),path:relativePath,temporaryPath:restoreTemporaryPath(relativePath,transactionId),beforeHash:backupHash??null,targetHash:targetHash??null}]});
   if(!isContextCurrent()||isRestorePathExcluded(relativePath,vscode.workspace.getConfiguration('parallax').get<string[]>('excludePatterns',[])))throw new Error('Workspace context changed before selective recovery. The recovery journal was retained.');
   await restoreFile(folder.uri.fsPath,relativePath,currentHash,target,transactionId);
   if(!isContextCurrent())throw new Error('Workspace context changed during selective recovery. The recovery journal was retained.');
   await record({kind:'modify',path:historyPath,contentHash:targetHash,previousHash:currentHash,metadata:{operation:'parallax-recovery'}});lastHash.set(historyPath,targetHash!);
   await journalStore.clear(transactionId);
   recovery={sessionId:activeSession.id,sequence:seq,targetHash:targetHash!};
  });
  if(isContextCurrent()){
   this.view?.webview.postMessage({type:'restore-result',message:`Recovered ${indices.length} selected change(s) in ${relativePath}`});
   if(recovery){
    const action=await vscode.window.showInformationMessage('Selective recovery applied. Run a configured verification profile to check the result.','Run verification');
    if(action==='Run verification'&&isContextCurrent())await runVerification(this.context,[recovery]);
   }
  }
 }
 private async restore(historyPath:string,historical:string|undefined,events:HistoryEvent[],sequence:number):Promise<void>{
  assertSafeRestorePath(historyPath);
  if(historical===undefined&&!events.some(event=>event.sequence<=sequence&&(event.path===historyPath||event.oldPath===historyPath)))throw new Error('This file has no recorded history at the selected point');
  const activeStore=store,activeSession=session,journalStore=restoreJournalStore,restoreContext:RestoreExecutionContext={historyStore:activeStore,session:activeSession,journalStore,generation:workspaceGeneration,rootSignature:workspaceRootSignature(vscode.workspace.workspaceFolders??[])},isContextCurrent=():boolean=>!deactivated&&!shuttingDown&&recording&&restoreExecutionContextMatches(restoreContext,{historyStore:store,session,journalStore:restoreJournalStore,generation:workspaceGeneration,rootSignature:workspaceRootSignature(vscode.workspace.workspaceFolders??[])});
  if(!activeStore||!activeSession||!journalStore||!isContextCurrent()){this.view?.webview.postMessage({type:'error',message:'Start recording before restoring so the current content can be preserved in history.'});return;}
  const location=historyLocation(historyPath);if(!location)throw new Error('The file belongs to a workspace folder that is not currently open');const {folder,relative:relativePath}=location;if(folder.uri.scheme!=='file')throw new Error('Restore is available only for local file-system workspace folders');if(isRestorePathExcluded(relativePath,vscode.workspace.getConfiguration('parallax').get<string[]>('excludePatterns',[])))throw new Error('Excluded files cannot be restored');
  const current=await readRestoreCurrentFile(folder.uri.fsPath,relativePath);
  assertRestoreContentsPassSecretDetection(current,historical);
  if(!isContextCurrent()){await vscode.window.showWarningMessage('Workspace roots changed while preparing the restore preview. No files were changed.');return;}
  const currentHash=current===undefined?undefined:hashContent(current),target=historical,preview=compareText(current??'',target??'',relativePath),document=await vscode.workspace.openTextDocument({language:'diff',content:'Restore preview: '+relativePath+'\nHistorical point: '+sequence+'\nAdded '+preview.added+', removed '+preview.removed+'\n\n'+preview.patch});
  await vscode.window.showTextDocument(document,{preview:true});if(!isContextCurrent()){await vscode.window.showWarningMessage('Workspace roots changed while the restore preview was open. No files were changed.');return;}
  const confirmation=await vscode.window.showWarningMessage('Restore '+relativePath+' to the selected historical version? The current version will be recorded first.',{modal:true},'Restore');if(confirmation!=='Restore')return;
  if(!isContextCurrent()){await vscode.window.showWarningMessage('Workspace roots changed during restore confirmation. No files were changed.');return;}
  await schedule(async()=>{
   if(!isContextCurrent()){await vscode.window.showWarningMessage('Workspace roots changed before the restore could start. No files were changed.');return;}
   if(isRestorePathExcluded(relativePath,vscode.workspace.getConfiguration('parallax').get<string[]>('excludePatterns',[])))throw new Error('Excluded files cannot be restored. No files were changed.');
   const live=await readRestoreCurrentFile(folder.uri.fsPath,relativePath);
   if(!isContextCurrent()){await vscode.window.showWarningMessage('Workspace roots changed before the restore could start. No files were changed.');return;}
   const liveHash=live===undefined?undefined:hashContent(live);if(liveHash!==currentHash)throw new Error('Workspace file changed after the restore preview; refresh and try again');
   assertRestoreContentsPassSecretDetection(live,historical);
   if(liveHash===(target===undefined?undefined:hashContent(target)))return;
   const {backupHash,targetHash}=await prepareRecoveryContents(activeStore,live,target);
   if(live!==undefined){if(!isContextCurrent()){await vscode.window.showWarningMessage('Workspace roots changed before the restore could start. No files were changed.');return;}await record({kind:'save',path:historyPath,contentHash:backupHash},true);}
   const transactionId=randomUUID();
   if(!isContextCurrent())throw new Error('Workspace context changed before restore. No files were changed.');
   await journalStore.write({transactionId,workspaceId:activeStore.workspaceId,sessionId:activeSession.id,createdAt:Date.now(),entries:[{folderUri:folder.uri.toString(),path:relativePath,temporaryPath:restoreTemporaryPath(relativePath,transactionId),beforeHash:backupHash??null,targetHash:targetHash??null}]});
   if(!isContextCurrent()||isRestorePathExcluded(relativePath,vscode.workspace.getConfiguration('parallax').get<string[]>('excludePatterns',[])))throw new Error('Workspace context changed before restore. The recovery journal was retained.');
   await restoreFile(folder.uri.fsPath,relativePath,currentHash,target,transactionId);
   if(!isContextCurrent())throw new Error('Workspace context changed during restore. The recovery journal was retained.');
   if(target===undefined){lastHash.delete(historyPath);await record({kind:'delete',path:historyPath,metadata:{operation:'parallax-recovery'}});}
   else{lastHash.set(historyPath,targetHash!);await record({kind:'modify',path:historyPath,contentHash:targetHash,previousHash:currentHash,metadata:{operation:'parallax-recovery'}});}
   await journalStore.clear(transactionId);
  });
  if(isContextCurrent())this.view?.webview.postMessage({type:'restore-result',message:'Restored '+relativePath});
 }
 async previewVerifiedStateRecovery(targetSessionId:string,sequence:number,expected:ReturnType<typeof createVerificationState>):Promise<void>{
  if(!vscode.workspace.isTrusted)throw new Error('Trust this workspace before reviewing recovery.');
  const roots=vscode.workspace.workspaceFolders??[],activeStore=store,activeSession=session;if(!roots.length||roots.some(root=>root.uri.scheme!=='file'))throw new Error('Verified-state recovery requires local workspace roots.');
  if(!activeStore||!activeSession||!recording)throw new Error('Start recording before reviewing recovery so current files can be preserved.');
  if(typeof targetSessionId!=='string'||!targetSessionId||!Number.isSafeInteger(sequence)||sequence<0)throw new Error('Invalid linked verification endpoint.');
  const workspaceId=workspaceIdentity(roots),patterns=vscode.workspace.getConfiguration('parallax').get<string[]>('excludePatterns',[]);
  if(activeStore.workspaceId!==workspaceId)throw new Error('Workspace context changed before recovery.');
  const current=()=>shuttingDown||deactivated||store!==activeStore||session!==activeSession||!recording||
   workspaceIdentity(vscode.workspace.workspaceFolders??[])!==workspaceId||!verificationExclusionsMatch(patterns);
  const uris=roots.map(root=>root.uri.toString());
  const omissions={paths:[] as string[],suppressed:0};
  const references=await assertVerifiedWorkspaceLineage(activeStore,targetSessionId,sequence,expected,patterns,uris,current,value=>{omissions.paths=value.paths;omissions.suppressed=value.suppressed;});
  if(current())throw new Error('Workspace context changed before recovery.');
  const target=await activeStore.getSession(targetSessionId),latest=await activeStore.eventPage(targetSessionId,Number.MAX_SAFE_INTEGER,1);if(!target||!latest.length||sequence>latest[0]!.sequence)throw new Error('The linked verification endpoint is no longer available.');
  const events=await activeStore.eventsBetween(targetSessionId,sequence,latest[0]!.sequence,5000);if(current())throw new Error('Workspace context changed before the recovery preview.');
  await this.restoreWorkspaceAt(events,sequence,targetSessionId,{references,prefixes:verificationRootPrefixes(uris),omissions});
 }
 private async restoreWorkspaceAt(events:HistoryEvent[],sequence:number,targetSessionOverride?:string,
  verified?:{references:ReadonlyMap<string,string>;prefixes:readonly string[];omissions?:{paths:string[];suppressed:number}}):Promise<void>{
  const activeStore=store,activeSession=session,journalStore=restoreJournalStore,restoreContext:RestoreExecutionContext={historyStore:activeStore,session:activeSession,journalStore,generation:workspaceGeneration,rootSignature:workspaceRootSignature(vscode.workspace.workspaceFolders??[])},isContextCurrent=():boolean=>!deactivated&&!shuttingDown&&recording&&restoreExecutionContextMatches(restoreContext,{historyStore:store,session,journalStore:restoreJournalStore,generation:workspaceGeneration,rootSignature:workspaceRootSignature(vscode.workspace.workspaceFolders??[])});
  if(!activeStore||!activeSession||!journalStore||!isContextCurrent())throw new Error('Start recording before restoring so current files can be preserved.');
  for(const event of events){if(event.path)assertSafeRestorePath(event.path);if(event.oldPath)assertSafeRestorePath(event.oldPath);}
  const targetSession=targetSessionOverride??viewedSessionId??activeSession.id,patterns=vscode.workspace.getConfiguration('parallax').get<string[]>('excludePatterns',[]);
  // Verified recovery must use the exact replayed references bound to the
  // verification fingerprint. A newer snapshot is only an accelerator and may
  // disagree with that replay even when its own checksum is valid.
  const baseline=verified?{entries:[...verified.references],omittedPaths:[...(verified.omissions?.paths.map(name=>`${name} (excluded)`)??[]),...(verified.omissions?.suppressed?[`${verified.omissions.suppressed} excluded path name(s) withheld from this preview.`]:[])],omissionsTruncated:false}:
   await workspaceReferenceReader.read(activeStore,targetSession,sequence,()=>!isContextCurrent()||!verificationExclusionsMatch(patterns));
  const refs=new Map(baseline.entries);
  if(!isContextCurrent())throw new Error('Workspace roots changed while preparing the restore preview.');if(!verificationExclusionsMatch(patterns))throw new Error('Exclusion settings changed while preparing the restore preview. No preview was opened.');
  const paths=verified?verifiedRecoveryPaths(refs,events,verified.prefixes,patterns):
   new Set<string>([...refs.keys(),...events.flatMap(e=>[e.path,e.oldPath].filter((p):p is string=>!!p))]);
  if(verified)for(const name of paths)if(!isVerifiedWorkspacePath(name,verified.prefixes))throw new Error('Invalid verification recovery root path.');
  const verifiedVisible=verified?createHistoricalPathVisibility(patterns,verified.prefixes):undefined;
  const groups=new Map<string,{root:string;folderUri:string;entries:WorkspaceRestoreEntry[];historyPaths:string[];current:(string|undefined)[]}>(),previews:string[]=[],omitted:string[]=[...baseline.omittedPaths];if(baseline.omissionsTruncated)omitted.push('Additional unsupported or unsafe paths were omitted from this preview.');
  for(const historyPath of [...paths].sort()){
   if(!isContextCurrent())throw new Error('Workspace roots changed while preparing the restore preview.');if(!verificationExclusionsMatch(patterns))throw new Error('Exclusion settings changed while preparing the restore preview. No preview was opened.');
   if(verifiedVisible&&!verifiedVisible(historyPath))continue;
   const location=historyLocation(historyPath);if(!location||location.folder.uri.scheme!=='file'){omitted.push(historyPath);continue;}const {folder,relative:rel}=location;if(isRestorePathExcluded(rel,patterns)){omitted.push(`${historyPath} (excluded)`);continue;}
   const current=await readRestoreCurrentFile(folder.uri.fsPath,rel);if(!isContextCurrent())throw new Error('Workspace roots changed while preparing the restore preview.');if(!verificationExclusionsMatch(patterns))throw new Error('Exclusion settings changed while preparing the restore preview. No preview was opened.');
    const targetHash=refs.get(historyPath),historical=targetHash?await activeStore.getContent(targetHash):undefined,currentHash=current===undefined?undefined:hashContent(current);if(!isContextCurrent())throw new Error('Workspace roots changed while preparing the restore preview.');if(!verificationExclusionsMatch(patterns))throw new Error('Exclusion settings changed while preparing the restore preview. No preview was opened.');assertRestoreContentsPassSecretDetection(current,historical);if(currentHash===targetHash)continue;
   const group=groups.get(folder.uri.fsPath)??{root:folder.uri.fsPath,folderUri:folder.uri.toString(),entries:[],historyPaths:[],current:[]};group.entries.push({path:rel,expectedCurrentHash:currentHash,historicalContent:historical});group.historyPaths.push(historyPath);group.current.push(current);groups.set(folder.uri.fsPath,group);
   previews.push(`${currentHash===undefined?'+':historical===undefined?'-':'~'} ${historyPath}\n${compareText(current??'',historical??'',rel).patch}`);
  }
  if(process.env.PARALLAX_TEST_HOOKS==='true'&&testRestoreExclusionChangePath){const historyPath=testRestoreExclusionChangePath;testRestoreExclusionChangePath=undefined;const currentPatterns=vscode.workspace.getConfiguration('parallax').get<string[]>('excludePatterns',[]);if(!currentPatterns.includes(historyPath))await vscode.workspace.getConfiguration('parallax').update('excludePatterns',[...currentPatterns,historyPath],vscode.ConfigurationTarget.Workspace);}
  if(!isContextCurrent())throw new Error('Workspace roots changed while preparing the restore preview.');if(!verificationExclusionsMatch(patterns))throw new Error('Exclusion settings changed while preparing the restore preview. No preview was opened.');const planned=[...groups.values()];const count=planned.reduce((n,g)=>n+g.entries.length,0);if(!count){vscode.window.showInformationMessage('No eligible file changes to restore.');return;}
  const document=await vscode.workspace.openTextDocument({language:'diff',content:`Restore recorded files preview at sequence ${sequence}\n${count} file(s) will change. Only files observed in Parallax history are managed; other workspace files remain untouched.\n${omitted.length?`\nUnavailable or excluded paths left untouched:\n${omitted.join('\n')}\n`:''}\n${previews.join('\n\n')}`});if(!isContextCurrent())throw new Error('Workspace roots changed before the restore preview was displayed.');if(!verificationExclusionsMatch(patterns))throw new Error('Exclusion settings changed before the restore preview was displayed. No preview was opened.');await vscode.window.showTextDocument(document,{preview:true});if(!isContextCurrent()){await vscode.window.showWarningMessage('Workspace roots changed while the restore preview was open. No files were changed.');return;}
  const confirmation=await vscode.window.showWarningMessage(`Restore ${count} recorded text files? Unrecorded and excluded files remain untouched. Current contents will be recorded first.`,{modal:true},'Restore Recorded Files');if(confirmation!=='Restore Recorded Files')return;if(!isContextCurrent()){await vscode.window.showWarningMessage('Workspace roots changed during restore confirmation. No files were changed and no restore journal was written.');return;}
  await vscode.window.withProgress({location:vscode.ProgressLocation.Notification,title:'Restoring recorded files',cancellable:true},async(progress,token)=>schedule(async()=>{
    progress.report({message:'Checking current files'});
   const livePatterns=vscode.workspace.getConfiguration('parallax').get<string[]>('excludePatterns',[]);for(const group of planned)for(const entry of group.entries)if(isRestorePathExcluded(entry.path,livePatterns))throw new Error('Workspace restore stopped because a path is now excluded. No files or history were changed.');
    if(!isContextCurrent()){await vscode.window.showWarningMessage('Workspace roots changed before restore could start. No files were changed and no restore journal was written.');throw new Error('Workspace roots changed during restore confirmation.');}if(token.isCancellationRequested)throw new Error('Workspace restore cancelled');const verifiedGroups:typeof planned=[];for(const group of planned){const verifiedCurrent:(string|undefined)[]=[];for(let i=0;i<group.entries.length;i++){if(token.isCancellationRequested)throw new Error('Workspace restore cancelled');if(!isContextCurrent())throw new Error('Workspace roots changed while verifying restore contents.');const entry=group.entries[i]!,latest=await readRestoreCurrentFile(group.root,entry.path),latestHash=latest===undefined?undefined:hashContent(latest);if(latestHash!==entry.expectedCurrentHash)throw new Error('A workspace file changed after the restore preview; refresh and try again.');assertRestoreContentsPassSecretDetection(latest,entry.historicalContent);verifiedCurrent.push(latest);}verifiedGroups.push({...group,current:verifiedCurrent});}const transactionId=randomUUID(),journalEntries=[] as {folderUri:string;path:string;temporaryPath:string;beforeHash:string|null;targetHash:string|null}[];for(const group of verifiedGroups)for(let i=0;i<group.entries.length;i++){if(token.isCancellationRequested)throw new Error('Workspace restore cancelled');if(!isContextCurrent())throw new Error('Workspace roots changed while preparing restore metadata.');const entry=group.entries[i]!,content=group.current[i],beforeHash=content===undefined?null:await activeStore.storeContent(content),targetHash=entry.historicalContent===undefined?null:await activeStore.storeContent(entry.historicalContent);if(content!==undefined){if(!isContextCurrent())throw new Error('Workspace roots changed while preparing restore metadata.');await record({kind:'save',path:group.historyPaths[i],contentHash:beforeHash!},true);}journalEntries.push({folderUri:group.folderUri,path:entry.path,temporaryPath:restoreTemporaryPath(entry.path,transactionId),beforeHash,targetHash});}
   if(!isContextCurrent())throw new Error('Workspace roots changed while preparing restore metadata. No files were changed and no restore journal was written.');await journalStore.write({transactionId,workspaceId:activeStore.workspaceId,sessionId:activeSession.id,createdAt:Date.now(),entries:journalEntries});
   const restorePolicyCurrent=()=>isContextCurrent()&&verificationExclusionsMatch(patterns);
   await restoreWorkspaceGroups(verifiedGroups.map(group=>({rootPath:group.root,entries:group.entries,beforeContents:group.current})),{isCancelled:()=>token.isCancellationRequested||!restorePolicyCurrent(),canRollback:restorePolicyCurrent,transactionId,onProgress:restoreProgressReporter(progress)});
   if(!restorePolicyCurrent())throw new Error('Workspace context or exclusions changed during restore. The recovery journal was retained.');
   if(!isContextCurrent()){await vscode.window.showWarningMessage('Workspace roots changed while restore was applying. The recovery journal was retained; reopen the original workspace to review it.');throw new Error('Workspace roots changed while applying restore.');}for(const group of verifiedGroups)for(let i=0;i<group.entries.length;i++){if(!isContextCurrent()){await vscode.window.showWarningMessage('Workspace roots changed while restore history was being saved. The recovery journal was retained; reopen the original workspace to review it.');throw new Error('Workspace roots changed while persisting restore history.');}const item=group.entries[i]!,historyPath=group.historyPaths[i];if(item.historicalContent===undefined){lastHash.delete(historyPath);await record({kind:'delete',path:historyPath,metadata:{operation:'parallax-recovery'}});}else{const hash=await activeStore.storeContent(item.historicalContent);if(!isContextCurrent()){await vscode.window.showWarningMessage('Workspace roots changed while restore history was being saved. The recovery journal was retained; reopen the original workspace to review it.');throw new Error('Workspace roots changed while persisting restore history.');}lastHash.set(historyPath,hash);await record({kind:'modify',path:historyPath,contentHash:hash,previousHash:item.expectedCurrentHash,metadata:{operation:'parallax-recovery'}});}}
   await journalStore.clear(transactionId);
   this.view?.webview.postMessage({type:'restore-result',message:`Restored ${count} files.`});
  }));
 }
 private async sendHistory():Promise<void>{
  const generation=++this.historyGeneration;await sessionReady;const currentStore=store;if(!currentStore)return;
  const sessionPage=await currentStore.sessionsPage(100),sessions=[...sessionPage.items];
  if(!viewedSessionId)viewedSessionId=session?.id??sessions[0]?.id;const currentSession=viewedSessionId;
  if(currentSession&&!sessions.some(item=>item.id===currentSession)){const selected=await currentStore.getSession(currentSession);if(selected)sessions.push(selected);}
  const checkpointPage=currentSession?await currentStore.sessionCheckpointsPage(currentSession,100):
   {items:[],hasMore:false,complete:true,nextCursor:undefined};
   const [events,taskActivity,diagnosticActivity,agentActivity,boundaries]=await Promise.all([currentSession?currentStore.eventPage(currentSession,Number.MAX_SAFE_INTEGER,100):Promise.resolve([]),currentSession?readTaskActivityTimeline(this.context,currentStore.workspaceId,currentSession):Promise.resolve({runs:[],truncated:false,unavailable:false}),currentSession?readDiagnosticActivityTimeline(this.context,currentStore.workspaceId,currentSession):Promise.resolve({observations:[],truncated:false,unavailable:false}),readAgentActivityTimeline(this.context,currentStore.workspaceId),readAgentBoundaryView(this.context,currentStore.workspaceId)]);
  if(generation!==this.historyGeneration||store!==currentStore||viewedSessionId!==currentSession)return;
  const roots=vscode.workspace.workspaceFolders??[],projectName=vscode.workspace.name||(roots.length===1?roots[0]!.name:`${roots.length} folders`);if(!this.view)return;
   this.view.webview.postMessage({type:'history',events,hasMore:events.length===100,checkpoints:checkpointPage.items,checkpointCatalogVersion:1,checkpointHasMore:checkpointPage.hasMore,checkpointNextCursor:checkpointPage.nextCursor,sessions,sessionCatalogVersion:1,sessionCatalogId:currentStore.workspaceId,sessionHasMore:sessionPage.hasMore,sessionNextCursor:sessionPage.nextCursor,viewedSessionId:currentSession,activeSessionId:session?.id,catalogIncomplete:!sessionPage.complete||!checkpointPage.complete,recording,projectName,taskActivitySchemaVersion:1,taskActivities:taskActivity.runs.map(run=>({runId:run.runId,sessionId:run.sessionId,taskCategory:run.taskCategory,startedAt:run.startedAt,...(run.endedAt!==undefined?{endedAt:run.endedAt}:{}),...(run.durationMs!==undefined?{durationMs:run.durationMs}:{}),outcome:run.outcome,...(run.exitCode!==undefined?{exitCode:run.exitCode}:{})})),taskActivitiesTruncated:taskActivity.truncated,taskActivityUnavailable:taskActivity.unavailable,diagnosticActivitySchemaVersion:1,diagnosticObservations:diagnosticActivity.observations.map(item=>({observationId:item.observationId,sessionId:item.sessionId,observedAt:item.observedAt,sampledUris:item.sampledUris,diagnostics:item.diagnostics,truncated:item.truncated})),diagnosticObservationsTruncated:diagnosticActivity.truncated,diagnosticActivityUnavailable:diagnosticActivity.unavailable,agentBoundarySchemaVersion:1,agentBoundaries:recentAgentBoundaryView(boundaries.rows),agentBoundariesUnavailable:boundaries.unavailable,agentActivitySchemaVersion:1,agentTurns:agentActivity.turns.map(turn=>({startedAt:turn.startedAt,...(turn.endedAt!==undefined?{endedAt:turn.endedAt}:{}),...(turn.durationMs!==undefined?{durationMs:turn.durationMs}:{}),state:turn.state})),agentTurnsTruncated:agentActivity.truncated,agentActivityUnavailable:agentActivity.unavailable,agentCaptureEnabled:vscode.workspace.getConfiguration('parallax').get<boolean>('blackBoxAgentCaptureEnabled',false)});
  if(this.investigation&&(this.investigation.history!==currentStore||this.investigation.data.sessionId!==currentSession||!historicalAccessMatches(this.investigation.policy)))this.investigation=undefined;
  const selected=this.investigation;
  this.view.webview.postMessage({type:'regression-state',sessionId:currentSession,investigation:selected?{
   ...selected.data,changes:selected.data.changes.map(change=>({...change,attribution:selected.attribution?.[change.id]}))
  }:undefined});
  this.postedHistorySession=currentSession;
  const focus=this.pendingFocus;if(focus&&focus.sessionId===currentSession){const before=focus.sequence===Number.MAX_SAFE_INTEGER?Number.MAX_SAFE_INTEGER:focus.sequence+1,page=await currentStore.eventPage(focus.sessionId,before,100);if(generation!==this.historyGeneration||store!==currentStore||viewedSessionId!==currentSession||this.pendingFocus!==focus)return;this.pendingFocus=undefined;this.view?.webview.postMessage({type:'history-focus',sessionId:focus.sessionId,sequence:focus.sequence,requireTarget:focus.requireTarget,events:page,hasMore:page.length===100});}
 }
}
function restoreProgressReporter(progress:vscode.Progress<{message?:string;increment?:number}>):(completed:number,total:number)=>void{
 let reported=0;return(completed,total)=>{if(!total)return;const percent=Math.floor(completed*100/total);
  if(percent>reported){progress.report({message:`${completed} of ${total} files applied`,increment:percent-reported});reported=percent;}
 };
}

export function deactivate():Promise<void> { return shutdown(); }
