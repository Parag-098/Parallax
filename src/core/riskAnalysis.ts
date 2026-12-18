import { HistoryEvent } from './model';
import { isPythonRequirementsPath } from './dependencyRisk';

export type RiskSeverity = 'info' | 'warning' | 'high';
export type ConfiguredRiskSeverity = RiskSeverity | 'off';
export type RiskRuleId = 'mass-deletion' | 'large-change-set' | 'test-removal' | 'dependency-manifest-change' | 'dependency-policy' | 'security-sensitive-path-change' | 'migration-path-change' | 'migration-destructive-sql' | 'secret-exposure';

export interface RiskAnalysisPolicy {
  massDeletionThreshold: number;
  largeChangeThreshold: number;
  severities: Record<RiskRuleId, ConfiguredRiskSeverity>;
}

export interface RiskEvidence {
  eventId: string;
  sequence: number;
  kind: HistoryEvent['kind'];
  path?: string;
  oldPath?: string;
}

export interface RiskSignal {
  ruleId: RiskRuleId;
  severity: RiskSeverity;
  title: string;
  summary: string;
  recommendation: string;
  evidence: RiskEvidence[];
  evidenceCount: number;
  evidenceTruncated: boolean;
}

export const MAX_RISK_EVIDENCE_PER_SIGNAL = 20;
export const MAX_RISK_ANALYSIS_EVENTS = 2000;
export const RISK_EVENT_PAGE_SIZE = 1000;

export const DEFAULT_RISK_ANALYSIS_POLICY: RiskAnalysisPolicy = {
  massDeletionThreshold: 10,
  largeChangeThreshold: 40,
  severities: {
    'mass-deletion': 'high',
    'large-change-set': 'warning',
    'test-removal': 'warning',
    'dependency-manifest-change': 'info',
    'dependency-policy': 'warning',
    'security-sensitive-path-change': 'warning',
    'migration-path-change': 'warning',
    'migration-destructive-sql': 'warning',
    'secret-exposure': 'warning',
  },
};

const rules: readonly RiskRuleId[] = [
  'mass-deletion',
  'large-change-set',
  'test-removal',
  'dependency-manifest-change',
  'dependency-policy',
  'security-sensitive-path-change',
  'migration-path-change',
  'migration-destructive-sql',
  'secret-exposure',
];

/** Normalize machine settings; invalid values fall back to the conservative documented defaults. */
export function normalizeRiskAnalysisPolicy(value: unknown): RiskAnalysisPolicy {
  const input = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const inputSeverities = input.severities && typeof input.severities === 'object' && !Array.isArray(input.severities)
    ? input.severities as Record<string, unknown>
    : {};
  const severities = {} as Record<RiskRuleId, ConfiguredRiskSeverity>;
  for (const rule of rules) {
    const severity = inputSeverities[rule];
    severities[rule] = severity === 'off' || severity === 'info' || severity === 'warning' || severity === 'high'
      ? severity
      : DEFAULT_RISK_ANALYSIS_POLICY.severities[rule];
  }
  return {
    massDeletionThreshold: boundedInteger(input.massDeletionThreshold, 10, 2, 500),
    largeChangeThreshold: boundedInteger(input.largeChangeThreshold, 40, 10, 1000),
    severities,
  };
}

/** Read a bounded recent window from a store whose eventPage returns ascending events before the cursor. */
export async function readRecentRiskEvents(
  readPage: (beforeSequence: number, limit: number) => Promise<HistoryEvent[]>,
): Promise<{ events: HistoryEvent[]; truncated: boolean }> {
  const pages: HistoryEvent[][] = [];
  let beforeSequence = Number.MAX_SAFE_INTEGER;
  let remaining = MAX_RISK_ANALYSIS_EVENTS;
  while (remaining > 0) {
    const limit = Math.min(RISK_EVENT_PAGE_SIZE, remaining);
    const page = await readPage(beforeSequence, limit);
    if (!Array.isArray(page) || page.length > limit) throw new Error('Invalid risk analysis event page');
    if (!page.length) break;
    for (let index = 0; index < page.length; index++) {
      const sequence = page[index]!.sequence;
      if (!Number.isSafeInteger(sequence) || sequence < 0 || sequence >= beforeSequence || index > 0 && page[index - 1]!.sequence >= sequence) {
        throw new Error('Risk analysis event page is not in strict sequence order');
      }
    }
    pages.push(page);
    remaining -= page.length;
    beforeSequence = page[0]!.sequence;
    if (beforeSequence===0||page.length < limit) break;
  }
  return { events: pages.reverse().flat(), truncated: remaining === 0&&beforeSequence!==0 };
}

