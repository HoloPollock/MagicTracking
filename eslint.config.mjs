import js from '@eslint/js'
import prettier from 'eslint-config-prettier'
import vue from 'eslint-plugin-vue'
import { defineConfig } from 'eslint/config'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default defineConfig([
  {
    ignores: [
      'node_modules/**',
      'dist/**',
      '.output/**',
      '.nitro/**',
      '.vite/**',
      '.vercel/**',
      '.cache/**',
      'coverage/**',
      'playwright-report/**',
      'test-results/**',
      // Vendored third-party skill, kept byte-for-byte (see its VENDORED.md).
      '.claude/skills/security-audit/**',
    ],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  vue.configs['flat/recommended'],
  {
    files: ['src/**/*.{ts,vue}'],
    languageOptions: { globals: globals.browser },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/server/**', '**/api/**'],
              message: 'Frontend code uses public API contracts instead of server imports.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['server/**/*.ts', 'tests/**/*.ts', '*.config.{ts,mjs}'],
    languageOptions: { globals: globals.node },
  },
  {
    // Every server log line is a deliberate exception, covered by tests/integration/log-redaction.test.ts (#500).
    files: ['server/**/*.ts'],
    rules: { 'no-console': 'error' },
  },
  {
    files: ['**/*.vue'],
    languageOptions: { parserOptions: { parser: tseslint.parser } },
  },
  prettier,
])
