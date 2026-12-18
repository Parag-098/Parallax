import { SaxesParser } from 'saxes';
import { hashContent } from './content';
import { containsLikelySecret } from './secretDetection';
import type { VerificationEvidence } from './verificationEvidence';

type TestEvidence = NonNullable<VerificationEvidence['tests']>;
type TestStatus = TestEvidence['cases'][number]['status'];
type Outcome = 'failure' | 'error' | 'skipped';
type Counts = Record<Outcome | 'tests', number>;
const emptyCounts = (): Counts => ({ tests: 0, failure: 0, error: 0, skipped: 0 });
interface Frame {
  tag: string;
  suiteDigest?: string;
  counts: Counts;
  expected?: Partial<Counts>;
  test?: { id?: string; declared?: TestStatus; outcome?: Outcome };
}

/** Read a bounded JUnit report without retaining names, messages or output. */
export function parseJunitVerificationReport(xml: string, bindFileIdentity = false): TestEvidence {
  const result: TestEvidence = { basis: 'configured-junit-xml', complete: true, cases: [] };
  if (Buffer.byteLength(xml, 'utf8') > 4 * 1024 * 1024) return { ...result, complete: false };
  const parser = new SaxesParser({ xmlns: false });
  const stack: Frame[] = [], seen = new Set<string>();
  let roots = 0, cases = 0;
  const safeName = (name: string | undefined): name is string =>
    typeof name === 'string' && name.length > 0 && name.length <= 4096 && !containsLikelySecret(name);
  const invalid = (): never => { throw new Error('Unsupported JUnit report'); };
  parser.on('doctype', invalid);
  parser.on('processinginstruction', invalid);
  parser.on('opentag', node => {
    if (stack.length >= 32) invalid();
    const tag = node.name, parent = stack.at(-1), attrs = node.attributes;
    const frame: Frame = { tag, counts: emptyCounts() };
    if (!parent) {
      if (++roots !== 1 || !['testsuites', 'testsuite'].includes(tag)) invalid();
    } else if (tag === 'testsuite' && ['testsuites', 'testsuite'].includes(parent.tag)) {
      // A nested suite is included in its parent's reported count.
    } else if (tag === 'testcase' && (parent.tag === 'testsuite' ||
      parent.tag === 'testsuites' && stack.length === 1)) {
      if (++cases > 5000) invalid();
      const name = attrs.name, className = attrs.classname;
      const file = attrs.file;
      let suiteDigest = parent.tag === 'testsuites' ?
        file === undefined ? hashContent(JSON.stringify([1, 'junit-root'])) :
          safeName(file) ? hashContent(JSON.stringify([1, 'junit-root-file', file])) : undefined : parent.suiteDigest;
      if (bindFileIdentity) suiteDigest = safeName(file) && suiteDigest ?
        hashContent(JSON.stringify([1, 'junit-file', file, suiteDigest])) : undefined;
      const valid = safeName(name) && safeName(className) && !!suiteDigest;
      let id = valid ? hashContent(JSON.stringify([1, 'junit', suiteDigest, className, name])) : undefined;
      if (!id || seen.has(id)) { result.complete = false; id = undefined; }
      else seen.add(id);
      let declared: TestStatus | undefined;
      for (const value of [attrs.status, attrs.result]) {
        if (value === undefined || ['run', 'completed'].includes(value)) continue;
        const status = ['notrun', 'suppressed', 'skipped', 'pending', 'disabled'].includes(value) ? 'pending' :
          value === 'passed' ? 'passed' : value === 'failed' ? 'failed' : undefined;
        if (!status || declared && declared !== status) result.complete = false;
        if (status) declared = status;
      }
      frame.test = { id, declared };
    } else if (parent.tag === 'testcase' && ['failure', 'error', 'skipped'].includes(tag)) {
      const test = parent.test!;
      if (test.outcome) result.complete = false;
      test.outcome = tag as Outcome;
    } else if (['properties', 'system-out', 'system-err'].includes(tag) &&
      ['testsuite', 'testcase'].includes(parent.tag)) {
      // Ignore report output and properties.
    } else if (tag === 'property' && parent.tag === 'properties') {
      // Ignore property values.
    } else {
      invalid();
    }
    if (tag === 'testsuite' || tag === 'testsuites') {
      if (tag === 'testsuite') {
        const name = attrs.name;
        if (!safeName(name) || parent?.tag === 'testsuite' && !parent.suiteDigest) result.complete = false;
        else frame.suiteDigest = hashContent(JSON.stringify([1, parent?.suiteDigest ?? '', name]));
      }
      for (const [attribute, key] of [['tests', 'tests'], ['failures', 'failure'], ['errors', 'error'], ['skipped', 'skipped']] as const) {
        const value = attrs[attribute];
        if (value === undefined) continue;
        if (!/^\d{1,8}$/.test(value)) result.complete = false;
        else (frame.expected ??= {})[key] = Number(value);
      }
    }
    stack.push(frame);
  });
  parser.on('closetag', () => {
    const frame = stack.pop(), parent = stack.at(-1);
    if (!frame) invalid();
    if (frame!.tag === 'testcase') {
      const test = frame!.test!;
      const observed = test.outcome === 'skipped' ? 'pending' : test.outcome ? 'failed' : undefined;
      if (observed && test.declared && observed !== test.declared || test.declared === 'failed' && !test.outcome) result.complete = false;
      const status = observed ?? test.declared ?? 'passed';
      if (test.id) result.cases.push({ id: test.id, status });
      if (parent) {
        parent.counts.tests++;
        if (test.outcome) parent.counts[test.outcome]++;
        else if (status === 'pending') parent.counts.skipped++;
      }
    } else if (frame!.tag === 'testsuite' || frame!.tag === 'testsuites') {
      if (frame!.expected) for (const key of Object.keys(frame!.expected) as (keyof Counts)[])
        if (frame!.expected[key] !== frame!.counts[key]) result.complete = false;
      if (parent) for (const key of Object.keys(frame!.counts) as (keyof Counts)[]) parent.counts[key] += frame!.counts[key];
    }
  });
  const checkText = (value: string): void => {
    if (value.trim() && !['failure', 'error', 'skipped', 'system-out', 'system-err'].includes(stack.at(-1)?.tag ?? '')) invalid();
  };
  parser.on('text', checkText);
  parser.on('cdata', checkText);
  try { parser.write(xml).close(); }
  catch { result.complete = false; }
  if (roots !== 1 || stack.length || cases === 0) result.complete = false;
  return result;
}