/** Analyze only already-read event metadata. No content blobs or agent identifiers are inspected. */
export function analyzeSessionRiskSignals(
  events: readonly HistoryEvent[],
  workspaceId: string,
  sessionId: string,
  policy: RiskAnalysisPolicy = DEFAULT_RISK_ANALYSIS_POLICY,
  secretExposureEventIds: ReadonlySet<string> = new Set<string>(),
  isPathVisible: (path: string) => boolean = () => true,
  destructiveMigrationEventIds:ReadonlySet<string> = new Set<string>(),
  prohibitedDependencyEventIds:ReadonlySet<string> = new Set<string>(),
): RiskSignal[] {
  if (!Array.isArray(events) || !/^[a-f0-9]{64}$/.test(workspaceId) || !/^[\w-]{1,128}$/.test(sessionId)) {
    throw new Error('Invalid risk analysis context');
  }
  const ordered = [...events].sort((left, right) => left.sequence - right.sequence || compare(left.id, right.id));
  const eventIds = new Set<string>();
  for (const event of ordered) {
    if (event.workspaceId !== workspaceId || event.sessionId !== sessionId || !Number.isSafeInteger(event.sequence) || event.sequence < 0 || typeof event.id !== 'string' || !event.id) {
      throw new Error('Risk analysis event does not belong to the selected session');
    }
    if (eventIds.has(event.id)) throw new Error('Risk analysis event identity is duplicated');
    eventIds.add(event.id);
    if (isFileChange(event) && (!validPath(event.path) || event.kind === 'rename' && !validPath(event.oldPath))) {
      throw new Error('Risk analysis file event has an invalid or missing path');
    }
  }

  const signals: RiskSignal[] = [];
  // A rename can disclose either endpoint. Omit the whole event if any
  // recorded path is no longer visible under the current policy.
  const fileEvents = ordered.filter(event=>isFileChange(event)&&
    (!event.path||isPathVisible(event.path))&&(!event.oldPath||isPathVisible(event.oldPath)));
  const deletionEvents = fileEvents.filter(event => event.kind === 'delete' && validPath(event.path));
  const deletedPaths = new Set(deletionEvents.map(event => pathKey(event.path!)));
  if (policy.severities['mass-deletion'] !== 'off' && deletedPaths.size >= policy.massDeletionThreshold) {
    signals.push(makeSignal(
      'mass-deletion', policy.severities['mass-deletion'], 'Many files deleted',
      `${deletedPaths.size} distinct file paths have delete events; the configured threshold is ${policy.massDeletionThreshold}.`,
      'Review the listed deletions. Use Parallax history to compare or recover files if a removal was unintended.', deletionEvents,
    ));
  }

  const changedPathEvents = fileEvents.filter(event => touchedPaths(event).length > 0);
  const changedPaths = new Set(changedPathEvents.flatMap(touchedPaths).map(pathKey));
  if (policy.severities['large-change-set'] !== 'off' && changedPaths.size >= policy.largeChangeThreshold) {
    signals.push(makeSignal(
      'large-change-set', policy.severities['large-change-set'], 'Many files changed',
      `${changedPaths.size} distinct file paths changed; the configured threshold is ${policy.largeChangeThreshold}.`,
      'Review the affected paths and compare this session before treating the change set as complete.', changedPathEvents,
    ));
  }

  const removedTests = fileEvents.filter(event => event.kind === 'delete'
    ? isTestPath(event.path)
    : event.kind === 'rename' && isTestPath(event.oldPath) && !isTestPath(event.path));
  if (policy.severities['test-removal'] !== 'off' && removedTests.length) {
    signals.push(makeSignal(
      'test-removal', policy.severities['test-removal'], 'Test-like path removed or renamed',
      `${removedTests.length} event(s) remove or move a path that matches the documented test-path patterns.`,
      'Review the test-path change and run the relevant tests before relying on the resulting behavior.', removedTests,
    ));
  }

  const dependencyChanges = fileEvents.filter(event => touchedPaths(event).some(isDependencyManifest));
  if (policy.severities['dependency-manifest-change'] !== 'off' && dependencyChanges.length) {
    signals.push(makeSignal(
      'dependency-manifest-change', policy.severities['dependency-manifest-change'], 'Dependency manifest changed',
      `${dependencyChanges.length} event(s) touch a recognized dependency manifest or lockfile.`,
      'Review dependency versions and lockfile consistency before installing or shipping changes.', dependencyChanges,
    ));
  }

  const prohibitedChanges=fileEvents.filter(event=>!!event.path&&(event.path.split('/').at(-1)==='package.json'||isPythonRequirementsPath(event.path))&&
    !!event.contentHash&&prohibitedDependencyEventIds.has(event.id));
  if(policy.severities['dependency-policy']!=='off'&&prohibitedChanges.length){
    signals.push(makeSignal('dependency-policy',policy.severities['dependency-policy'],
      'Prohibited dependency declaration',
      `${prohibitedChanges.length} recorded manifest version(s) contain a newly observed or changed declaration on the configured prohibited package list.`,
      'Review the linked manifest changes against the project dependency policy. Transitive dependencies are outside this check.',prohibitedChanges));
  }

  const securityChanges = fileEvents.filter(event => touchedPaths(event).some(isSecuritySensitivePath));
  if (policy.severities['security-sensitive-path-change'] !== 'off' && securityChanges.length) {
    signals.push(makeSignal(
      'security-sensitive-path-change', policy.severities['security-sensitive-path-change'], 'Security-sensitive path changed',
      `${securityChanges.length} event(s) touch a path in the configured security-sensitive path set. This is a path heuristic, not a vulnerability finding.`,
      'Review the referenced configuration or authorization paths with the project owner.', securityChanges,
    ));
  }

  const migrationChanges = fileEvents.filter(event => touchedPaths(event).some(isMigrationLikePath));
  if (policy.severities['migration-path-change'] !== 'off' && migrationChanges.length) {
    signals.push(makeSignal(
      'migration-path-change', policy.severities['migration-path-change'], 'Migration-like path changed',
      `${migrationChanges.length} event(s) touch a path matching a documented migration convention. This path-only heuristic does not inspect contents or determine whether a change is destructive.`,
      'Review migration ordering, rollback behavior, and deployment compatibility against the target schema.', migrationChanges,
    ));
  }

  const destructiveMigrationEvents=fileEvents.filter(event=>event.contentHash&&event.path&&
    isMigrationLikePath(event.path)&&event.path.toLowerCase().endsWith('.sql')&&destructiveMigrationEventIds.has(event.id));
  if(policy.severities['migration-destructive-sql']!=='off'&&destructiveMigrationEvents.length){
    signals.push(makeSignal('migration-destructive-sql',policy.severities['migration-destructive-sql'],
      'Potentially destructive migration SQL',
      `${destructiveMigrationEvents.length} recorded SQL version(s) contain a potentially destructive batch newly observed or changed relative to available prior versions. The heuristic cannot determine deployment impact.`,
      'Review the migration and its rollback plan against the target database before deployment.',destructiveMigrationEvents));
  }

  const secretExposureEvents = fileEvents.filter(event => event.contentHash && secretExposureEventIds.has(event.id));
  if (policy.severities['secret-exposure'] !== 'off' && secretExposureEvents.length) {
    signals.push(makeSignal(
      'secret-exposure', policy.severities['secret-exposure'], 'Credential-like value in recorded text',
      `${secretExposureEvents.length} event(s) reference text matching a configured credential heuristic. Matched values are omitted; this is not confirmation that a live secret was exposed.`,
      'Review the affected paths without copying the value into shared logs. If a live credential was exposed, revoke or rotate it and review current exclusions.', secretExposureEvents,
    ));
  }

  return signals.sort((left, right) => severityRank[right.severity] - severityRank[left.severity] || compare(left.ruleId, right.ruleId));
}

