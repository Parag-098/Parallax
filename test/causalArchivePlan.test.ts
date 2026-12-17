import { strict as assert } from 'assert';
import { createCausalArchiveWorkBudget, validateArchivedCausalPlan } from '../src/core/causalArchivePlan';
import { CausalChangePlan, createFileCausalChangePlan, deriveCausalHunks } from '../src/core/causalChangePlan';
import { hashContent } from '../src/core/content';
import type { RegressionInvestigation } from '../src/core/regressionInvestigation';

describe('causal archive plan work limits', () => {
  async function fixture() {
    const before = 'first\nold\nlast\n';
    const after = 'first\nnew\nlast\n';
    const change = { id: hashContent('change'), path: 'src/a.ts', kind: 'modified' as const,
      beforeHash: hashContent(before), afterHash: hashContent(after) };
    const investigation: RegressionInvestigation = { schemaVersion: 1, fingerprint: hashContent('investigation'),
      sessionId: 'session', profileId: 'unit', profileMatch: 'same', passingRunId: 'pass', failingRunId: 'fail',
      passingSequence: 2, failingSequence: 3, changes: [change], excludedChanges: 0 };
    const base = createFileCausalChangePlan(investigation);
    const units = await deriveCausalHunks(change, before, after);
    const plan: CausalChangePlan = { ...base, mode: 'hunk', units,
      fingerprint: hashContent(JSON.stringify([1, 'hunk', investigation.fingerprint, units])) };
    const contents = { [change.beforeHash]: Buffer.from(before).toString('base64'),
      [change.afterHash]: Buffer.from(after).toString('base64') };
    return { plan, investigation, contents };
  }

  it('rejects new work when the byte or time budget is exhausted', async () => {
    const { plan, investigation, contents } = await fixture();
    const noBytes = createCausalArchiveWorkBudget();
    noBytes.remainingBytes = 0;
    assert.equal(validateArchivedCausalPlan(plan, investigation, contents, noBytes), false);
    const noTime = createCausalArchiveWorkBudget();
    noTime.deadline = 0;
    assert.equal(validateArchivedCausalPlan(plan, investigation, contents, noTime), false);
  });

  it('reuses a validated plan without accepting a separately fingerprinted forgery', async () => {
    const { plan, investigation, contents } = await fixture();
    const budget = createCausalArchiveWorkBudget();
    assert.equal(validateArchivedCausalPlan(plan, investigation, contents, budget), true);
    const remaining = budget.remainingBytes;
    assert.equal(validateArchivedCausalPlan(plan, investigation, contents, budget), true);
    assert.equal(budget.remainingBytes, remaining);
    const units = plan.units.map(unit => ({ ...unit, id: hashContent('forged') }));
    const forged = { ...plan, units, fingerprint: hashContent(JSON.stringify([1, 'hunk', investigation.fingerprint, units])) };
    assert.equal(validateArchivedCausalPlan(forged, investigation, contents, budget), false);
  });
});
