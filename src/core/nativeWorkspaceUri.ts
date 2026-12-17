import * as path from 'path';

/** Filesystem access is supported only where the extension host owns the path. */
export function isNativeWorkspaceUri(
  uri: { scheme: string; authority: string },
  remoteName: string | undefined,
  hostPlatform: NodeJS.Platform,
  wslDistribution: string | undefined
): boolean {
  if (uri.scheme === 'file') return true;
  return uri.scheme === 'vscode-remote' && remoteName === 'wsl' && hostPlatform === 'linux'
    && !!wslDistribution && !/[/\\]/.test(wslDistribution)
    && uri.authority.toLowerCase() === `wsl+${wslDistribution}`.toLowerCase();
}

/** Restrict the Linux isolation provider to local Linux or the matching WSL host. */
export function isLinuxExperimentWorkspace(
  uri: { scheme: string; authority: string; fsPath: string },
  remoteName: string | undefined,
  hostPlatform: NodeJS.Platform,
  wslDistribution: string | undefined
): boolean {
  if (hostPlatform !== 'linux' || !path.posix.isAbsolute(uri.fsPath)) return false;
  if (remoteName === undefined) return uri.scheme === 'file' && uri.authority === '';
  // VS Code maps the remote workspace to a native file URI inside the WSL host.
  if (remoteName === 'wsl' && uri.scheme === 'file' && uri.authority === '') {
    return !!wslDistribution && !/[/\\\u0000-\u001f]/.test(wslDistribution);
  }
  return uri.scheme === 'vscode-remote' &&
    isNativeWorkspaceUri(uri, remoteName, hostPlatform, wslDistribution);
}
