import type { XdmValue } from '@exemplarjs/xdm';
import type { Converters } from '@exemplarjs/xpath';
import {
  type Awaitable,
  type DynamicContext,
  type Expression,
  type SequenceTypeMatcher,
} from '@exemplarjs/xpath/internal';
import { convertToType, dynamicError, parameterFromJS, parameterRole } from '@/errors';
import { computeIfAbsent, evaluateIn, FINISHED } from '@/runtime/core';
import { callOf } from '@/runtime/templates/template-call';

/** A template's `xsl:param`, compiled. */
export interface TemplateParameter {
  readonly name: string;
  readonly id: number;
  readonly slot: number;
  readonly isRequired: boolean;
  readonly isTunnel: boolean;
  readonly type: SequenceTypeMatcher | undefined;
  /** What the parameter is called in a type error. */
  readonly describeRole: () => string;
  readonly defaultValue: Expression;
}

/** The parameters of a template that declares none, shared. */
export const NO_PARAMETERS: readonly TemplateParameter[] = Object.freeze([]);

/** A JavaScript value the caller of a run gave for template parameters, converted once to each type they declare. */
export class LazyParameterValue {
  readonly #value: unknown;
  readonly #converters: Converters;
  readonly #converted = new Map<SequenceTypeMatcher | undefined, XdmValue>();

  constructor(value: unknown, converters: Converters) {
    this.#value = value;
    this.#converters = converters;
  }

  /** The value as one of a parameter's type; XTTE0590, named by `describeRole`, when the type cannot take it. */
  valueAs(type: SequenceTypeMatcher | undefined, describeRole: () => string): XdmValue {
    return computeIfAbsent(this.#converted, type, () =>
      parameterFromJS(this.#value, type, describeRole, this.#converters)
    );
  }
}

/** A value passed for a parameter, as one of its type; XTTE0590 when the type cannot take it. */
function convertParameterValue(
  value: XdmValue | LazyParameterValue,
  { type, describeRole }: TemplateParameter
): XdmValue {
  if (value instanceof LazyParameterValue) return value.valueAs(type, describeRole);
  return type === undefined ? value : convertToType(value, type, describeRole, 'XTTE0590');
}

/**
 * Gives a template's parameters from an index on their values: those passed, converted to their
 * types, or their defaults, a default that waits waited for before the next. A value already in a
 * parameter's slot is one `xsl:call-template` wrote there; others are found among those the call passes.
 */
export function bindParameters(
  parameters: readonly TemplateParameter[],
  from: number,
  context: DynamicContext
): Awaitable<void> {
  const { args } = callOf(context);
  for (let index = from; index < parameters.length; index++) {
    const parameter = parameters[index] as TemplateParameter;
    const passedValue =
      context.variables[parameter.slot] ?? (parameter.isTunnel ? args.tunnel : args)?.valueFor(parameter.id);
    if (passedValue !== undefined) {
      context.variables[parameter.slot] = convertParameterValue(passedValue, parameter);
      continue;
    }
    if (parameter.isRequired) dynamicError('XTDE0700', `${parameterRole(parameter.name)} needs a value`);
    const { defaultValue } = parameter;
    const value = defaultValue.isAsync ? evaluateIn(defaultValue, context) : defaultValue.evaluate(context);
    if (value instanceof Promise) {
      return value.then((resolvedValue) => {
        context.variables[parameter.slot] = resolvedValue;
        return bindParameters(parameters, index + 1, context);
      });
    }
    context.variables[parameter.slot] = value;
  }
  return FINISHED;
}