function makeSignal(
  ruleId: RiskRuleId,
  configuredSeverity: ConfiguredRiskSeverity,
  title: string,
  summary: string,
  recommendation: string,
  events: readonly HistoryEvent[],
): RiskSignal {
  if (configuredSeverity === 'off') throw new Error('Disabled risk rules cannot produce signals');
  const ordered = [...events].sort((left, right) => left.sequence - right.sequence || compare(left.id, right.id));
  const evidence = ordered.slice(0, MAX_RISK_EVIDENCE_PER_SIGNAL).map(event => ({
    eventId: event.id,
    sequence: event.sequence,
    kind: event.kind,
    ...(event.path ? { path: event.path } : {}),
    ...(event.oldPath ? { oldPath: event.oldPath } : {}),
  }));
  return { ruleId, severity: configuredSeverity, title, summary, recommendation, evidence, evidenceCount: ordered.length, evidenceTruncated: ordered.length > evidence.length };
}

function isFileChange(event: HistoryEvent): boolean {
  return event.kind === 'create' || event.kind === 'modify' || event.kind === 'delete' || event.kind === 'rename' || event.kind === 'save';
}

function touchedPaths(event: HistoryEvent): string[] {
  return [event.path, event.kind === 'rename' ? event.oldPath : undefined].filter((value): value is string => validPath(value));
}

