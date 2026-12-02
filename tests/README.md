# Tests

Vitest is configured for `unit/**/*.test.ts` and `integration/**/*.test.ts`. The default environment is Node; browser/component DOM tooling can be added when actual component tests need it. End-to-end tests will live in `e2e/` when a runnable application exists.

There are no tests yet. `bun run test:unit` invokes Vitest and explicitly allows an empty suite for this tooling-only scaffold; it does not demonstrate application correctness. Remove `--passWithNoTests` from the package script when the first real tests are added. `bun test` is Bun's separate test runner and is not the command for this suite.
