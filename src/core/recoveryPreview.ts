import * as path from 'path';
import { Worker } from 'node:worker_threads';
import { MAX_SELECTIVE_RECOVERY_CONTENT_BYTES, MAX_SELECTIVE_RECOVERY_HUNKS } from './selectiveRecovery';

export interface RecoveryPreviewCounts {
  hunkCount: number;
  addedLines: number;
  removedLines: number;
}

/** Run the selective planner with bounded memory, time and cancellation. */
export class RecoveryPreviewPlanner {
  private cancelActive?: () => void;
  private disposed = false;

  dispose(): void {
    this.disposed = true;
    this.cancelActive?.();
  }

  async summarize(current: string, target: string, isCancelled: () => boolean): Promise<RecoveryPreviewCounts> {
    if (this.disposed || isCancelled()) throw new Error('Inspection cancelled');
    if (this.cancelActive) throw new Error('A recovery preview is already running');
    if (Buffer.byteLength(current, 'utf8') > MAX_SELECTIVE_RECOVERY_CONTENT_BYTES ||
      Buffer.byteLength(target, 'utf8') > MAX_SELECTIVE_RECOVERY_CONTENT_BYTES)
      throw new Error('Recovery preview exceeds its content limit');
    if (current === target) return { hunkCount: 0, addedLines: 0, removedLines: 0 };
    const worker = new Worker(path.join(__dirname, 'recoveryPreviewWorker.js'), {
      workerData: { current, target }, resourceLimits: { maxOldGenerationSizeMb: 128, stackSizeMb: 4 },
    });
    return new Promise<RecoveryPreviewCounts>((resolve, reject) => {
      let settled = false;
      const finish = (error?: Error, result?: RecoveryPreviewCounts): void => {
        if (settled) return;
        settled = true;
        clearInterval(poll); clearTimeout(deadline);
        void worker.terminate().catch(() => undefined).then(() => {
          this.cancelActive = undefined;
          if (error) reject(error);
          else if (result) resolve(result);
          else reject(new Error('Recovery preview failed'));
        });
      };
      const cancel = (): void => finish(new Error('Inspection cancelled'));
      const poll = setInterval(() => { if (isCancelled()) cancel(); }, 25);
      const deadline = setTimeout(() => finish(new Error('Recovery preview exceeded its time limit')), 10000);
      this.cancelActive = cancel;
      worker.once('message', (value: unknown) => {
        if (this.disposed || isCancelled()) { cancel(); return; }
        if (!value || typeof value !== 'object') { finish(); return; }
        const result = value as Partial<RecoveryPreviewCounts> & { ok?: boolean };
        if (result.ok !== true || !Number.isSafeInteger(result.hunkCount) || result.hunkCount! < 1 ||
          result.hunkCount! > MAX_SELECTIVE_RECOVERY_HUNKS ||
          !Number.isSafeInteger(result.addedLines) || result.addedLines! < 0 ||
          !Number.isSafeInteger(result.removedLines) || result.removedLines! < 0) { finish(); return; }
        finish(undefined, { hunkCount: result.hunkCount!, addedLines: result.addedLines!, removedLines: result.removedLines! });
      });
      worker.once('error', () => finish());
      worker.once('exit', () => finish());
      if (this.disposed || isCancelled()) cancel();
    });
  }
}
