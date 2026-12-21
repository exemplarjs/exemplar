import type { XdmValue } from '@exemplarjs/xdm';
import { SingletonSequence } from '@exemplarjs/xdm/internal';
import { errorAt } from '@/api/xpath-exception';
import { Expression, readsOfAll } from '@/expressions/expression';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { checkArity, convertedArgument, FunctionItem, invoke } from '@/runtime/function-items';
import { functionOperand } from '@/runtime/function-operand';
import { signatureOf } from '@/static/matchers';
import { StaticTypes } from '@/types/static-type';

/**
 * A partial application, `f(?, b)` or `$f(a, ?)`: an anonymous function of one parameter for each
 * placeholder, which calls the function with the fixed arguments, evaluated and converted when it
 * is made, and its own in their places. XPTY0004 when the arguments are not as many as the
 * function takes.
 */
export class PartialApplication extends Expression {
  readonly #function: Expression;
  readonly #arguments: readonly (Expression | undefined)[];

  /** An application of what an expression gives to arguments, undefined for each placeholder. */
  constructor(target: Expression, argumentList: readonly (Expression | undefined)[]) {
    super(StaticTypes.ONE_ITEM, readsOfAll(argumentList, target.reads));
    this.#function = target;
    this.#arguments = argumentList;
  }

  evaluate(context: DynamicContext): XdmValue {
    try {
      const item = functionOperand(this.#function.evaluate(context));
      checkArity(item, this.#arguments.length);
      const fixed = this.#arguments.map((argument, index) =>
        argument === undefined ? undefined : convertedArgument(item, argument.evaluate(context), index)
      );
      const signature = signatureOf(item);
      const parameterTypes = signature.parameterTypes.filter((_, index) => fixed[index] === undefined);
      const partial = new FunctionItem(undefined, { parameterTypes, returnType: signature.returnType }, (args) => {
        let next = 0;
        return invoke(
          item,
          fixed.map((value) => value ?? (args[next++] as XdmValue))
        );
      });
      return new SingletonSequence(partial);
    } catch (error) {
      throw errorAt(error, this.start);
    }
  }
}
