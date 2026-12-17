import { parentPort, workerData } from 'node:worker_threads';
import { createSelectiveRecoveryPlan } from './selectiveRecovery';

/** The worker returns counts only. Patch lines and source text stay in the worker. */
async function summarize(): Promise<void> {
  if (!parentPort) throw new Error('Recovery preview requires a worker');
  try {
    const { current, target } = workerData as { current: string; target: string };
    const plan = await createSelectiveRecoveryPlan(current, target);
    parentPort.postMessage({ ok: true, hunkCount: plan.hunks.length,
      addedLines: plan.hunks.reduce((sum, hunk) => sum + hunk.added, 0),
      removedLines: plan.hunks.reduce((sum, hunk) => sum + hunk.removed, 0) });
  } catch {
    parentPort.postMessage({ ok: false });
  } finally {
    parentPort.close();
  }
}
void summarize();
