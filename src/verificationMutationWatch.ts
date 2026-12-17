import * as vscode from 'vscode';
import { isRestorePathExcluded } from './core/excludes';
import { VerificationMutationEvidence, VerificationMutationObserver } from './core/verificationEvidence';
import { verificationWatchRelativePath } from './core/verificationWatchPath';

/** Observe delivered notifications during a confirmed verification run. */
export function watchVerificationMutations(roots: readonly vscode.WorkspaceFolder[]) {
  const observer = new VerificationMutationObserver(), resources: vscode.Disposable[] = [];
  const patterns = vscode.workspace.getConfiguration('parallax').get<string[]>('excludePatterns', []);
  const watchedRoots = roots.slice(0, 64);
  const rootIds = new Set(watchedRoots.map(root => root.uri.toString()));
  observer.start();
  const relevant = (uri: vscode.Uri, root: vscode.WorkspaceFolder): boolean => {
    if (uri.scheme !== root.uri.scheme || uri.authority !== root.uri.authority ||
      vscode.workspace.getWorkspaceFolder(uri)?.uri.toString() !== root.uri.toString()) return false;
    try { return !isRestorePathExcluded(verificationWatchRelativePath(root.uri,uri), patterns); }
    catch { observer.markIncomplete(); return false; }
  };
  if (roots.length > 64) observer.markIncomplete();
  for (const root of watchedRoots) {
    try {
      const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(root, '**/*'));
      resources.push(watcher);
      const onFile = (uri: vscode.Uri) => { if (relevant(uri, root)) observer.observeFileEvent(); };
      resources.push(watcher.onDidCreate(onFile));
      resources.push(watcher.onDidChange(onFile));
      resources.push(watcher.onDidDelete(onFile));
    } catch { observer.markIncomplete(); }
  }
  try {
    resources.push(vscode.workspace.onDidChangeTextDocument(event => {
      if (!event.contentChanges.length) return;
      const root = vscode.workspace.getWorkspaceFolder(event.document.uri);
      if (root && rootIds.has(root.uri.toString()) && relevant(event.document.uri, root)) observer.observeDocumentChange();
    }));
    resources.push(vscode.workspace.onDidChangeWorkspaceFolders(() => observer.markIncomplete()));
    resources.push(vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration('parallax.excludePatterns')) observer.markIncomplete();
    }));
  } catch { observer.markIncomplete(); }
  let result: VerificationMutationEvidence | undefined;
  const finish = (): VerificationMutationEvidence => {
    if (!result) {
      for (const resource of resources.reverse()) {
        try { resource.dispose(); } catch { observer.markIncomplete(); }
      }
      result = observer.stop();
    }
    return result;
  };
  return { finish, dispose: () => { finish(); } };
}
