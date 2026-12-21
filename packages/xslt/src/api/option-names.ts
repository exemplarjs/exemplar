import { EMPTY_SEQUENCE } from '@exemplarjs/xdm';
import { deepCopy, toExpandedKey } from '@exemplarjs/xpath/internal';
import { callListener, createXsltException, displayName, ExemplarErrorCode } from '@/errors';
import type { GlobalVariable } from '@/runtime/transform/global-variables';
import type { TransformListener } from './transform-listener.ts';

/** Values given by name, such as stylesheet parameters, by expanded key, as they are now; null and undefined are the empty sequence. */
export function toExpandedKeyMap(values: Readonly<Record<string, unknown>> | undefined): Map<string, unknown> {
  const byKey = new Map<string, unknown>();
  for (const [name, value] of Object.entries(values ?? {}))
    byKey.set(toExpandedKey(name), deepCopy(value) ?? EMPTY_SEQUENCE);
  return byKey;
}

/** A message on a subject giving each problem with the names, by expanded key, that have it; undefined when none has one. */
export function describeProblems(
  subject: string,
  keysByProblem: Readonly<Record<string, readonly string[]>>
): string | undefined {
  const problems = Object.entries(keysByProblem)
    .filter(([, keys]) => keys.length > 0)
    .map(([problem, keys]) => `${problem} ${keys.map((key) => displayName(key)).join(', ')}`);
  return problems.length === 0 ? undefined : `${subject}: ${problems.join('; ')}`;
}

/**
 * Whether each name of a stylesheet's parameters is only that of a static one, by expanded key. A static parameter of a
 * package it uses is left out, as only the compiler of the package sets it.
 */
export function staticFlagsByKey(globals: readonly GlobalVariable[]): ReadonlyMap<string, boolean> {
  const isStaticByKey = new Map<string, boolean>();
  for (const { name, isParameter, isReplaced, isStatic, isInLibrary } of globals) {
    // A package's code reads its own parameter though another of the name takes its place in the stylesheet.
    const isIgnored = isInLibrary ? isStatic : isReplaced;
    if (!isParameter || isIgnored) continue;
    isStaticByKey.set(name, isStatic && isStaticByKey.get(name) !== false);
  }
  return isStaticByKey;
}

/** Warns a listener of the names given, by expanded key, that set no parameter; nothing when there are none. */
function warnIgnored(
  listener: TransformListener,
  subject: string,
  keysByProblem: Readonly<Record<string, readonly string[]>>
): void {
  const message = describeProblems(subject, keysByProblem);
  if (message === undefined) return;
  const warning = createXsltException(ExemplarErrorCode.PARAMETERS_NOT_DECLARED, message);
  callListener(() => listener.warning?.(warning));
}

/** Warns a run's listener of the names in `parameters`, by expanded key, that set no parameter. */
export function warnIgnoredParameters(
  listener: TransformListener,
  keys: readonly string[],
  isStaticByKey: ReadonlyMap<string, boolean>
): void {
  warnIgnored(listener, 'Parameters ignored', {
    'the stylesheet declares no parameter': keys.filter((key) => !isStaticByKey.has(key)),
    "static, to be given in the compiler's staticParameters:": keys.filter((key) => isStaticByKey.get(key) === true),
  });
}

/** Warns a compiler's listener of the names in `staticParameters`, by expanded key, that no module declares. */
export function warnIgnoredStaticParameters(listener: TransformListener, keys: readonly string[]): void {
  warnIgnored(listener, 'Static parameters ignored', { 'the stylesheet declares no static parameter': keys });
}
