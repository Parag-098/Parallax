import * as fs from 'fs/promises';
import * as path from 'path';
import { randomUUID } from 'crypto';

/** Publish a complete sidecar while the caller holds its writer lock.
 * A crash before rename leaves the previous file intact. On platforms that
 * support directory synchronization, also persist the renamed directory entry.
 */
export async function publishDurableSidecar(
  file: string, content: string, authorized?: () => Promise<boolean>,
): Promise<boolean> {
  const temp = `${file}.${randomUUID()}.tmp`;
  let created = false;
  try {
    const handle = await fs.open(temp, 'wx', 0o600);
    created = true;
    try {
      await handle.writeFile(content, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (authorized && !await authorized()) return false;
    await fs.rename(temp, file);
    created = false;
    if (process.platform !== 'win32') {
      const directory = await fs.open(path.dirname(file), 'r');
      try {
        try { await directory.sync(); }
        catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code !== 'EINVAL' && code !== 'ENOTSUP' && code !== 'EBADF') throw error;
        }
      } finally { await directory.close(); }
    }
    return true;
  } finally {
    if (created) await fs.unlink(temp).catch(() => undefined);
  }
}
