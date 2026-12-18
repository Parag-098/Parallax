"""Inspect a local VSIX against the built workspace without extracting it."""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
from zipfile import ZipFile


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('vsix', type=Path)
    parser.add_argument('--report', type=Path)
    args = parser.parse_args()
    root = Path(__file__).resolve().parent.parent
    runtime_prefixes = ('out/', 'media/', 'resources/', 'node_modules/')
    forbidden = ('src/', 'test/', 'out/test/', 'out/src/', 'scripts/', 'docs/', 'artifacts/', '.github/', '.agents/')
    required = ('package.json', 'out/extension.js', 'out/core/changeImpactWorker.js',
                'out/core/temporalParserWorker.js', 'out/core/causalChangePlan.js',
                'out/core/semanticBindingHistory.js', 'out/core/semanticRecoveryWorker.js',
                'out/core/semanticLineageWorker.js', 'out/core/sidecarMaintenanceLease.js',
                'out/core/claudeHookSetup.js', 'out/core/claudeSessionBoundaries.js', 'out/agentHook.js',
                'out/copilotHook.js', 'out/clineHook.js', 'out/cursorHook.js',
                'out/core/copilotSessionBoundaries.js', 'out/core/clineTaskBoundaries.js',
                'out/core/cursorSessionBoundaries.js', 'out/core/mutationAttributionSources.js',
                'out/core/semanticRenameRecovery.js', 'out/core/semanticRecoveryInventory.js',
                'out/core/developmentMemoryEvidence.js', 'out/core/storageGarbageCollection.js',
                'out/core/verificationEvidence.js', 'out/core/verificationWatchPath.js', 'out/verificationMutationWatch.js',
                'out/core/historySidecarArchive.js', 'out/core/historyDeletionGeneric.js',
                'out/core/historicalTsInheritance.js', 'out/core/alembicMigrationRisk.js',
                'out/manage.js', 'out/historyArchive.js',
                'out/core/historySessionDeletion.js', 'out/core/historyDeletionVerification.js', 'out/core/historyDeletionDiagnostics.js',
                'out/core/historyDeletionUiPolicy.js', 'out/core/junitEvidence.js',
                'out/core/historicalTsResolution.js', 'out/core/activeHistoryMerge.js',
                'out/core/crossFileDeclarationCandidates.js', 'out/core/checkpointEvidence.js',
                'out/core/migrationRisk.js', 'out/onboarding.js', 'out/mergeHistory.js', 'media/main.js', 'media/style.css',
                'media/icon.svg', 'resources/linux-experiment.py', 'resources/causal-pytest.py',
                'resources/wsl-experiment-bridge.py', 'out/core/wslExperiment.js',
                'out/core/historicalTsProject.js', 'out/core/causalArchivePlan.js', 'out/core/manualTaskMaintenance.js',
                'out/core/windowsMaintenanceNative.js', 'out/core/windowsMaintenanceNativeSource.js',
                'out/core/restoreLinuxAnchored.js', 'out/core/windowsWorkspaceRestore.js',
                'out/core/windowsWorkspaceRestoreSource.js', 'out/core/windowsWorkspaceRestorePool.js',
                'out/core/workspaceReferenceProtocol.js', 'out/core/workspaceReferenceReader.js',
                'out/core/workspaceReferenceWorker.js')
    with ZipFile(args.vsix) as archive:
        names = archive.namelist()
        if len(names) != len(set(names)) or archive.testzip() is not None:
            raise ValueError('Duplicate or corrupt archive entry')
        relative = []
        for name in names:
            if not name.startswith('extension/') or name.endswith('/'):
                continue
            item = name[len('extension/'):]
            if PurePosixPath(item).is_absolute() or '..' in PurePosixPath(item).parts or '\\' in item:
                raise ValueError('Unsafe archive path')
            relative.append(item)
        missing = sorted(set(required) - set(relative))
        disallowed = [item for item in relative if item.startswith(forbidden) or item.endswith(('.map', '.pyc'))]
        if missing or disallowed:
            raise ValueError(f'Missing {missing}; forbidden {disallowed}')
        matched = 0
        for item in relative:
            if item.startswith(runtime_prefixes):
                if archive.read('extension/' + item) != (root / item).read_bytes():
                    raise ValueError('Runtime file differs: ' + item)
                matched += 1
        manifest = json.loads(archive.read('extension/package.json'))
        views = manifest['contributes']['views']['parallax']
        if not any(view.get('id') == 'parallax.timeline' and view.get('type') == 'webview' for view in views):
            raise ValueError('Missing history webview contribution')
    report = {'file': str(args.vsix), 'entries': len(names), 'bytes': args.vsix.stat().st_size,
              'sha256': hashlib.sha256(args.vsix.read_bytes()).hexdigest(),
              'runtimeFilesMatched': matched, 'forbiddenEntries': disallowed, 'webviewContribution': 'webview'}
    output = json.dumps(report, indent=2) + '\n'
    if args.report:
        args.report.write_text(output, encoding='utf-8')
    print(output, end='')


if __name__ == '__main__':
    main()
