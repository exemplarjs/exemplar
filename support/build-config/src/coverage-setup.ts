/** Runs before each test file under coverage, so that V8 counts every call the file makes though it shares a worker. */
import type { Session } from 'node:inspector/promises';

/** Where a worker keeps its session: closing one, or losing it to garbage collection, ends the worker's coverage. */
const worker = globalThis as { coverageSession?: Session; process?: Partial<NodeJS.Process> };

// A browser has no inspector, and needs none as its test files share nothing.
const inspector = worker.process?.getBuiltinModule?.('node:inspector/promises');

if (inspector !== undefined) {
  if (worker.coverageSession === undefined) {
    worker.coverageSession = new inspector.Session();
    worker.coverageSession.connect();
    await worker.coverageSession.post('Profiler.enable');
  }
  // Starting again drops the code V8 optimized for earlier files, in which it does not count every call.
  await worker.coverageSession.post('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
}
