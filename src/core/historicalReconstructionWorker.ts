import { parentPort, workerData } from 'node:worker_threads';
import { createHash } from 'crypto';
import { reconstructAt } from './reconstruct';
import { HistoryStore } from './store';
import { CHECKPOINT_FILE_PAGE_SIZE, CheckpointFilePage, HistoricalReadOperation, MAX_CHECKPOINT_PATH_LENGTH, isSnapshotKey } from './historicalReadProtocol';
import { createHistoricalPathVisibility } from './historicalPathAccess';
import { reconstructInspectionFile } from './inspectionReconstruction';

interface ReadRequest {
  root: string;
  workspaceId: string;
  sessionId: string;
  operation: HistoricalReadOperation;
}

async function checkpointPage(store: HistoryStore, sessionId: string, operation: Extract<HistoricalReadOperation, { kind: 'checkpoint' }>): Promise<CheckpointFilePage> {
  const { sequence, offset, snapshotKey } = operation;
  if (!Number.isSafeInteger(sequence) || sequence < 0 || !Number.isSafeInteger(offset) || offset < 0 ||
    (offset > 0 && !isSnapshotKey(snapshotKey)) || (snapshotKey !== undefined && !isSnapshotKey(snapshotKey))) {
    throw new Error('Invalid checkpoint file page request');
  }
  const visible=createHistoricalPathVisibility(operation.excludePatterns,operation.rootPrefixes);
  const policyFingerprint=createHash('sha256').update(JSON.stringify([operation.excludePatterns,operation.rootPrefixes])).digest('hex');
  for await (const snapshot of store.snapshotCandidates(sessionId, sequence)) {
    const key = `${snapshot.sequence}:${createHash('sha256').update(`${snapshot.fingerprint}:${policyFingerprint}`).digest('hex')}`;
    if (snapshotKey !== undefined && snapshotKey !== key) throw new Error('Checkpoint snapshot or exclusions changed; reopen the checkpoint');
    const paths = Object.keys(snapshot.files);
    let count = 0, omittedPaths = 0;
    for (const file of paths) {
      if (!visible(file)) continue;
      if (file.length > MAX_CHECKPOINT_PATH_LENGTH) omittedPaths++;
      else paths[count++] = file;
    }
    paths.length = count;
    paths.sort();
    if (offset > paths.length) throw new Error('Invalid checkpoint file page offset');
    const end = Math.min(offset + CHECKPOINT_FILE_PAGE_SIZE, paths.length);
    return { files: paths.slice(offset, end), offset, ...(end < paths.length ? { nextOffset: end } : {}), snapshotKey: key, omittedPaths };
  }
  if (snapshotKey !== undefined) throw new Error('Checkpoint snapshot is no longer available; reopen the checkpoint');
  return { files: [], offset, omittedPaths: 0 };
}

async function read(): Promise<void> {
  if (!parentPort) throw new Error('Historical reconstruction requires a worker');
  try {
    const request = workerData as ReadRequest;
    const store = new HistoryStore(request.root, request.workspaceId, true);
    const operation = request.operation;
    if (operation.kind === 'file') {
      const content = operation.inspectionPolicy
        ? await reconstructInspectionFile(store, request.sessionId, operation.sequence, operation.filePath, operation.inspectionPolicy, operation.maxContentBytes)
        : await reconstructAt(store, request.sessionId, operation.sequence, operation.filePath, operation.maxContentBytes);
      parentPort.postMessage({ ok: true, kind: 'file', content });
    } else if (operation.kind === 'checkpoint') {
      const page = await checkpointPage(store, request.sessionId, operation);
      parentPort.postMessage({ ok: true, kind: 'checkpoint', page });
    } else throw new Error('Invalid historical read operation');
  } catch (error) {
    parentPort.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) });
  } finally {
    parentPort.close();
  }
}

void read();
