import { Decimal, numericArithmetic, XdmAtomicValue } from '@exemplarjs/xdm';
import { absoluteDecimal, toDecimal } from '@exemplarjs/xdm/internal';
import { LruCache, trimWhitespace } from '@exemplarjs/xml/internal';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import { isNegative } from '@/functions/core/numbers';
import { optionalAtomic, optionalString, stringArgument, stringResult } from '@/functions/core/values';
import {
  CALL_CACHE_CAPACITY,
  type FunctionDefinition,
  type FunctionImplementation,
} from '@/functions/function-library';
import { definePreparedFunction } from '@/functions/signatures';
import type { EvaluationContext } from '@/static/static-context';
import { inFamily } from './digit-families.ts';
import { decimalDigits, formatDigits, formatFraction } from './digit-pattern.ts';
import {
  type DecimalFormat,
  DEFAULT_DECIMAL_FORMAT,
  type NumberPicture,
  parseNumberPicture,
  type SubPicture,
} from './number-picture.ts';

/** Whether a number is a double or float that is NaN or infinite. */
function isNotFinite(number: XdmAtomicValue): boolean {
  return typeof number.value === 'number' && !Number.isFinite(number.value);
}

/** A finite number's magnitude as an exact decimal, a float by the digits a float needs. */
function magnitudeOf(number: XdmAtomicValue): Decimal {
  return absoluteDecimal(toDecimal(number));
}

/** The exponent of ten that leaves a non-negative decimal as many integer digits as a sub-picture's mantissa has; 0 for zero or a picture without one. */
function exponentOf(value: Decimal, subPicture: SubPicture): number {
  if (subPicture.minimumExponentDigits === undefined || value.isZero()) return 0;
  const magnitude = value.digits.toString().length - value.scale;
  return magnitude - subPicture.scalingFactor;
}

/** The digits of a finite number's magnitude as a sub-picture writes them, with its exponent if it has one. */
function writeFinite(value: Decimal, subPicture: SubPicture, format: DecimalFormat): string {
  const exponentDigits = subPicture.minimumExponentDigits;
  // Rounding comes after the exponent is chosen, so 0.99999999 with `0.0e0` is `10.0e-1`.
  const exponent = exponentOf(value, subPicture);
  const mantissa = exponent === 0 ? value : Decimal.of(value.digits, value.scale + exponent);
  const { integer, fraction } = decimalDigits(mantissa.round(subPicture.fraction.digitSigns, 'half-even'));
  const fractionDigits = formatFraction(fraction, subPicture.fraction);
  let written = formatDigits(integer, subPicture.integer);
  if (fractionDigits !== '') written += `${format.decimalSeparator}${fractionDigits}`;
  if (exponentDigits === undefined) return written;
  const sign = exponent < 0 ? format.minusSign : '';
  const exponentText = inFamily(String(Math.abs(exponent)).padStart(exponentDigits, '0'), subPicture.integer.zero);
  return `${written}${format.exponentSeparator}${sign}${exponentText}`;
}

/**
 * A number as a parsed picture writes it in a decimal format (F&O §4.7.5): NaN as the format's NaN
 * string; a negative number by the negative sub-picture, or by the positive one after a minus
 * sign; rounded half to even to the fraction digits the picture allows.
 */
function formatNumber(number: XdmAtomicValue, picture: NumberPicture, format: DecimalFormat): string {
  const { positive, negative } = picture;
  if (Number.isNaN(number.value)) return format.notANumber;
  const negativeNumber = isNegative(number);
  const subPicture = negativeNumber && negative !== undefined ? negative : positive;
  const sign = negativeNumber && negative === undefined ? format.minusSign : '';
  // A percent or per-mille multiplies in the number's own type, so a double or float may overflow.
  const adjusted =
    subPicture.factor === 1 ? number : numericArithmetic('*', number, XdmAtomicValue.integer(subPicture.factor));
  const body = isNotFinite(adjusted) ? format.infinity : writeFinite(magnitudeOf(adjusted), subPicture, format);
  return `${sign}${subPicture.prefix}${body}${subPicture.suffix}`;
}

/**
 * The decimal format a name names among those the static context declares, the unnamed one for an
 * absent name; FODF1280 for a name none has. A prefix is resolved by the static context.
 */
function decimalFormatNamed(name: string | undefined, evaluationContext: EvaluationContext): DecimalFormat {
  const formats = evaluationContext.decimalFormats;
  if (name === undefined) return formats?.get('') ?? DEFAULT_DECIMAL_FORMAT;
  const written = trimWhitespace(name);
  const colon = written.indexOf(':');
  const isExpanded = written.startsWith('Q{');
  const namespaceURI = colon === -1 || isExpanded ? '' : evaluationContext.resolvePrefix(written.slice(0, colon));
  const key = isExpanded ? written : `Q{${namespaceURI ?? ''}}${written.slice(colon + 1)}`;
  const format = namespaceURI === undefined ? undefined : formats?.get(key);
  return format ?? dynamicError(XPathErrorCode.UNKNOWN_DECIMAL_FORMAT, `There is no decimal format named '${written}'`);
}

/**
 * `fn:format-number`: a number as a picture writes it, in the default or a named decimal format.
 * Each place it is called from keeps the pictures it has parsed for the format it last used.
 */
function createNumberFormatter(evaluationContext: EvaluationContext): FunctionImplementation {
  let pictures = new LruCache<string, NumberPicture>(CALL_CACHE_CAPACITY);
  let cachedFormat = DEFAULT_DECIMAL_FORMAT;
  const parse = (picture: string): NumberPicture => parseNumberPicture(picture, cachedFormat);
  return (args) => {
    const format = decimalFormatNamed(optionalString(args[2]), evaluationContext);
    if (format !== cachedFormat) {
      pictures = new LruCache(CALL_CACHE_CAPACITY);
      cachedFormat = format;
    }
    const number = optionalAtomic(args[0]) ?? XdmAtomicValue.double(Number.NaN);
    const picture = pictures.computeIfAbsent(stringArgument(args[1]), parse);
    return stringResult(formatNumber(number, picture, format));
  };
}

/** `fn:format-number` (F&O §4.7.2). */
export const FORMAT_NUMBER_FUNCTIONS: readonly FunctionDefinition[] = [
  definePreparedFunction(
    'fn:format-number($value as xs:numeric?, $picture as xs:string, $decimal-format-name? as xs:string?) as xs:string',
    createNumberFormatter
  ),
];
