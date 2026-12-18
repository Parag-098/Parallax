export const CHECKPOINT_FILE_PAGE_SIZE = 250;
export const MAX_CHECKPOINT_PATH_LENGTH = 4096;

export interface CheckpointFilePage {
  files: string[];
  offset: number;
  nextOffset?: number;
  snapshotKey?: string;
  omittedPaths: number;
}

export type HistoricalReadOperation =
  | { kind: 'file'; sequence: number; filePath: string; maxContentBytes?: number; inspectionPolicy?: { patterns:string[]; rootPrefixes:string[]; singleRoot?:boolean } }
  | { kind: 'checkpoint'; sequence: number; offset: number; snapshotKey?: string; excludePatterns: string[]; rootPrefixes: string[] };

export type HistoricalReadValue = string | undefined | CheckpointFilePage;

export function isSnapshotKey(value: unknown): value is string {
  return typeof value === 'string' && /^(0|[1-9]\d{0,15}):[a-f0-9]{64}$/.test(value);
}

export function isCheckpointFilePage(value: unknown): value is CheckpointFilePage {
  if (!value || typeof value !== 'object') return false;
  const page = value as Partial<CheckpointFilePage>;
  return Array.isArray(page.files) && page.files.length <= CHECKPOINT_FILE_PAGE_SIZE &&
    page.files.every(file => typeof file === 'string' && file.length > 0 && file.length <= MAX_CHECKPOINT_PATH_LENGTH) &&
    Number.isSafeInteger(page.offset) && page.offset! >= 0 &&
    (page.nextOffset === undefined || Number.isSafeInteger(page.nextOffset) && page.nextOffset > page.offset!) &&
    (page.snapshotKey === undefined || isSnapshotKey(page.snapshotKey)) &&
    Number.isSafeInteger(page.omittedPaths) && page.omittedPaths! >= 0;
}
