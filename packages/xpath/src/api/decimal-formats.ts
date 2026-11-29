import { InvalidArgumentError } from '@exemplarjs/xml';
import { ErrorFactory, isNcName } from '@exemplarjs/xml/internal';
import {
  type DecimalFormat,
  findDecimalFormatFault,
  DEFAULT_DECIMAL_FORMAT,
  isDecimalFormatValue,
} from '@/functions/formatting/number-picture';
import { splitEQName } from '@/static/name-resolution';

/**
 * The properties of a decimal format, which `format-number` reads its picture and writes its
 * number with; each one left out has the default F&O §4.7.2 gives. All are single characters but
 * `infinity` and `notANumber`.
 *
 * @example
 * new XPathCompiler({ decimalFormat: { decimalSeparator: ',', groupingSeparator: '.' } });
 */
export interface DecimalFormatProperties {
  readonly decimalSeparator?: string;
  readonly groupingSeparator?: string;
  readonly exponentSeparator?: string;
  readonly percent?: string;
  readonly perMille?: string;
  /** The zero of the digits mandatory digits are written in, such as `'٠'` for Arabic-Indic digits. */
  readonly zeroDigit?: string;
  readonly digit?: string;
  readonly patternSeparator?: string;
  readonly minusSign?: string;
  readonly infinity?: string;
  readonly notANumber?: string;
}

/** The error for a decimal format the options cannot have. */
function createFormatError(message: string): InvalidArgumentError {
  return ErrorFactory.create(InvalidArgumentError, message);
}

/** A decimal format from the properties given, named as an error would name it. */
function decimalFormatOf(properties: DecimalFormatProperties, name: string): DecimalFormat {
  const format: Record<string, string | number> = { ...DEFAULT_DECIMAL_FORMAT };
  for (const [property, value] of Object.entries(properties) as [string, string | undefined][]) {
    if (value === undefined) continue;
    if (!Object.hasOwn(DEFAULT_DECIMAL_FORMAT, property))
      throw createFormatError(
        `${property} is not a property of a decimal format, as the decimal format ${name} gives it`
      );
    if (!isDecimalFormatValue(property, value))
      throw createFormatError(`The ${property} of the decimal format ${name} must be one character`);
    format[property] = property === 'zeroDigit' ? (value.codePointAt(0) as number) : value;
  }
  const fault = findDecimalFormatFault(format as unknown as DecimalFormat);
  if (fault === 'zero digit')
    throw createFormatError(`The zeroDigit of the decimal format ${name} must be a digit of value zero`);
  if (fault === 'same characters')
    throw createFormatError(`The characters the decimal format ${name} uses in a picture must all be different`);
  return format as unknown as DecimalFormat;
}

/** The expanded key of a decimal format's name: `name`, or `Q{uri}local` for one in a namespace. */
function decimalFormatKey(name: string): string {
  const parts = splitEQName(name);
  if (parts === undefined || parts.prefix !== '' || !isNcName(parts.localName))
    throw createFormatError(`${name} is no decimal format name: write Q{uri}local for one in a namespace`);
  return `Q{${parts.uri ?? ''}}${parts.localName}`;
}

/**
 * The decimal formats of a compiler, by expanded key, as the static context holds them, the
 * default one under `''`; undefined when the options give none.
 */
export function decimalFormatsOf(
  defaultFormat: DecimalFormatProperties | undefined,
  named: Readonly<Record<string, DecimalFormatProperties>> | undefined
): ReadonlyMap<string, DecimalFormat> | undefined {
  if (defaultFormat === undefined && named === undefined) return undefined;
  const formats = new Map<string, DecimalFormat>();
  if (defaultFormat !== undefined) formats.set('', decimalFormatOf(defaultFormat, 'decimalFormat'));
  for (const [name, properties] of Object.entries(named ?? {})) {
    const key = decimalFormatKey(name);
    if (formats.has(key)) throw createFormatError(`The decimal format ${name} is given twice`);
    formats.set(key, decimalFormatOf(properties, name));
  }
  return formats;
}
