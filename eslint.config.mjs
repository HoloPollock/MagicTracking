import js from '@eslint/js'
import prettier from 'eslint-config-prettier'
import vue from 'eslint-plugin-vue'
import { defineConfig } from 'eslint/config'
import globals from 'globals'
import tseslint from 'typescript-eslint'

// `no-warning-comments` sees script comments only; this covers `<!-- -->` in Vue templates.
const noShortcutInTemplate = {
  create: (context) => ({
    Program(program) {
      for (const comment of program.templateBody?.comments ?? []) {
        if (/shortcut:/i.test(comment.value)) {
          context.report({ loc: comment.loc, message: 'Fix the shortcut or open a ticket.' })
        }
      }
    },
  }),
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
    ignores: [
      'src/composables/useDialog.ts',
      // Not moved to useDialog yet (#633); take each file off as it moves.
      'src/components/TeamSwitcher.vue',
      'src/components/decks/DeckSheet.vue',
      'src/components/logger/DeckPicker.vue',
      'src/components/logger/TeammatePicker.vue',
      'src/components/results/FiltersSheet.vue',
      'src/pages/LoggerPage.vue',
    ],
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
    plugins: { local: { rules: { 'no-shortcut-in-template': noShortcutInTemplate } } },
    rules: {
      'no-warning-comments': ['error', { terms: ['shortcut:'], location: 'anywhere' }],
      'local/no-shortcut-in-template': 'error',
    },
  },
  {
    files: ['**/*.vue'],
    languageOptions: { parserOptions: { parser: tseslint.parser } },
  },
  prettier,
])
