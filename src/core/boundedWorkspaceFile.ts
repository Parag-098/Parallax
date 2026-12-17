import * as fs from 'fs/promises';
import { constants } from 'fs';
import * as path from 'path';
import { assertSafeRestorePath } from './pathSafety';
import { assertStableStorageIdentity, sameStableStorageIdentity } from './storageIdentity';

export type WorkspaceFileErrorCode = 'UNSAFE_PATH' | 'SIZE_LIMIT' | 'FILE_CHANGED';

export class WorkspaceFileError extends Error {
  constructor(public readonly code: WorkspaceFileErrorCode, message: string) {
    super(message);
    this.name = 'WorkspaceFileError';
  }
}

interface FileIdentity {
  dev: bigint;
  ino: bigint;
  size: bigint;
  mtimeNs: bigint;
  ctimeNs: bigint;
}

export interface WorkspaceFileMetadata extends FileIdentity {
  root: string;
  rootDev: bigint;
  rootIno: bigint;
  relative: string;
  absolute: string;
  realPath: string;
}

function samePath(a: string, b: string): boolean {
  return path.relative(a, b) === '';
}

function sameFile(a: FileIdentity, b: FileIdentity): boolean {
  return sameStableStorageIdentity(a, b) && a.size === b.size &&
    a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

function changed(): never {
  throw new WorkspaceFileError('FILE_CHANGED', 'Workspace file changed during capture');
}

function unsafe(): never {
  throw new WorkspaceFileError('UNSAFE_PATH', 'Workspace file path is unsafe');
}

/** Obtain a file identity without following a symlink or junction in the relative path. */
export async function workspaceFileMetadata(root: string, relative: string): Promise<WorkspaceFileMetadata> {
  try { assertSafeRestorePath(relative); } catch { return unsafe(); }
  const canonicalRoot = await fs.realpath(root);
  const rootStat = await fs.stat(canonicalRoot, { bigint: true });
  assertStableStorageIdentity(rootStat);
  if (!rootStat.isDirectory()) return unsafe();
  const absolute = path.join(canonicalRoot, ...relative.split('/'));
  const stat = await fs.lstat(absolute, { bigint: true });
  assertStableStorageIdentity(stat);
  if (!stat.isFile() || stat.isSymbolicLink()) return unsafe();
  const realPath = await fs.realpath(absolute);
  if (!samePath(absolute, realPath)) return unsafe();
  return {
    root: canonicalRoot, rootDev: rootStat.dev, rootIno: rootStat.ino,
    relative, absolute, realPath, dev: stat.dev, ino: stat.ino, size: stat.size,
    mtimeNs: stat.mtimeNs, ctimeNs: stat.ctimeNs
  };
}

/** Read at most maxBytes from the same file identified during metadata capture. */
export async function readBoundedWorkspaceFile(
  root: string, relative: string, maxBytes: number, expected?: WorkspaceFileMetadata
): Promise<Buffer> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw new Error('Invalid workspace read limit');
  const current = await workspaceFileMetadata(root, relative);
  const metadata = expected ?? current;
  if (!samePath(current.root, metadata.root) || current.relative !== metadata.relative ||
      !samePath(current.absolute, metadata.absolute) || !samePath(current.realPath, metadata.realPath) ||
      !sameStableStorageIdentity({ dev: current.rootDev, ino: current.rootIno }, { dev: metadata.rootDev, ino: metadata.rootIno }) ||
      !sameFile(current, metadata)) return changed();
  if (metadata.size > BigInt(maxBytes) || metadata.size < 0n) {
    throw new WorkspaceFileError('SIZE_LIMIT', 'Workspace file exceeds the read limit');
  }
  const handle = await fs.open(metadata.absolute, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const verify = async (): Promise<void> => {
      const opened = await handle.stat({ bigint: true });
      assertStableStorageIdentity(opened);
      if (!opened.isFile() || !sameFile(opened, metadata)) return changed();
      // Linux binds the check to the open descriptor even if an ancestor is swapped back.
      if (process.platform === 'linux') {
        const descriptorPath = await fs.realpath(`/proc/self/fd/${handle.fd}`);
        if (!samePath(descriptorPath, metadata.realPath)) return unsafe();
      }
      // Other platforms expose only pathname checks through Node's portable API.
      const atPath = await workspaceFileMetadata(root, relative);
      if (!samePath(atPath.root, metadata.root) || !samePath(atPath.realPath, metadata.realPath) ||
          !sameStableStorageIdentity({ dev: atPath.rootDev, ino: atPath.rootIno }, { dev: metadata.rootDev, ino: metadata.rootIno }) ||
          !sameFile(atPath, metadata)) return changed();
    };
    await verify();
    const bytes = Buffer.alloc(Number(metadata.size));
    let offset = 0;
    while (offset < bytes.length) {
      const result = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!result.bytesRead) return changed();
      offset += result.bytesRead;
    }
    const extra = await handle.read(Buffer.alloc(1), 0, 1, offset);
    if (extra.bytesRead) return changed();
    await verify();
    return bytes;
  } finally {
    await handle.close();
  }
}
