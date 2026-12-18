import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { hashContent } from '../src/core/content';
import { parseJunitVerificationReport } from '../src/core/junitEvidence';
import { runVerificationWithEvidence, validateVerificationEvidence } from '../src/core/verificationEvidence';
import { parseVerificationProfiles } from '../src/core/verificationExecution';

describe('configured JUnit evidence', () => {
  const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose() {} }) };
  const xml = '<testsuites><testsuite name="pytest" tests="3"><testcase classname="tests.test_a" name="pass"/>' +
    '<testcase classname="tests.test_a" name="fail"><failure message="private">private output</failure></testcase>' +
    '<testcase classname="tests.test_a" name="skip"><skipped message="private"/></testcase></testsuite></testsuites>';

  it('hashes identities and keeps only statuses', () => {
    const evidence = parseJunitVerificationReport(xml);
    assert.equal(evidence.complete, true);
    assert.deepEqual(evidence.cases.map(row => row.status), ['passed', 'failed', 'pending']);
    assert.ok(evidence.cases.every(row => /^[a-f0-9]{64}$/.test(row.id)));
    assert.ok(!JSON.stringify(evidence).includes('private'));
    assert.ok(!JSON.stringify(evidence).includes('tests.test_a'));
    validateVerificationEvidence({ schemaVersion: 1, runId: randomUUID(), workspaceId: hashContent('workspace'), tests: evidence });
  });

  it('fails closed on unsafe, malformed, ambiguous and oversized reports', () => {
    const duplicate = '<testsuite name="pytest" tests="2"><testcase classname="a" name="x"/><testcase classname="a" name="x"/></testsuite>';
    for (const report of [
      '<!DOCTYPE testsuite [<!ENTITY x "value">]><testsuite name="a"/>',
      '<testsuite name="a"><testcase classname="a" name="x"></testsuite>',
      duplicate,
      xml.replace('tests="3"', 'tests="4"'),
      xml.replace('tests="3"', 'tests="3" failures="0"'),
      xml.replace('tests="3"', 'tests="3" errors="1"'),
      '<testsuite name="a"><testcase classname="a" name="x" status="mystery"/></testsuite>',
      '<testsuite name="a"><testcase classname="a" name="x" status="passed"><failure/></testcase></testsuite>',
      '<testsuite name="a"><testcase name="x"/></testsuite>',
      '<testsuite name="a"><testcase classname="a" name="x"><skipped/><failure/></testcase></testsuite>',
      ' '.repeat(4 * 1024 * 1024 + 1),
      '<testsuite name="a">' + '<testsuite name="a">'.repeat(33) + '</testsuite>'.repeat(34),
      '<testsuite name="a">' + Array.from({length: 5001}, (_, i) => `<testcase classname="a" name="${i}"/>`).join('') + '</testsuite>'
    ]) assert.equal(parseJunitVerificationReport(report).complete, false);
  });

  it('handles suppressed cases and checks nested suite totals', () => {
    const report = '<testsuites tests="2" skipped="1"><testsuite name="outer" tests="2" skipped="1">' +
      '<testsuite name="inner" tests="2" skipped="1"><testcase classname="C" name="ok" status="run" result="completed"/>' +
      '<testcase classname="C" name="disabled" status="notrun" result="suppressed"/></testsuite></testsuite></testsuites>';
    const evidence = parseJunitVerificationReport(report);
    assert.equal(evidence.complete, true);
    assert.deepEqual(evidence.cases.map(row => row.status), ['passed', 'pending']);
  });

  it('validates report configuration and collects a local report', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'parallax-junit-test-'));
    try {
      const script = 'require("fs").writeFileSync(process.argv[1], ' + JSON.stringify(xml) + ')';
      const base = { id: 'test', label: 'Test', program: process.execPath, args: ['-e', script, '{parallaxReport}'], cwd: '.', timeoutMs: 5000 };
      assert.throws(() => parseVerificationProfiles([{ ...base, evidence: { jestReport: true, junitReport: true } }]));
      assert.throws(() => parseVerificationProfiles([{ ...base, args: [], evidence: { junitReport: true } }]));
      const profile = parseVerificationProfiles([{ ...base, evidence: { junitReport: true } }])[0]!;
      const result = await runVerificationWithEvidence(profile, root, token, randomUUID(), hashContent('workspace'));
      assert.equal(result.process.result, 'passed');
      assert.equal(result.evidence?.tests?.basis, 'configured-junit-xml');
      assert.equal(result.evidence?.tests?.complete, true);
      assert.equal(result.evidence?.tests?.cases.length, 3);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});
