# Tests

Vitest is configured for `unit/**/*.test.ts` and `integration/**/*.test.ts`. The default environment is Node; browser/component DOM tooling can be added when actual component tests need it. End-to-end tests will live in `e2e/` when a runnable application exists.

`bun run test:unit` runs Vitest over both folders and fails if no tests are found. `bun test` is Bun's separate test runner and is not the command for this suite.
