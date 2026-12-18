import * as vscode from 'vscode';
import { isRestorePathExcluded } from './core/excludes';
import { VerificationMutationEvidence, VerificationMutationObserver } from './core/verificationEvidence';
import { isVerificationRootNotification, verificationWatchRelativePath } from './core/verificationWatchPath';
import { verificationMutationManifestPath } from './core/verificationMutationPath';
import { hashContent } from './core/content';

/** Observe delivered notifications during a confirmed verification run. */
export function watchVerificationMutations(roots: readonly vscode.WorkspaceFolder[], collectPaths=false) {
  const observer = new VerificationMutationObserver(collectPaths?(process.platform==='win32'?'win32':'posix'):undefined), resources: vscode.Disposable[] = [];
  const patterns = vscode.workspace.getConfiguration('parallax').get<string[]>('excludePatterns', []);
  const watchedRoots = roots.slice(0, 64);
  const rootIds = new Set(watchedRoots.map(root => root.uri.toString()));
  const namespaces=roots.map(root=>hashContent(root.uri.toString()).slice(0,12));
  const usablePaths=roots.length>0&&roots.length<=64&&rootIds.size===roots.length&&new Set(namespaces).size===roots.length&&roots.every(root=>root.uri.scheme==='file');
  observer.start();
  const relevant = (uri: vscode.Uri, root: vscode.WorkspaceFolder): string|undefined => {
    if (uri.scheme !== root.uri.scheme || uri.authority !== root.uri.authority ||
      vscode.workspace.getWorkspaceFolder(uri)?.uri.toString() !== root.uri.toString()) return undefined;
    if(isVerificationRootNotification(root.uri,uri))return undefined;
    try {
      const relative=verificationWatchRelativePath(root.uri,uri);
      return isRestorePathExcluded(relative, patterns)?undefined:relative;
    }
    catch { observer.markIncomplete(); return undefined; }
  };
  if (roots.length > 64) observer.markIncomplete();
  if (collectPaths&&!usablePaths) observer.markIncomplete();
  const manifestPath=(relative:string,root:vscode.WorkspaceFolder)=>collectPaths&&usablePaths?
    verificationMutationManifestPath(relative,root.uri.toString(),roots.length):undefined;
  for (const root of watchedRoots) {
    try {
      const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(root, '**/*'));
      resources.push(watcher);
      const onFile = (uri: vscode.Uri) => { const relative=relevant(uri,root);if(relative)observer.observeFileEvent(manifestPath(relative,root)); };
      resources.push(watcher.onDidCreate(onFile));
      resources.push(watcher.onDidChange(onFile));
      resources.push(watcher.onDidDelete(uri=>{
        if(isVerificationRootNotification(root.uri,uri))observer.markIncomplete();else onFile(uri);
      }));
    } catch { observer.markIncomplete(); }
  }
  try {
    resources.push(vscode.workspace.onDidChangeTextDocument(event => {
      if (!event.contentChanges.length) return;
      const root = vscode.workspace.getWorkspaceFolder(event.document.uri);
      if (root && rootIds.has(root.uri.toString())) {
        const relative=relevant(event.document.uri,root);
        if(relative)observer.observeDocumentChange(manifestPath(relative,root));
      }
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
