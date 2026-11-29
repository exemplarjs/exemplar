import { existsSync, readdirSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

/** The library packages, each with a Vitest config of its own. */
const PACKAGES = readdirSync('packages').filter((name) => existsSync(`packages/${name}/vitest.config.ts`));

/**
 * Every library package's integration tests, those in its `test/integration/`, with one coverage report across all
 * their sources and no thresholds. `pnpm test:integration packages/xpath` runs one package's.
 */
export default defineConfig({
  test: {
    projects: PACKAGES.map((name) => ({
      extends: `./packages/${name}/vitest.config.ts`,
      test: {
        name,
        root: `./packages/${name}`,
        // An extended config's include is added to, not replaced, so the other tests are excluded instead.
        exclude: ['**/node_modules/**', 'test/*.test.ts', 'test/!(integration)/**'],
      },
    })),
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary', 'html'],
      reportsDirectory: 'coverage/integration',
      reportOnFailure: true,
      include: ['packages/*/src/**/*.ts'],
    },
  },
});
