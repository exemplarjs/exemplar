import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';
import xsltConfig from './packages/xslt/vitest.config.ts';

/** The library packages, whose tests run in Chromium, Firefox and WebKit too. */
const PACKAGES = [
  'xml',
  'sax',
  'writer',
  'dom',
  'canonical',
  'validation',
  'xinclude',
  'catalog',
  'encodings-cjk',
  'xdm',
  'xpath',
];

/** Tests named `.node.test.ts` need a file system. */
const NODE_TESTS = 'test/**/*.node.test.ts';

/** How a browser project runs; new for each, as Vitest names the instances it is given. */
function browserSettings() {
  return {
    // Shared CI runners run three browsers at once, and Firefox is the slowest, so allow twice the default.
    testTimeout: 30_000,
    browser: {
      enabled: true,
      headless: true,
      provider: playwright(),
      instances: [{ browser: 'chromium' }, { browser: 'firefox' }, { browser: 'webkit' }],
    },
  };
}

/** xslt's projects, its unit tests and its integration tests in each execution mode, each run in the browsers too. */
const XSLT_PROJECTS = xsltConfig.test.projects.map(({ test }) => ({
  extends: './packages/xslt/vitest.config.ts',
  test: {
    ...test,
    name: `xslt ${test.name}`,
    root: './packages/xslt',
    exclude: [...test.exclude, NODE_TESTS],
    ...browserSettings(),
  },
}));

export default defineConfig({
  test: {
    // Vitest reads this from the root config alone.
    silent: 'passed-only',
    projects: [
      ...PACKAGES.map((name) => ({
        extends: `./packages/${name}/vitest.config.ts`,
        test: { name, root: `./packages/${name}`, exclude: [NODE_TESTS], ...browserSettings() },
      })),
      ...XSLT_PROJECTS,
    ],
  },
});
