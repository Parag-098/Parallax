import { test, describe, it } from 'node:test';

test('standalone passes', () => {});
test('standalone skipped', { skip: true }, () => {});
describe('nested suite', () => {
  it('suite case', () => {});
});
