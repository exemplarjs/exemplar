import { defineConfig } from 'vitest/config';
import { BaseSequencer } from 'vitest/node';

/** The files that took longer than this last time, in milliseconds, start before all others. */
const LONG_DURATION = 2000;

/** Starts with the files that took longest last time, whichever project they are in, so that none is left running alone. */
class LongFilesFirst extends BaseSequencer {
  async sort(files) {
    const durationOf = (file) => this.ctx.cache.getTestSpecificationResult(file)?.duration ?? 0;
    // eslint-disable-next-line unicorn/no-array-sort -- the sequencer's own method, not an array's
    const sorted = await super.sort(files);
    const long = sorted.filter((file) => durationOf(file) > LONG_DURATION);
    // The others stay together by project, as Vitest sorted them, since a worker runs the files of one project.
    const others = sorted.filter((file) => durationOf(file) <= LONG_DURATION);
    return [...long.toSorted((a, b) => durationOf(b) - durationOf(a)), ...others];
  }
}

/** Whether the command line sets an order, such as `--sequence.shuffle.files`, which a sequencer would override. */
const SETS_ORDER = process.argv.some((argument) => argument.startsWith('--sequence'));

/**
 * Every library package's tests and the examples in one run. `pnpm test:coverage` leaves out the integration tests, so
 * its one report across the packages shows what the unit tests cover; `pnpm test:integration` reports on the others.
 */
export default defineConfig({
  test: {
    projects: ['./packages/*/vitest.config.ts', './examples'],
    // Vitest reads this from the root config alone.
    silent: 'passed-only',
    sequence: SETS_ORDER ? {} : { sequencer: LongFilesFirst },
    coverage: {
      provider: 'v8',
      // lcov for SonarQube Cloud.
      reporter: ['text', 'json', 'json-summary', 'lcovonly'],
      reportOnFailure: true,
      // Relative to the repository, or to each package when `--project` picks among them.
      include: ['packages/*/src/**/*.ts', 'src/**/*.ts'],
      thresholds: { statements: 99, branches: 98, functions: 99, lines: 99 },
    },
  },
});
