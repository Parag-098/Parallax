import { strict as assert } from 'assert';
import { applySymbolRecovery, createSymbolRecoveryPlan } from '../src/core/symbolSelectiveRecovery';

describe('whole declaration recovery', () => {
  it('preserves adjacent unselected declarations even when their diff shares a hunk', () => {
    const current = 'export function first() { return 1; }\nexport function second() { return 2; }\n';
    const historical = 'export function first() { return 10; }\nexport function second() { return 20; }\n';
    const plan = createSymbolRecoveryPlan('a.ts', current, historical);
    assert.deepEqual(plan.symbols.map(s => s.label), ['function first', 'function second']);
    assert.equal(applySymbolRecovery('a.ts', current, historical, plan, [plan.symbols[0]!.id]),
      current.replace('return 1;', 'return 10;'));
    assert.equal(applySymbolRecovery('a.ts', current, historical, plan, plan.symbols.map(s => s.id)), historical);
  });

  it('replaces one class member including its signature and preserves other members and trivia', () => {
    const current = 'class Service {\r\n  // current comment\r\n  run(x: number) { return x; }\r\n  stop() { return 1; }\r\n}\r\n';
    const historical = 'class Service {\r\n  // old comment\r\n  run(x: string) { return x; }\r\n  stop() { return 2; }\r\n}\r\n';
    const plan = createSymbolRecoveryPlan('service.ts', current, historical);
    const run = plan.symbols.find(s => s.label.endsWith('.run'));
    assert.ok(run);
    assert.equal(applySymbolRecovery('service.ts', current, historical, plan, [run.id]),
      current.replace('x: number', 'x: string'));
  });

  it('declines renamed, overloaded, unsupported, malformed and oversized declarations', () => {
    const cases = [
      ['a.ts', 'function old() { return 1; }', 'function newer() { return 2; }'],
      ['a.ts', 'function f(x: string): string; function f(x: any) { return x; }', 'function f(x: string): string; function f(x: any) { return 2; }'],
      ['a.py', 'def f(): return 1', 'def f(): return 2'],
      ['a.ts', 'function f( {', 'function f() { return 2; }'],
      ['a.ts', '//'.padEnd(140_000, 'x') + '\nconst x = 1;', '//'.padEnd(140_000, 'x') + '\nconst x = 2;'],
    ];
    for (const [file, current, historical] of cases) assert.deepEqual(createSymbolRecoveryPlan(file!, current!, historical!).symbols, []);
  });

  it('rejects stale inputs, duplicate and unknown selections', () => {
    const current = 'const x = 1;', historical = 'const x = 2;';
    const plan = createSymbolRecoveryPlan('a.js', current, historical), id = plan.symbols[0]!.id;
    assert.throws(() => applySymbolRecovery('a.js', current + ' ', historical, plan, [id]), /refresh/);
    assert.throws(() => applySymbolRecovery('a.js', current, historical + ' ', plan, [id]), /refresh/);
    assert.throws(() => applySymbolRecovery('a.js', current, historical, plan, [id, id]), /refresh/);
    assert.throws(() => applySymbolRecovery('a.js', current, historical, plan, ['unknown']), /Invalid/);
  });

  it('rejects JavaScript-only grammar errors in either version', () => {
    for (const file of ['a.js', 'a.jsx']) {
      const valid = 'const value = 1;', invalid = 'const value: number = 2;';
      assert.deepEqual(createSymbolRecoveryPlan(file, valid, invalid).symbols, []);
      assert.deepEqual(createSymbolRecoveryPlan(file, invalid, valid).symbols, []);
    }
    const typed = createSymbolRecoveryPlan('a.ts', 'const value: number = 1;', 'const value: number = 2;');
    assert.equal(typed.symbols.length, 1);
  });
});
