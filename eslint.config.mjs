import js from '@eslint/js'
import prettier from 'eslint-config-prettier'
import vue from 'eslint-plugin-vue'
import { defineConfig } from 'eslint/config'
import globals from 'globals'
import tseslint from 'typescript-eslint'

const SHORTCUT = /shortcut:/i
const shortcutMessage = 'Fix the shortcut or open a ticket.'

// `no-warning-comments` sees script comments only; this covers a Vue file's template and styles.
const noShortcutInVue = {
  create: ({ report, sourceCode }) => ({
    Program(program) {
      const styles = sourceCode.parserServices
        .getDocumentFragment?.()
        ?.children.filter((node) => node.name === 'style')
        .flatMap((style) => style.children)
      for (const { range, value } of [
        ...(program.templateBody?.comments ?? []),
        ...(styles ?? []),
      ]) {
        const at = value.search(SHORTCUT)
        if (at >= 0) {
          report({ loc: sourceCode.getLocFromIndex(range[0] + at), message: shortcutMessage })
        }
      }
    },
  }),
}

// ESLint has no parser for these files, so a processor searches their text instead.
const noShortcutInText = () => {
  let found = []
  return {
    preprocess(text) {
      found = text.split('\n').flatMap((line, i) => {
        const column = line.search(SHORTCUT) + 1
        return column ? [{ message: shortcutMessage, line: i + 1, column, severity: 2 }] : []
      })
      return []
    },
    postprocess: () => found,
  }
}

const noShowModal = [
  'error',
  {
    selector: 'MemberExpression[property.name="showModal"]',
    message: 'Open dialogs with src/composables/useDialog.ts, which owns closing and focus.',
  },
]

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
    files: ['src/**/*.{ts,vue}'],
    ignores: ['src/composables/useDialog.ts'],
    rules: { 'no-restricted-syntax': noShowModal, 'vue/no-restricted-syntax': noShowModal },
  },
  {
    files: ['server/**/*.ts', 'tests/**/*.ts', '*.config.{ts,mjs}'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['server/**/*.ts'],
    ignores: ['server/utils/log.ts'],
    rules: { 'no-console': 'error' },
  },
  {
    files: ['{src,server,shared,db,scripts,tests}/**/*.{ts,js,mjs,vue}'],
    plugins: { local: { rules: { 'no-shortcut-in-vue': noShortcutInVue } } },
    rules: {
      'no-warning-comments': ['error', { terms: ['shortcut:'], location: 'anywhere' }],
      'local/no-shortcut-in-vue': 'error',
    },
  },
  { files: ['**/*.{css,sh,sql,html,yml}'], processor: noShortcutInText() },
  {
    files: ['**/*.vue'],
    languageOptions: { parserOptions: { parser: tseslint.parser } },
  },
  prettier,
])
