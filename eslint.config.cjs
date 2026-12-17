const tseslint = require('typescript-eslint');
const js = require('@eslint/js');

module.exports = [
  { ignores: ['out/**', 'media/**', 'node_modules/**', '.vscode-test/**', 'artifacts/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      // TypeScript owns name resolution and checks the types of caught values.
      'no-undef': 'off',
      'no-unused-vars': 'off',
      // Validators deliberately match control characters in untrusted input.
      'no-control-regex': 'off',
      // Existing error translation preserves user-facing messages across supported hosts.
      'preserve-caught-error': 'off',
      'no-useless-assignment': 'off',
      'prefer-const': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^(error|_)' }],
    },
  },
  {
    files: ['test/**/*.ts'],
    // Tests use CommonJS loading to replace platform functions for fault injection.
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    files: ['src/core/causalExperiment.ts', 'test/integration/runSnapshotBenchmark.ts', 'test/verification.test.ts'],
    // Cleanup failures must surface in these resource-isolation workflows.
    rules: { 'no-unsafe-finally': 'off' },
  },
];
