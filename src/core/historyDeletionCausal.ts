import { MAX_CAUSAL_REPORT_BYTES, StoredCausalResult, validateStoredCausalResult } from './causalResults';
import { VERIFICATION_FILES } from './historyDeletionVerification';
import { inspectHistorySidecarArchive } from './historySidecarArchive';
import type { InspectionConfig } from './localInspection';

const FILE = /^causal-results-v1\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\.json$/;
export const isDeletionCausalFile = (name: string) => FILE.test(name);

/** Decode only canonical, bounded reports. Association is checked against history separately. */
export function deletionCausalReport(name: string, bytes: Buffer, workspaceId: string): StoredCausalResult {
 const match = FILE.exec(name);
 if (!match || bytes.length > MAX_CAUSAL_REPORT_BYTES) throw new Error('Invalid causal report');
 const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
 const report = validateStoredCausalResult(JSON.parse(text) as unknown, workspaceId, match[1]!);
 if (JSON.stringify(report) !== text) throw new Error('Noncanonical causal report');
 return report;
}

/** Revalidate selected reports and notes against the exact backed-up verification and history. */
export function validateDeletionCausal(reports: StoredCausalResult[], notes: unknown[],
 verification: ReadonlyMap<string, Buffer>, runIds: readonly string[], archiveBytes: Buffer, config: InspectionConfig): void {
 if (!reports.length && !notes.length) return;
 const selected = new Set(runIds);
 const rows = (name: string): unknown[] => {
  const bytes = verification.get(name);
  if (!bytes) return [];
  // The verification planner validates canonical rows and size before this call.
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes).split('\n').filter(Boolean)
   .map(line => JSON.parse(line) as { runId: string }).filter(row => selected.has(row.runId));
 };
 const envelope = Buffer.from(JSON.stringify({ schemaVersion: 4, kind: 'parallax-history-sidecars',
  history: JSON.parse(archiveBytes.toString('utf8')) as unknown,
  verification: { entries: rows(VERIFICATION_FILES[0]), links: rows(VERIFICATION_FILES[1]), evidence: rows(VERIFICATION_FILES[2]) },
  causal: reports, memory: notes, omitted: { verification: 0, memory: 0, causal: 0 } }));
 inspectHistorySidecarArchive(envelope, config, config.workspaceId);
}
