/** Shared display contract. It contains no storage or platform dependencies. */
export interface MutationAttribution {
  status: 'reported' | 'ambiguous' | 'temporal' | 'unknown';
  observation: 'recorded-save' | 'file-event';
  reporters: string[];
  overlapping: string[];
  incomplete: boolean;
}

export function describeMutationAttribution(a: MutationAttribution): string {
  const detail = a.status === 'reported' ? 'Reported by ' + a.reporters.join(', ') + ' (unverified)'
    : a.status === 'ambiguous' ? 'Ambiguous attribution'
    : a.status === 'temporal' ? 'Time overlap · ' + a.overlapping.join(', ') : 'Author unknown';
  return (a.observation === 'recorded-save' ? 'Recorded save' : 'File event') + ' · ' + detail +
    (a.incomplete ? ' · partial evidence' : '');
}
