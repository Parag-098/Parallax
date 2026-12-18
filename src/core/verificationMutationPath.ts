import { hashContent } from './content';
import { restorePathKey } from './pathSafety';
import { containsLikelySecret } from './secretDetection';

export type VerificationPathCase = 'win32' | 'posix';
export const MAX_VERIFICATION_MUTATION_PATHS = 500;

/** Hash the same relative, root-namespaced names used by verification manifests. */
export function verificationMutationPathId(manifestPath: string, pathCase: VerificationPathCase): string {
 if (typeof manifestPath !== 'string' || manifestPath.length > 4096 || containsLikelySecret(manifestPath) || !['win32','posix'].includes(pathCase))
  throw new Error('Invalid verification mutation path');
 return hashContent(JSON.stringify([1, restorePathKey(manifestPath, pathCase)]));
}

/** Use the same URI-derived namespace as collectVerificationManifest. */
export function verificationMutationManifestPath(relative: string, rootUri: string, rootCount: number): string {
 if (!rootUri || !Number.isSafeInteger(rootCount) || rootCount < 1 || rootCount > 64)
  throw new Error('Invalid verification mutation root');
 return rootCount === 1 ? relative : `@${hashContent(rootUri).slice(0,12)}/${relative}`;
}
