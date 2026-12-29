import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createVitestConfig } from '@exemplarjs/build-config';
import { BUILD_CONSTANTS } from './build-constants.ts';
import { EXECUTION_MODES } from './test/helpers/execution-modes.ts';

/** The integration tests, which run once in each execution mode. */
const INTEGRATION_TESTS = 'test/integration/**/*.test.ts';

/** What a test that runs in each execution mode imports its fixtures from. */
const MODE_FIXTURES_MODULE = '@test/helpers/fixtures';

/** The integration tests that do not use the mode fixtures, so are the same in every mode; they run in `sync` alone. */
const MODE_INDEPENDENT_TESTS = globSync(INTEGRATION_TESTS, { cwd: import.meta.dirname }).filter(
  (file) => !readFileSync(path.join(import.meta.dirname, file), 'utf8').includes(MODE_FIXTURES_MODULE)
);

/** How long an integration test may take, in milliseconds: their large tables run slowly under coverage. */
const INTEGRATION_TIMEOUT = 10_000;

export default createVitestConfig({
  // The tests run on the sources, so they replace the names the build does.
  define: BUILD_CONSTANTS,
  test: {
    // The memory test counts objects with an experimental function of Node's.
    execArgv: ['--disable-warning=ExperimentalWarning'],
    projects: [
      { test: { name: 'unit', exclude: ['**/node_modules/**', INTEGRATION_TESTS] } },
      ...EXECUTION_MODES.map((executionMode) => ({
        test: {
          name: executionMode,
          include: [INTEGRATION_TESTS],
          // A project's include is added to the default one, so the unit tests are excluded instead.
          exclude: [
            '**/node_modules/**',
            'test/*.test.ts',
            'test/!(integration)/**',
            ...(executionMode === 'sync' ? [] : MODE_INDEPENDENT_TESTS),
          ],
          testTimeout: INTEGRATION_TIMEOUT,
          provide: { executionMode },
        },
      })),
    ],
  },
});
