import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FlatCompat } from '@eslint/eslintrc';

const compat = new FlatCompat({ baseDirectory: dirname(fileURLToPath(import.meta.url)) });

// UI code: everything that can end up in the browser bundle.
const UI_FILES = ['src/app/**/*.tsx', 'src/components/**/*.{ts,tsx}', 'src/features/**/*.{ts,tsx}'];

const eslintConfig = [
  {
    ignores: [
      '.next/**',
      'node_modules/**',
      'coverage/**',
      'drizzle/**',
      'planning/**',
      'dist/**',
      'next-env.d.ts',
    ],
  },
  ...compat.extends('next/core-web-vitals', 'next/typescript', 'prettier'),
  {
    rules: {
      'no-console': 'error',
      eqeqeq: ['error', 'always'],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      // Rule C: no inline styles — styling lives in CSS Modules.
      'react/forbid-dom-props': ['error', { forbid: ['style'] }],
      'react/forbid-component-props': ['error', { forbid: ['style'] }],
      // Rule E: user/LLM text is always rendered as text.
      'react/no-danger': 'error',
    },
  },
  {
    // Rule D: server code (DB, LLM, secrets) can never be imported into UI code.
    // `server-only` is not used because the worker runs outside Next.js and would crash on it;
    // this lint boundary enforces the same rule for both runtimes.
    files: UI_FILES,
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@/server', '@/server/*'],
              message: 'UI code must not import server code. Use an API hook.',
            },
          ],
        },
      ],
      // Rule C: no direct API calls from UI — go through hooks → src/lib/api-client.ts.
      'no-restricted-globals': [
        'error',
        { name: 'fetch', message: 'Use a query hook backed by src/lib/api-client.ts.' },
        { name: 'EventSource', message: 'Use LiveEventsProvider (src/lib/live-events.ts).' },
      ],
    },
  },
];

eslintConfig.push({
  // CLI scripts report to the terminal.
  files: ['scripts/**/*.{ts,mjs}'],
  rules: { 'no-console': 'off' },
});

export default eslintConfig;
