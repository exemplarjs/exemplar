import { defineConfig } from 'vitest/config';

/**
 * Every library package's integration tests, with one coverage report across all their sources and no thresholds.
 * The script picks the tests in `test/integration/`; `pnpm test:integration --project @exemplarjs/xpath` runs one package's.
 */
export default defineConfig({
  test: {
    projects: ['./packages/*/vitest.config.ts'],
    // Vitest reads this from the root config alone.
    silent: 'passed-only',
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary', 'html'],
      reportsDirectory: 'coverage/integration',
      reportOnFailure: true,
      // Coverage is relative to the repository, or to the package when `--project` picks one.
      include: ['packages/*/src/**/*.ts', 'src/**/*.ts'],
    },
  },
});
