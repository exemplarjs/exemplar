import { EMPTY_SEQUENCE, XdmValue } from '@exemplarjs/xdm';
import type { Location } from '@exemplarjs/xml';
import { ErrorFactory } from '@exemplarjs/xml/internal';
import type { XPathException } from '@exemplarjs/xpath';
import {
  after,
  attempt,
  type Awaitable,
  type DynamicContext,
  errorNameOf,
  type Expression,
  integerResult,
  qNameResult,
  stringResult,
} from '@exemplarjs/xpath/internal';
import { createXsltException, isCatchableError, XsltException } from '@/errors';
import { evaluateIn } from '@/runtime/core';
import { type NameTest, nameTestMatches } from '@/runtime/names';
import type { Output } from '@/runtime/output/output';
import type { SequenceOutput } from '@/runtime/output/sequence-output';
import { transformOf } from '@/runtime/transform/transform';
import { BodyInstruction, Instruction, runInstruction } from '../instruction.ts';

/** The variables in scope inside `xsl:catch`, in the order of their slots. */
export const ERROR_VARIABLES = ['code', 'description', 'value', 'module', 'line-number', 'column-number'] as const;

/** One `xsl:catch`: the name tests of the errors it catches, `*` by default, and what it does. */
export interface CatchClause {
  readonly tests: readonly NameTest[];
  readonly body: Instruction;
}

/** Where an error was raised, as `$err:module`, `$err:line-number` and `$err:column-number` give it; each empty when it is not known. */
function locationValuesOf(error: unknown): XdmValue[] {
  const location = error instanceof XsltException ? error.location : undefined;
  if (location === undefined) return [EMPTY_SEQUENCE, EMPTY_SEQUENCE, EMPTY_SEQUENCE];
  const module = location.systemId === undefined ? EMPTY_SEQUENCE : stringResult(location.systemId);
  return [module, integerResult(location.line), integerResult(location.column)];
}

/** An error an attempt with `rollback-output="no"` raised once it had written output, which it cannot take back. */
class AfterOutputError extends Error {
  constructor(cause: unknown) {
    super('An error was raised after output was written', { cause });
    this.name = 'AfterOutputError';
  }
}

/** Content whose errors, once it has written output, are marked as raised after it, as `rollback-output="no"` asks. */
export class WithoutRollbackInstruction extends BodyInstruction {
  run(context: DynamicContext, out: Output): Awaitable<void> {
    // The attempt's value is built in a sequence, which holds what it has written.
    const sequence = out as SequenceOutput;
    const wrapError = (error: unknown): never => {
      throw sequence.hasContent ? ErrorFactory.create(AfterOutputError, error) : error;
    };
    try {
      return runInstruction(this.body, context, out)?.catch(wrapError);
    } catch (error) {
      return wrapError(error);
    }
  }
}

/**
 * `xsl:try`: what its `select` or sequence constructor gives, unless that raises an error, when the first `xsl:catch`
 * that names the error runs in its place. Nothing the failed attempt constructed is kept.
 */
export class TryInstruction extends Instruction {
  readonly attempted: Expression;
  /** The slots of the error variables, in the order of `ERROR_VARIABLES`. */
  readonly slots: readonly number[];
  readonly catches: readonly CatchClause[];

  constructor(
    location: Location | undefined,
    attempted: Expression,
    slots: readonly number[],
    catches: readonly CatchClause[]
  ) {
    super(location);
    this.attempted = attempted;
    this.slots = slots;
    this.catches = catches;
  }

  run(context: DynamicContext, out: Output): Awaitable<void> {
    const { attempted } = this;
    return attempt<XdmValue, void>(
      // The output says whether it can take the value while the error is still the attempt's; adding it is not.
      () =>
        after(attempted.isAsync ? evaluateIn(attempted, context) : attempted.evaluate(context), (value) => {
          out.checkAppend(value);
          return value;
        }),
      (value) => out.append(value),
      (thrown) => this.recover(thrown, context, out)
    );
  }

  /**
   * Runs the first catch that names the error, or raises the error again when none does; XTDE3530 for one a catch
   * would take once output it cannot take back was written, which an outer `xsl:try` may catch.
   */
  recover(thrown: unknown, context: DynamicContext, out: Output): Awaitable<void> {
    const error = thrown instanceof AfterOutputError ? thrown.cause : thrown;
    if (!isCatchableError(error) || transformOf(context).uncatchableErrors.has(error)) throw error;
    const name = errorNameOf(error.code);
    const handler = this.catches.find(({ tests }) =>
      tests.some((test) => nameTestMatches(test, name.namespaceURI, name.localName))
    );
    if (handler === undefined) throw error;
    if (thrown instanceof AfterOutputError) {
      // An inner xsl:try's XTDE3530 is passed on as it is.
      if (error.code === 'XTDE3530') throw error;
      const message = `${error.message}; rollback-output="no", and output was written`;
      throw createXsltException('XTDE3530', message, this.location, undefined, error);
    }
    // An XdmError has no value.
    const value = (error as XPathException).value;
    const values: XdmValue[] = [
      qNameResult(name),
      stringResult(error.description),
      value instanceof XdmValue ? value : EMPTY_SEQUENCE,
      ...locationValuesOf(error),
    ];
    for (const [index, slot] of this.slots.entries()) context.variables[slot] = values[index] as XdmValue;
    return runInstruction(handler.body, context, out);
  }
}