/** Shared path-only test-file convention used by advisory risk reviews. */
export function isTestPath(value: unknown): boolean {
  if (!validPath(value)) return false;
  const normalized = value.toLowerCase();
  const segments = normalized.split('/');
  const leaf = segments.at(-1) ?? '';
  return segments.some(segment => segment === 'test' || segment === 'tests' || segment === '__tests__' || segment === 'spec' || segment === 'specs')
    || /^test_[^/]+\./.test(leaf)
    || /(?:^|[._-])(?:test|spec)\.[^.]+(?:\.[^.]+)?$/.test(leaf);
}

const dependencyManifestNames = new Set([
  'package.json', 'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'pnpm-workspace.yaml',
  'cargo.toml', 'cargo.lock', 'go.mod', 'go.sum', 'requirements.txt', 'pyproject.toml', 'poetry.lock', 'pipfile',
  'pipfile.lock', 'composer.json', 'composer.lock', 'gemfile', 'gemfile.lock', 'pom.xml', 'build.gradle',
  'build.gradle.kts', 'gradle.lockfile', 'pubspec.yaml', 'pubspec.lock', 'package.swift', 'package.resolved',
]);

function isDependencyManifest(value: string): boolean {
  if (!validPath(value)) return false;
  return dependencyManifestNames.has(value.split('/').at(-1)!.toLowerCase())||isPythonRequirementsPath(value);
}

function isSecuritySensitivePath(value: string): boolean {
  if (!validPath(value)) return false;
  const normalized = value.toLowerCase();
  const segments = normalized.split('/');
  const leaf = segments.at(-1) ?? '';
  return (segments.length >= 3 && segments[0] === '.github' && segments[1] === 'workflows')
    || leaf === 'security.md'
    || leaf === 'codeowners'
    || segments.some(segment => segment === 'auth' || segment === 'authorization' || segment === 'security' || segment === 'permissions');
}

export function isMigrationLikePath(value: string): boolean {
  if (!validPath(value)) return false;
  const segments = value.toLowerCase().split('/');
  if (segments.some(segment => segment === 'migration' || segment === 'migrations' || segment === 'migrate')) return true;
  for (let index = 0; index < segments.length - 1; index++) {
    if (segments[index] === 'alembic' && segments[index + 1] === 'versions') return true;
    if (segments[index] === 'db' && segments[index + 1] === 'changelog') return true;
    if (segments[index] === 'liquibase' && segments[index + 1] === 'changelog') return true;
  }
  const leaf = segments.at(-1) ?? '';
  return /(?:^|[._-])migration\.(?:sql|ts|tsx|js|jsx|py|rb)$/.test(leaf);
}

function validPath(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 4096 && !value.includes('\0') && !value.startsWith('/') && !value.includes('\\') && !value.split('/').some(part => !part || part === '.' || part === '..');
}

function pathKey(value: string): string { return value; }
function boundedInteger(value: unknown, fallback: number, minimum: number, maximum: number): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum ? value : fallback;
}
function compare(left: string, right: string): number { return left < right ? -1 : left > right ? 1 : 0; }
const severityRank: Record<RiskSeverity, number> = { high: 3, warning: 2, info: 1 };
