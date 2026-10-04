// ESLint flat config — NTK Invoice Studio (TKT-STUDIO-001)
// The approved v2 app is intentionally dense vanilla ES modules; the rules
// below enforce real defect classes (unused vars, undefined globals, unsafe
// assignment/optional-chain bugs) without reformatting the shipped code.
import js from '@eslint/js';
import globals from 'globals';

export default [
  {
    ignores: ['node_modules/**', 'hosting-output/**', 'evidence/**', '.verification-*/**', 'archive/**', 'REVIEW_PACKAGES/**', 'MASTER_COPIES/**', '.zcode-backup/**', 'firebase-config.js', '**/*.min.js', 'vendor/**',
      'deployment-003/**', 'audit/**', 'correction-*/**', 'preflight-*/**', 'project-creation-*/**',
      'spark-personal-reset-*/**', 'step*-*/**', 'validation-*/**', 'verification-*/**', 'app-check-investigation-*/**']
  },
  js.configs.recommended,
  {
    files: ['app.js', 'sw.js', 'js/**/*.js'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: { ...globals.browser }
    },
    rules: {
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none', varsIgnorePattern: '^_' }],
      'no-undef': 'error',
      'no-constant-binary-expression': 'error',
      'no-constructor-return': 'error',
      'no-duplicate-imports': 'error',
      'no-self-compare': 'error',
      'no-template-curly-in-string': 'warn',
      'no-unmodified-loop-condition': 'warn',
      'no-use-before-define': ['error', { functions: false, classes: false, variables: false }],
      'require-atomic-updates': 'off'
    }
  },
  {
    files: ['tools/**/*.mjs', 'tools/**/*.cjs', 'tests/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: { ...globals.node, ...globals.browser, indexedDB: 'readonly' }
    },
    rules: {
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }]
    }
  }
];
