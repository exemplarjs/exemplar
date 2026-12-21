import { castAs, Decimal, EMPTY_SEQUENCE, numericNegate, type RoundingMode, XdmAtomicValue, XS } from '@exemplarjs/xdm';
import { NumericKind, numericKind, SingletonSequence, tryCastAs } from '@exemplarjs/xdm/internal';
import { Radix } from '@exemplarjs/xml/internal';
import type { FunctionDefinition } from '@/functions/function-library';
import { defineFocusFunction, defineFunction, definePlainFunction } from '@/functions/signatures';
import { atomizeOptional } from '@/runtime/atomization';
import { READS_ITEM } from '@/runtime/dynamic-context';
import { roundDouble, roundInteger } from './rounding.ts';
import { doubleResult, numberArgument, optionalAtomic } from './values.ts';

/** The most places, either side of the point, a rounding function rounds to; more make no difference. */
const MAX_ROUNDING_PLACES = 10_000;

/** A number rounded by a mode to a number of places, keeping its numeric kind. */
function rounded(value: XdmAtomicValue, places: number, mode: RoundingMode): XdmAtomicValue {
  const kind = numericKind(value);
  const content = value.value;
  if (kind === NumericKind.INTEGER) return XdmAtomicValue.integer(roundInteger(content as bigint, places, mode));
  if (kind === NumericKind.DECIMAL) return XdmAtomicValue.decimal((content as Decimal).round(places, mode));
  const result = roundDouble(content as number, places, mode);
  return kind === NumericKind.FLOAT ? XdmAtomicValue.float(Math.fround(result)) : XdmAtomicValue.double(result);
}

/** A function of one optional number that keeps its numeric kind. */
function numericFunction(name: string, operation: (value: XdmAtomicValue) => XdmAtomicValue): FunctionDefinition {
  return defineFunction(`fn:${name}($arg as xs:numeric?) as xs:numeric?`, ([arg]) => {
    const value = optionalAtomic(arg);
    return value === undefined ? EMPTY_SEQUENCE : new SingletonSequence(operation(value));
  });
}

/** Whether a number is below zero, or is the negative zero of a double or float. */
export function isNegative(value: XdmAtomicValue): boolean {
  const content = value.value as Decimal | bigint | number;
  if (typeof content === 'number') return content < 0 || Object.is(content, -0);
  return content instanceof Decimal ? content.sign() < 0 : content < 0n;
}

/** `fn:abs`: the value without its sign, one of a type derived from `xs:integer` becoming a `xs:integer`. */
function absolute(value: XdmAtomicValue): XdmAtomicValue {
  if (isNegative(value)) return numericNegate(value);
  return value.isInteger ? castAs(value, XS.integer) : value;
}

/** A rounding function, to whole numbers when it is given no number of places. */
function roundingFunction(name: string, mode: RoundingMode): FunctionDefinition {
  return defineFunction(
    `fn:${name}($arg as xs:numeric?, $precision? as xs:integer) as xs:numeric?`,
    ([arg, precision]) => {
      const value = optionalAtomic(arg);
      if (value === undefined) return EMPTY_SEQUENCE;
      const places = precision === undefined ? 0 : numberArgument(precision);
      const limitedPlaces = Math.max(Math.min(places, MAX_ROUNDING_PLACES), -MAX_ROUNDING_PLACES);
      return new SingletonSequence(rounded(value, limitedPlaces, mode));
    }
  );
}

/** `fn:number`: a value as a double, NaN when it is empty or does not cast. */
export function numberOf(value: XdmAtomicValue | undefined): number {
  if (value === undefined) return Number.NaN;
  const double = tryCastAs(value, XS.double);
  return double === undefined ? Number.NaN : (double.value as number);
}

/** The math functions of one double that JavaScript has by the same name. */
const MATH_FUNCTIONS = ['exp', 'log', 'log10', 'sqrt', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan'] as const;

/** A math function of one optional double. */
function mathFunction(name: string, operation: (value: number) => number): FunctionDefinition {
  return definePlainFunction(`math:${name}($arg as xs:double?) as xs:double?`, (_, value?: number) =>
    value === undefined ? undefined : operation(value)
  );
}

/** `math:pow`, with IEEE 754's answers where JavaScript's differ: 1 to any power, even NaN, and -1 to an infinite power are 1. */
function power(base: number, exponent: number): number {
  if (base === 1 || (base === -1 && !Number.isFinite(exponent) && !Number.isNaN(exponent))) return 1;
  return base ** exponent;
}

/** The functions on numbers (F&O §4.4 and §4.5) and the math functions (§4.8). */
export const NUMBER_FUNCTIONS: readonly FunctionDefinition[] = [
  numericFunction('abs', absolute),
  numericFunction('ceiling', (value) => rounded(value, 0, 'ceiling')),
  numericFunction('floor', (value) => rounded(value, 0, 'floor')),
  roundingFunction('round', 'half-up'),
  roundingFunction('round-half-to-even', 'half-even'),
  defineFocusFunction(READS_ITEM, 'fn:number() as xs:double', (_, context) => {
    const item = new SingletonSequence(context.contextItem());
    return doubleResult(numberOf(atomizeOptional(item, 'The context item')));
  }),
  defineFunction('fn:number($arg as xs:anyAtomicType?) as xs:double', ([arg]) =>
    doubleResult(numberOf(optionalAtomic(arg)))
  ),
  definePlainFunction('math:pi() as xs:double', () => Math.PI),
  ...MATH_FUNCTIONS.map((name) => mathFunction(name, Math[name])),
  mathFunction('exp10', (value) => Radix.DECIMAL ** value),
  defineFunction('math:pow($x as xs:double?, $y as xs:numeric) as xs:double?', ([x, y]) => {
    const base = optionalAtomic(x);
    if (base === undefined) return EMPTY_SEQUENCE;
    const exponent = castAs(optionalAtomic(y) as XdmAtomicValue, XS.double).value as number;
    return doubleResult(power(base.value as number, exponent));
  }),
  definePlainFunction('math:atan2($y as xs:double, $x as xs:double) as xs:double', (_, y: number, x: number) =>
    Math.atan2(y, x)
  ),
];
