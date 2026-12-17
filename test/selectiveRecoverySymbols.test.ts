import { strict as assert } from 'assert';
import { applySelectiveRecoveryHunks, createSelectiveRecoveryPlan } from '../src/core/selectiveRecovery';
import { groupSelectiveRecoveryHunksBySymbol } from '../src/core/selectiveRecoverySymbols';

describe('selective recovery symbol labels', () => {
  it('groups separate hunks in the same function without changing the patch', async () => {
    const body = Array.from({ length: 24 }, (_, i) => `  const value${i} = ${i};`);
    const current = ['export function calculate() {', ...body, '}', '', 'export function other() {', '  return 1;', '}', ''].join('\n');
    const historical = current.replace('value2 = 2', 'value2 = 20').replace('value18 = 18', 'value18 = 180').replace('return 1;', 'return 2;');
    const plan = await createSelectiveRecoveryPlan(current, historical);
    const originalIndices = plan.hunks.map(hunk => hunk.index);
    const groups = groupSelectiveRecoveryHunksBySymbol('src/calculate.ts', current, historical, plan);
    assert.deepEqual(groups.map(group => [group.symbol, group.indices]), [
      ['function calculate', [0, 1]], ['function other', [2]],
    ]);
    assert.deepEqual(plan.hunks.map(hunk => hunk.index), originalIndices);
    assert.equal(applySelectiveRecoveryHunks(current, plan, groups[0]!.indices),
      historical.replace('return 2;', 'return 1;'));
    assert.equal(applySelectiveRecoveryHunks(current, plan, originalIndices), historical);
  });

  it('labels class methods using their containing class with CRLF input', async () => {
    const current = ['class Service {', '  run() {', '    return 1;', '  }',
      ...Array.from({ length: 8 }, (_, i) => `  // spacer ${i}`),
      '  stop() {', '    return 3;', '  }', '}', ''].join('\r\n');
    const historical = current.replace('return 1;', 'return 2;').replace('return 3;', 'return 4;');
    const plan = await createSelectiveRecoveryPlan(current, historical);
    const groups = groupSelectiveRecoveryHunksBySymbol('service.ts', current, historical, plan);
    assert.deepEqual(groups.map(group => group.symbol), ['method Service.run', 'method Service.stop']);
  });

  it('keeps renamed, ambiguous, malformed, unsupported and stale hunks generic', async () => {
    const current = 'function oldName() { return 1; }\n';
    const historical = 'function newName() { return 2; }\n';
    const plan = await createSelectiveRecoveryPlan(current, historical);
    assert.equal(groupSelectiveRecoveryHunksBySymbol('a.ts', current, historical, plan)[0]?.symbol, undefined);
    assert.equal(groupSelectiveRecoveryHunksBySymbol('a.py', current, historical, plan)[0]?.symbol, undefined);
    assert.equal(groupSelectiveRecoveryHunksBySymbol('a.ts', current + '// stale', historical, plan)[0]?.symbol, undefined);
    assert.equal(groupSelectiveRecoveryHunksBySymbol('a.ts', current, historical + '// stale', plan)[0]?.symbol, undefined);
    const ambiguousCurrent = 'const a = 1, b = 2;\n', ambiguousHistorical = 'const a = 3, b = 4;\n';
    const ambiguous = await createSelectiveRecoveryPlan(ambiguousCurrent, ambiguousHistorical);
    assert.equal(groupSelectiveRecoveryHunksBySymbol('a.ts', ambiguousCurrent, ambiguousHistorical, ambiguous)[0]?.symbol, undefined);
    const brokenCurrent = 'function broken( {\n', brokenHistorical = 'function broken( [\n';
    const broken = await createSelectiveRecoveryPlan(brokenCurrent, brokenHistorical);
    assert.equal(groupSelectiveRecoveryHunksBySymbol('a.ts', brokenCurrent, brokenHistorical, broken)[0]?.symbol, undefined);
  });

  it('falls back for oversized sources without losing hunk indices', async () => {
    const current = '//'.padEnd(140_000, 'x') + '\nconst value = 1;\n';
    const historical = current.replace('value = 1', 'value = 2');
    const plan = await createSelectiveRecoveryPlan(current, historical);
    const groups = groupSelectiveRecoveryHunksBySymbol('a.ts', current, historical, plan);
    assert.deepEqual(groups.map(group => group.indices), plan.hunks.map(hunk => [hunk.index]));
    assert.ok(groups.every(group => group.symbol === undefined));
  });
});
