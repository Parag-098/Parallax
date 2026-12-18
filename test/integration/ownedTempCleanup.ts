import * as fs from 'fs/promises';

type Identity = { dev: bigint; ino: bigint };

export async function createOwnedTempDirectory(prefix: string): Promise<{ root: string; identity: Identity }> {
  const root = await fs.mkdtemp(prefix);
  const identity = await fs.lstat(root, { bigint: true });
  return { root, identity };
}

/** Remove only the directory created by the acceptance harness. */
export async function cleanupOwnedTempDirectory(root: string, owned: Identity,
  remove: (root: string, options: { recursive: true; force: true; maxRetries: number; retryDelay: number }) => Promise<void> = fs.rm): Promise<void> {
  const current = await fs.lstat(root, { bigint: true });
  if (!current.isDirectory() || current.isSymbolicLink() || current.dev !== owned.dev || current.ino !== owned.ino)
    throw new Error('Acceptance temporary directory changed; refusing cleanup');
  // VS Code can retain log handles briefly after its host exits. Bound retries
  // and propagate failures so the acceptance result reflects incomplete cleanup.
  await remove(root, { recursive: true, force: true, maxRetries: 1, retryDelay: 100 });
}

/** Attempt each independent cleanup even if another directory remains locked. */
export async function cleanupOwnedTempDirectories(directories: readonly { root: string; identity: Identity }[]): Promise<void> {
  const results = await Promise.allSettled(directories.map(({ root, identity }) => cleanupOwnedTempDirectory(root, identity)));
  const failure = results.find(result => result.status === 'rejected');
  if (failure?.status === 'rejected') throw failure.reason;
}

/** Preserve the host failure when cleanup also fails. */
export async function finishOwnedTempCleanup(cleanup: () => Promise<void>, primaryFailure?: { error: unknown }): Promise<void> {
  try { await cleanup(); }
  catch (cleanupError) {
    if (primaryFailure) throw new AggregateError([primaryFailure.error, cleanupError], 'Host verification and cleanup both failed');
    throw cleanupError;
  }
}
