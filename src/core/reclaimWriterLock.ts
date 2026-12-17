import * as fs from 'fs/promises';
import { constants } from 'fs';
import * as os from 'os';

type Snapshot = { dev: bigint; ino: bigint; size: bigint; mtimeNs: bigint; ctimeNs: bigint;
  owner?: { token?: unknown; pid?: unknown; host?: unknown } };

async function snapshot(file: string): Promise<Snapshot | undefined> {
  let handle;
  try { handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
  try {
    const before = await handle.stat({ bigint: true });
    if (!before.isFile() || before.nlink !== 1n || before.size > 1024n) return undefined;
    let owner: Snapshot['owner'];
    try { owner = JSON.parse(await handle.readFile('utf8')) as Snapshot['owner']; } catch { return undefined; }
    const after = await handle.stat({ bigint: true });
    if (!same(before, after)) return undefined;
    return { dev: after.dev, ino: after.ino, size: after.size, mtimeNs: after.mtimeNs, ctimeNs: after.ctimeNs, owner };
  } finally { await handle.close(); }
}

function same(a: Pick<Snapshot,'dev'|'ino'|'size'|'mtimeNs'|'ctimeNs'>,
  b: Pick<Snapshot,'dev'|'ino'|'size'|'mtimeNs'|'ctimeNs'> | undefined): boolean {
  return !!b && a.dev === b.dev && a.ino === b.ino && a.size === b.size &&
    a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

/** Reclaim only a verified dead local writer, while holding the recovery claim.
 * Ownerless locks and existing claims may belong to suspended processes.
 */
export async function reclaimDeadWriterLock(file: string, claim: string): Promise<void> {
  try { await fs.mkdir(claim); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') return; throw error; }
  const identity = await fs.lstat(claim, { bigint: true });
  try {
    const first = await snapshot(file);
    if (!first || typeof first.owner?.token !== 'string' || !first.owner.token ||
        first.owner.host !== os.hostname() || !Number.isSafeInteger(first.owner.pid) || Number(first.owner.pid) <= 0) return;
    let dead = false;
    try { process.kill(Number(first.owner.pid), 0); }
    catch (error) { dead = (error as NodeJS.ErrnoException).code === 'ESRCH'; }
    if (!dead) return;
    const current = await snapshot(file);
    const located = await fs.lstat(file, { bigint: true }).catch(() => undefined);
    const claimNow = await fs.lstat(claim, { bigint: true }).catch(() => undefined);
    if (same(first, current) && current?.owner?.token === first.owner.token && same(first, located) &&
        claimNow?.isDirectory() && !claimNow.isSymbolicLink() && claimNow.dev === identity.dev && claimNow.ino === identity.ino)
      await fs.unlink(file);
  } finally {
    const current = await fs.lstat(claim, { bigint: true }).catch(() => undefined);
    if (current?.isDirectory() && !current.isSymbolicLink() && current.dev === identity.dev && current.ino === identity.ino)
      await fs.rmdir(claim).catch(() => undefined);
  }
}
