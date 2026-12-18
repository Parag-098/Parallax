import * as path from 'path';
import { Worker } from 'node:worker_threads';
import { HistoryStore } from './store';
import { CheckpointFilePage, HistoricalReadOperation, HistoricalReadValue, isCheckpointFilePage, isSnapshotKey } from './historicalReadProtocol';

export class HistoricalFileReadCancelledError extends Error {
  constructor() {
    super('Historical file read was cancelled');
    this.name = 'HistoricalFileReadCancelledError';
  }
}

interface ReadJob {
  root: string;
  workspaceId: string;
  sessionId: string;
  operation: HistoricalReadOperation;
  isCancelled: () => boolean;
  poll: NodeJS.Timeout;
  resolve: (content: HistoricalReadValue) => void;
  reject: (error: Error) => void;
}

type ReadResult = { ok: true; kind: 'file'; content?: string } |
  { ok: true; kind: 'checkpoint'; page: CheckpointFilePage } | { ok: false; error: string };
interface ActiveRead { job: ReadJob; worker: Worker; finishing: boolean; }

function validResult(value: unknown): value is ReadResult {
  if (!value || typeof value !== 'object') return false;
  const result = value as Partial<ReadResult>;
  if (result.ok === false) return typeof result.error === 'string';
  if (result.ok !== true) return false;
  if (result.kind === 'file') return result.content === undefined || typeof result.content === 'string';
  return result.kind === 'checkpoint' && isCheckpointFilePage(result.page);
}

/** Serializes local file reads so only one snapshot parser runs at a time. */
export class HistoricalFileReader {
  private readonly queue: ReadJob[] = [];
  private active?: ActiveRead;
  private disposed = false;

  read(store: HistoryStore, sessionId: string, sequence: number, filePath: string,
    maxContentBytes?: number, isCancelled: () => boolean = () => false, inspectionPolicy?:{patterns:string[];rootPrefixes:string[];singleRoot?:boolean}): Promise<string | undefined> {
    return this.enqueue(store, sessionId, { kind: 'file', sequence, filePath, maxContentBytes, inspectionPolicy }, isCancelled)
      .then(value => {
        if (typeof value === 'object') throw new Error('Invalid historical file response');
        return value;
      });
  }

  checkpointPage(store: HistoryStore, sessionId: string, sequence: number, offset = 0,
    snapshotKey?: string, isCancelled: () => boolean = () => false,
    excludePatterns: string[] = [], rootPrefixes: string[] = []): Promise<CheckpointFilePage> {
    if (!Number.isSafeInteger(sequence) || sequence < 0 || !Number.isSafeInteger(offset) || offset < 0 ||
      (offset > 0 && !isSnapshotKey(snapshotKey)) || (snapshotKey !== undefined && !isSnapshotKey(snapshotKey))) {
      return Promise.reject(new Error('Invalid checkpoint file page request'));
    }
    return this.enqueue(store, sessionId, { kind: 'checkpoint', sequence, offset, snapshotKey, excludePatterns, rootPrefixes }, isCancelled)
      .then(value => {
        if (!isCheckpointFilePage(value)) throw new Error('Invalid checkpoint file response');
        return value;
      });
  }

  private enqueue(store: HistoryStore, sessionId: string, operation: HistoricalReadOperation,
    isCancelled: () => boolean): Promise<HistoricalReadValue> {
    if (this.disposed || isCancelled()) return Promise.reject(new HistoricalFileReadCancelledError());
    // A new selection can supersede many requests before the polling timer runs.
    for (const job of [...this.queue]) this.cancel(job);
    if (this.active) this.cancel(this.active.job);
    if (this.queue.length >= 32) return Promise.reject(new Error('Too many historical file reads are pending'));
    return new Promise((resolve, reject) => {
      const job: ReadJob = {
        root: store.storageDirectory, workspaceId: store.workspaceId, sessionId, operation, isCancelled, resolve, reject,
        poll: setInterval(() => this.cancel(job), 25),
      };
      this.queue.push(job);
      this.startNext();
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const job of this.queue.splice(0)) {
      clearInterval(job.poll);
      job.reject(new HistoricalFileReadCancelledError());
    }
    if (this.active) void this.finish(this.active, new HistoricalFileReadCancelledError());
  }

  private cancel(job: ReadJob): void {
    if (!job.isCancelled()) return;
    if (this.active?.job === job) {
      void this.finish(this.active, new HistoricalFileReadCancelledError());
      return;
    }
    const index = this.queue.indexOf(job);
    if (index < 0) return;
    this.queue.splice(index, 1);
    clearInterval(job.poll);
    job.reject(new HistoricalFileReadCancelledError());
  }

  private startNext(): void {
    if (this.active || this.disposed) return;
    const job = this.queue.shift();
    if (!job) return;
    if (job.isCancelled()) {
      clearInterval(job.poll);
      job.reject(new HistoricalFileReadCancelledError());
      this.startNext();
      return;
    }
    let worker: Worker;
    try {
      worker = new Worker(path.join(__dirname, 'historicalReconstructionWorker.js'), {
        workerData: {
          root: job.root, workspaceId: job.workspaceId, sessionId: job.sessionId,
          operation: job.operation,
        },
      });
    } catch (error) {
      clearInterval(job.poll);
      job.reject(error instanceof Error ? error : new Error(String(error)));
      this.startNext();
      return;
    }
    const active: ActiveRead = { job, worker, finishing: false };
    this.active = active;
    worker.once('message', (value: unknown) => {
      if (!validResult(value)) void this.finish(active, new Error('Invalid historical reconstruction response'));
      else if (!value.ok) void this.finish(active, new Error(value.error));
      else if (value.kind !== job.operation.kind) void this.finish(active, new Error('Unexpected historical reconstruction response'));
      else void this.finish(active, undefined, value.kind === 'file' ? value.content : value.page);
    });
    worker.once('error', error => void this.finish(active, error));
    worker.once('exit', code => {
      if (!active.finishing) void this.finish(active, new Error(`Historical reconstruction worker exited without a result (code ${code})`));
    });
  }

  private async finish(active: ActiveRead, error?: Error, content?: HistoricalReadValue): Promise<void> {
    if (active.finishing || this.active !== active) return;
    active.finishing = true;
    clearInterval(active.job.poll);
    // Wait for termination before starting another worker, including on cancellation.
    await active.worker.terminate().catch(() => undefined);
    this.active = undefined;
    if (error) active.job.reject(error);
    else if (active.job.isCancelled() || this.disposed) active.job.reject(new HistoricalFileReadCancelledError());
    else active.job.resolve(content);
    this.startNext();
  }
}
