import tseslint from 'typescript-eslint';

// Correctness checks complement TypeScript; style is deliberately unchanged.
export default [
  { ignores: ['dist/**', 'outputs/**', 'node_modules/**', 'scripts/**', 'public/**', 'vite.config.js', 'vite.config.d.ts'] },
  {
    files: ['src/**/*.{ts,tsx}', 'api/**/*.js', 'server/**/*.js'],
    languageOptions: { parser: tseslint.parser, ecmaVersion: 'latest', sourceType: 'module' },
    rules: {
      'constructor-super': 'error',
      'no-async-promise-executor': 'error',
      'no-constant-binary-expression': 'error',
      'no-debugger': 'error',
      'no-dupe-args': 'error',
      'no-dupe-keys': 'error',
      'no-unexpected-multiline': 'error',
      'no-unreachable': 'error',
      'no-unsafe-finally': 'error',
      'use-isnan': 'error',
      'valid-typeof': 'error',
    },
  },
];
