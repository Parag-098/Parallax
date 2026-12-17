import * as vscode from 'vscode';
import { extensionSettingsQuery } from './core/extensionSettings';
import { recordingGuideChoices } from './core/onboarding';

const SEEN_KEY = 'parallax.onboardingSeen.v1';
let automaticIntroduction: Promise<void> | undefined;

/** Show a local first-use introduction. Recording settings remain unchanged. */
export async function showParallaxOnboarding(context: vscode.ExtensionContext, automatic = false, recordingAllowed:()=>boolean=()=>true): Promise<void> {
  if (automatic) {
    if (!automaticIntroduction) {
      automaticIntroduction = showIntroduction(context, true, recordingAllowed).finally(() => { automaticIntroduction = undefined; });
    }
    return automaticIntroduction;
  }
  return showIntroduction(context, false, recordingAllowed);
}

async function showIntroduction(context: vscode.ExtensionContext, automatic: boolean, recordingAllowed:()=>boolean): Promise<void> {
  if (automatic) {
    if (!vscode.workspace.isTrusted || !vscode.workspace.workspaceFolders?.length || context.globalState.get<boolean>(SEEN_KEY)) return;
    await context.globalState.update(SEEN_KEY, true);
    const choice = await vscode.window.showInformationMessage(
      'Welcome to Parallax. Text-file history is recorded locally when recording is enabled.',
      'Explore Parallax', 'Privacy settings'
    );
    if (choice === 'Privacy settings') {
      await showRecordingGuide(context, recordingAllowed);
      return;
    }
    if (choice !== 'Explore Parallax') return;
  }
  const choices = [
    { label: 'Open History', description: 'Inspect recorded sessions and file versions', command: 'parallax.openTimeline' },
    { label: 'Search History', description: 'Find recorded events and checkpoints', command: 'parallax.searchHistory' },
    { label: 'Recording Settings', description: 'Review exclusions, storage and recording controls', command: 'recording-guide' },
    { label: 'Privacy and Safety Guide', description: 'Read the bundled local guide', command: 'guide' }
  ];
  const selected = await vscode.window.showQuickPick(choices, { title: 'Get Started with Parallax', placeHolder: 'Choose a workflow or review privacy settings' });
  if (!selected) return;
  if (selected.command === 'recording-guide') {
    await showRecordingGuide(context, recordingAllowed);
  } else if (selected.command === 'guide') {
    const document = await vscode.workspace.openTextDocument(vscode.Uri.joinPath(context.extensionUri, 'GETTING_STARTED.md'));
    await vscode.window.showTextDocument(document, { preview: true });
  } else {
    await vscode.commands.executeCommand(selected.command);
  }
}

async function showRecordingGuide(context: vscode.ExtensionContext, recordingAllowed:()=>boolean): Promise<void> {
  const canControlRecording = recordingAllowed() && vscode.workspace.isTrusted && !!vscode.workspace.workspaceFolders?.length;
  const choice = await vscode.window.showQuickPick(recordingGuideChoices(canControlRecording), {
    title: 'Parallax recording controls',
    placeHolder: canControlRecording ? 'Review privacy or choose a recording action' : 'Open a trusted workspace to use recording controls',
  });
  if (!choice) return;
  const settings = extensionSettingsQuery(context.extension.packageJSON);
  switch (choice.action) {
    case 'exclusions':
      await vscode.commands.executeCommand('workbench.action.openSettings', `${settings} parallax.excludePatterns`);
      break;
    case 'settings':
      await vscode.commands.executeCommand('workbench.action.openSettings', settings);
      break;
    case 'start':
    case 'stop':
      if (!recordingAllowed() || !vscode.workspace.isTrusted || !vscode.workspace.workspaceFolders?.length) {
        await vscode.window.showWarningMessage('Open a trusted workspace before changing recording controls.');
        return;
      }
      await vscode.commands.executeCommand(choice.action === 'start' ? 'parallax.startRecording' : 'parallax.stopRecording');
      break;
  }
}
