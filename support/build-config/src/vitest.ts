import { defaultClientConditions, defaultServerConditions } from 'vite';
import { type ViteUserConfig, defineConfig, mergeConfig } from 'vitest/config';

/** The export condition naming each @exemplarjs package's sources. */
export const SOURCE_CONDITION = 'exemplar-source';

/** Whether this run measures coverage. */
const MEASURES_COVERAGE = process.argv.some((argument) => argument.startsWith('--coverage'));

/** What lets test files share workers under coverage: see `coverage-setup.ts`. */
const COVERAGE_SETTINGS = {
  setupFiles: ['@exemplarjs/build-config/coverage-setup'],
  // Code optimized in the background could be put in place after the set-up.
  execArgv: ['--no-concurrent-recompilation'],
};

/**
 * Shared Vitest settings for a package: tests in `test/`, run on every @exemplarjs package's sources. Test files share
 * workers and the modules loaded there, so a file that mocks modules must run in a project with `isolate: true`.
 */
export function createVitestConfig(options: ViteUserConfig = {}): ViteUserConfig {
  const base = defineConfig({
    resolve: { tsconfigPaths: true, conditions: [SOURCE_CONDITION, ...defaultClientConditions] },
    ssr: { resolve: { conditions: [SOURCE_CONDITION, ...defaultServerConditions] } },
    test: {
      include: ['test/**/*.test.ts'],
      isolate: false,
      ...(MEASURES_COVERAGE ? COVERAGE_SETTINGS : {}),
      // What a test writes to the console matters only where it fails. A root config must set this for its own runs.
      silent: 'passed-only',
      coverage: { provider: 'v8', reporter: ['text', 'json', 'json-summary'], include: ['src/**/*.ts'] },
    },
  });
  return mergeConfig(base, options);
}
