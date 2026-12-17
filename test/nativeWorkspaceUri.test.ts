import * as assert from 'assert';
import { isLinuxExperimentWorkspace, isNativeWorkspaceUri } from '../src/core/nativeWorkspaceUri';

describe('native workspace URI eligibility', () => {
  it('preserves local file URI support', () => {
    assert.equal(isNativeWorkspaceUri({ scheme: 'file', authority: '' }, undefined, 'win32', undefined), true);
  });

  it('allows WSL filesystem URIs only in a Linux WSL extension host', () => {
    const uri = { scheme: 'vscode-remote', authority: 'wsl+Ubuntu' };
    assert.equal(isNativeWorkspaceUri(uri, 'wsl', 'linux', 'Ubuntu'), true);
    assert.equal(isNativeWorkspaceUri(uri, 'wsl', 'linux', 'ubuntu'), true);
    assert.equal(isNativeWorkspaceUri(uri, 'wsl', 'win32', 'Ubuntu'), false);
    assert.equal(isNativeWorkspaceUri(uri, 'ssh-remote', 'linux', 'Ubuntu'), false);
    assert.equal(isNativeWorkspaceUri(uri, undefined, 'linux', 'Ubuntu'), false);
    assert.equal(isNativeWorkspaceUri(uri, 'wsl', 'linux', undefined), false);
    assert.equal(isNativeWorkspaceUri(uri, 'wsl', 'linux', 'Other'), false);
    assert.equal(isNativeWorkspaceUri({ ...uri, authority: 'ssh-remote+host' }, 'wsl', 'linux', 'Ubuntu'), false);
    assert.equal(isNativeWorkspaceUri({ ...uri, authority: 'wsl+../other' }, 'wsl', 'linux', '../other'), false);
    assert.equal(isNativeWorkspaceUri({ ...uri, scheme: 'untitled' }, 'wsl', 'linux', 'Ubuntu'), false);
  });

  it('restricts isolated experiments to local Linux or the matching WSL authority', () => {
    const local = { scheme: 'file', authority: '', fsPath: '/home/user/project' };
    const wsl = { ...local, scheme: 'vscode-remote', authority: 'wsl+Ubuntu' };
    assert.equal(isLinuxExperimentWorkspace(local, undefined, 'linux', undefined), true);
    assert.equal(isLinuxExperimentWorkspace(local, 'wsl', 'linux', 'Ubuntu'), true);
    assert.equal(isLinuxExperimentWorkspace(wsl, 'wsl', 'linux', 'Ubuntu'), true);
    assert.equal(isLinuxExperimentWorkspace(wsl, 'wsl', 'linux', 'ubuntu'), true);
    for (const [uri, remote, platform, distro] of [
      [local, 'ssh-remote', 'linux', undefined], [local, 'wsl', 'linux', undefined],
      [local, 'wsl', 'linux', '../other'], [{ ...local, authority: 'server' }, 'wsl', 'linux', 'Ubuntu'],
      [{ ...local, authority: 'server' }, undefined, 'linux', undefined],
      [{ ...local, fsPath: 'relative' }, undefined, 'linux', undefined],
      [wsl, undefined, 'linux', 'Ubuntu'], [wsl, 'wsl', 'win32', 'Ubuntu'],
      [wsl, 'wsl', 'linux', undefined], [wsl, 'wsl', 'linux', 'Other'],
      [{ ...wsl, authority: 'ssh-remote+host' }, 'ssh-remote', 'linux', 'Ubuntu'],
      [{ ...wsl, authority: 'wsl+../other' }, 'wsl', 'linux', '../other']
    ] as const) assert.equal(isLinuxExperimentWorkspace(uri, remote, platform, distro), false);
  });
});
