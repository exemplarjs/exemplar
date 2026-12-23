/** The modes a test runs in: compiled and run synchronously, asynchronously, and asynchronously with `w:wait` giving promises. */
export const EXECUTION_MODES = ['sync', 'async', 'async with promises'] as const;

/** One of the modes a test runs in. */
export type ExecutionMode = (typeof EXECUTION_MODES)[number];

/** The mode a test runs in when its project provides none. */
export const DEFAULT_EXECUTION_MODE: ExecutionMode = 'sync';

declare module 'vitest' {
  /** What the config provides to each integration test project. */
  export interface ProvidedContext {
    executionMode: ExecutionMode;
  }
}
