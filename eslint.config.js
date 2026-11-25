import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';

export default tseslint.config(
  {
    // .audit/ holds local probe scripts and logs (gitignored); ESLint does not
    // read .gitignore, so it must be ignored explicitly to keep lint green.
    ignores: [
      'dist/**',
      'dist-electron/**',
      'release/**',
      'node_modules/**',
      '.audit/**',
      'playwright-report/**',
      'test-results/**',
      '*.log',
    ],
  },
  ...tseslint.configs.recommended,
  {
    ...js.configs.recommended,
    files: ['scripts/*.mjs', 'build/*.js', 'tests/**/*.js'],
    languageOptions: {
      globals: Object.fromEntries(
        ['Buffer', 'console', 'process', 'URL', 'setTimeout', 'clearTimeout'].map(name => [
          name,
          'readonly',
        ]),
      ),
    },
  },
  {
    files: ['**/*.{ts,tsx}'],
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // Contexts and their providers intentionally share modules.
      'react-refresh/only-export-components': 'off',
      'react-hooks/set-state-in-effect': 'error',
      'react-hooks/refs': 'error',
      // This codebase intentionally uses `any` in a few Electron/sanitizer
      // boundary adapters; keep the rule as a warning rather than an error.
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/ban-ts-comment': 'warn',
    },
  },
  {
    files: ['tests/**/*.ts', 'tests/**/*.tsx'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
    },
  },
);
