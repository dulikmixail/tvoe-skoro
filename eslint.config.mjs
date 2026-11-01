import js from '@eslint/js';
import angular from 'angular-eslint';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig([
  globalIgnores([
    'dist/**',
    'node_modules/**',
    '.angular/**',
    '.local/**',
    'test-results/**',
    'playwright-report/**',
  ]),
  {
    files: ['**/*.js', '**/*.mjs'],
    extends: [js.configs.recommended],
    languageOptions: { globals: globals.node },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['**/*.ts'],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
    },
  },
  {
    files: ['apps/api/src/**/*.ts'],
    languageOptions: {
      parserOptions: {
        project: './apps/api/tsconfig.json',
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '(^|/)(apps/web|web/src)(/|$)',
              message: 'API code must use shared contracts instead of web implementation.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/web/src/**/*.ts'],
    extends: [angular.configs.tsRecommended],
    processor: angular.processInlineTemplates,
    languageOptions: {
      parserOptions: {
        project: './apps/web/tsconfig.app.json',
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@angular-eslint/no-uncalled-signals': 'error',
      '@angular-eslint/prefer-output-readonly': 'error',
      '@angular-eslint/prefer-signals': ['error', { useTypeChecking: true }],
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '(^|/)(apps/api|api/src)(/|$)',
              message: 'Web code must use @soon/shared contracts instead of API implementation.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/web/src/**/*.service.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "PropertyDefinition[accessibility!='private'][key.type!='PrivateIdentifier'][value.type='CallExpression'][value.callee.name='signal']",
          message:
            'Writable service signals must be private; expose read-only state with asReadonly().',
        },
      ],
    },
  },
  {
    files: ['apps/web/src/app/{core,shared}/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '(^|/)(apps/api|api/src)(/|$)',
              message: 'Web code must use @soon/shared contracts instead of API implementation.',
            },
            {
              regex: '(^|/)features(/|$)',
              message: 'Core and shared must remain independent of feature implementations.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['packages/shared/src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '(^|/)apps(/|$)|^@(angular|nestjs)(/|$)',
              message:
                'Shared contracts and domain logic must be independent of apps and frameworks.',
            },
            {
              regex:
                '^@soon/shared(?:/|$)|^(?:\\.{1,2}/)+(?:index(?:\\.[jt]s)?|\\.{1,2})?$|^\\.{1,2}$',
              message: 'Inside shared, use relative domain imports instead of the public index.',
            },
            {
              regex: '(^|/)packages/shared/src(?:/index(?:\\.[jt]s)?)?/?$',
              message: 'Inside shared, use relative domain imports instead of the public index.',
            },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        {
          globals: [
            'window',
            'document',
            'navigator',
            'localStorage',
            'sessionStorage',
            'requestAnimationFrame',
            'cancelAnimationFrame',
          ].map((name) => ({
            name,
            message: 'Shared domain code must remain independent of browser APIs.',
          })),
          checkGlobalObject: true,
        },
      ],
    },
  },
  {
    files: ['apps/web/src/**/*.html'],
    extends: [angular.configs.templateRecommended, angular.configs.templateAccessibility],
  },
]);
