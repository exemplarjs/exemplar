import type { XMLGregorianCalendar } from '@exemplarjs/xdm';
import { HOURS_PER_HALF_DAY, powerOfTen } from '@exemplarjs/xdm/internal';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import { dayOfYear, isoWeekday, weekOfMonth, weekOfYear } from './date-components.ts';
import { type NamedValue, type NameKind, type NameLanguage, writeName } from './date-names.ts';
import { type Component, isNameCase, type NameCase, type VariableMarker, type WidthModifier } from './date-picture.ts';
import {
  decimalDigits,
  type DigitPattern,
  formatFraction,
  hasDecimalDigit,
  parseFractionPattern,
} from './digit-pattern.ts';
import { formatInteger, parsePrimaryToken } from './integer-format.ts';
import { formatTimezone } from './timezone-format.ts';

/** What a marker is written with besides the value: the language for names, and the calendar. */
export interface RenderContext {
  readonly language: NameLanguage;
  readonly calendar: string;
}

/** A date and time, as a value is read once it is known to have what a component needs. */
type DateTime = XMLGregorianCalendar<'dateTime'>;

/** The hour of a time on a clock of twelve hours. */
function clockHourOfAmPm({ hour }: DateTime): number {
  return hour % HOURS_PER_HALF_DAY || HOURS_PER_HALF_DAY;
}

/** The half of the day a time is in: 1 for am, 2 for pm. */
function dayPeriodOf({ hour }: DateTime): number {
  return Math.floor(hour / HOURS_PER_HALF_DAY) + 1;
}

/** The numbers of the eras, by which they are named. */
const BC = 1;
const AD = 2;

/** The era a date is in. */
function eraOf({ year }: DateTime): number {
  return year > 0 ? AD : BC;
}

/**
 * How a component is written: its default presentation modifier, whether it needs the value's date or its time, how to
 * get its number, and the kind of name that number has, which some components are written by whatever a marker asks.
 */
interface ComponentRule {
  readonly defaultPresentation: string;
  readonly needs?: 'date' | 'time';
  readonly toNumber?: (value: DateTime) => number;
  readonly nameKind?: NameKind;
  readonly isAlwaysNamed?: boolean;
}

/** How each component is written (F&O §9.8.4.2); fractions, timezones and calendars have writers of their own. */
const COMPONENT_RULES: Readonly<Record<Component, ComponentRule>> = {
  Y: { defaultPresentation: '1', needs: 'date', toNumber: ({ year }) => Math.abs(year) },
  M: { defaultPresentation: '1', needs: 'date', toNumber: ({ month }) => month, nameKind: 'month' },
  D: { defaultPresentation: '1', needs: 'date', toNumber: ({ day }) => day },
  d: { defaultPresentation: '1', needs: 'date', toNumber: dayOfYear },
  F: { defaultPresentation: 'n', needs: 'date', toNumber: isoWeekday, nameKind: 'weekday' },
  W: { defaultPresentation: '1', needs: 'date', toNumber: weekOfYear },
  w: { defaultPresentation: '1', needs: 'date', toNumber: weekOfMonth },
  H: { defaultPresentation: '1', needs: 'time', toNumber: ({ hour }) => hour },
  h: { defaultPresentation: '1', needs: 'time', toNumber: clockHourOfAmPm },
  P: { defaultPresentation: 'n', needs: 'time', toNumber: dayPeriodOf, nameKind: 'dayPeriod', isAlwaysNamed: true },
  m: { defaultPresentation: '01', needs: 'time', toNumber: ({ minute }) => minute },
  s: { defaultPresentation: '01', needs: 'time', toNumber: ({ second }) => second },
  f: { defaultPresentation: '1', needs: 'time' },
  Z: { defaultPresentation: '01:01' },
  z: { defaultPresentation: '01:01' },
  C: { defaultPresentation: 'n' },
  E: { defaultPresentation: 'n', needs: 'date', toNumber: eraOf, nameKind: 'era', isAlwaysNamed: true },
};

/** The presentation a number is written in: the marker's own unless it asks for a name, else `1` with a width, else the default. */
function numberPresentation(marker: VariableMarker): string {
  if (marker.presentation !== undefined && !isNameCase(marker.presentation)) return marker.presentation;
  return marker.width === undefined ? COMPONENT_RULES[marker.component].defaultPresentation : '1';
}

/** The most digits a marker keeps: the width's maximum, or without a width the digit signs of a pattern with several. */
function maximumDigits(pattern: DigitPattern | undefined, width: WidthModifier | undefined): number | undefined {
  if (width !== undefined) return width.maximum;
  return pattern !== undefined && pattern.digitSigns > 1 ? pattern.digitSigns : undefined;
}

/** A non-negative number as a marker writes it: by its token, padded to the width's minimum, a year cut to its maximum. */
function writeNumber(value: bigint, marker: VariableMarker): string {
  const code = XPathErrorCode.INVALID_DATE_TIME_PICTURE;
  const token = (marker.numberToken ??= parsePrimaryToken(numberPresentation(marker), code, marker.alphabetic));
  const pattern = token.kind === 'decimal' ? token.pattern : undefined;
  const minimum = marker.width?.minimum ?? 0;
  const maximum = marker.component === 'Y' ? maximumDigits(pattern, marker.width) : undefined;
  const truncated = maximum === undefined ? value : value % powerOfTen(maximum);
  const minimumDigits = pattern === undefined ? undefined : Math.max(pattern.mandatoryDigits, minimum);
  // Digits are padded with zeros, and anything else with spaces.
  return formatInteger(truncated, token, { ordinal: marker.ordinal, minimumDigits }).padEnd(minimum, ' ');
}

/**
 * The fraction of a second as `f` writes it: a digit pattern is read from the left, so `001`
 * gives three digits and `1##` one to three. Digits beyond the maximum are cut, not rounded.
 */
function writeFraction({ fractionalSecond }: DateTime, marker: VariableMarker): string {
  const presentation = numberPresentation(marker);
  // `BigInt` reads an empty string as zero.
  if (!hasDecimalDigit(presentation)) return writeNumber(BigInt(decimalDigits(fractionalSecond).fraction), marker);
  const pattern = (marker.fractionPattern ??= parseFractionPattern(
    presentation,
    XPathErrorCode.INVALID_DATE_TIME_PICTURE
  ));
  const minimum = Math.max(pattern.mandatoryDigits, marker.width?.minimum ?? 0);
  const maximum = Math.max(maximumDigits(pattern, marker.width) ?? Infinity, minimum);
  return formatFraction(decimalDigits(fractionalSecond.round(maximum, 'floor')).fraction, pattern, minimum);
}

/** A name, capitalized as the marker asks or by the component's default, fitted to its width; AM and PM are shortened but never padded. */
function writeNamed(value: NamedValue, marker: VariableMarker, context: RenderContext): string {
  const nameCase = isNameCase(marker.presentation)
    ? marker.presentation
    : (COMPONENT_RULES[marker.component].defaultPresentation as NameCase);
  const { width } = marker;
  const fitted =
    marker.component === 'P' && width !== undefined ? { minimum: undefined, maximum: width.maximum } : width;
  return writeName(value, nameCase, fitted, context.language);
}

/** FOFD1350 unless a value has what a component needs. */
function checkAvailable(component: Component, value: XMLGregorianCalendar): void {
  const needs = COMPONENT_RULES[component].needs;
  if ((needs === 'date' && value.year === undefined) || (needs === 'time' && value.hour === undefined))
    dynamicError(XPathErrorCode.UNAVAILABLE_DATE_TIME_COMPONENT, `An xs:${value.kind} has no component [${component}]`);
}

/** A variable marker as it writes a date or time value; FOFD1350 for a component the value lacks. */
export function writeMarker(marker: VariableMarker, value: XMLGregorianCalendar, context: RenderContext): string {
  const { component, presentation, width } = marker;
  checkAvailable(component, value);
  if (component === 'Z' || component === 'z') {
    const options = { gmt: component === 'z', traditional: marker.traditional };
    return formatTimezone(value.timezone, presentation, options, width?.maximum);
  }
  if (component === 'C') return writeNamed({ kind: 'text', text: context.calendar }, marker, context);
  // Only the fields just checked are read.
  const dateTime = value as DateTime;
  const { defaultPresentation, toNumber, nameKind, isAlwaysNamed } = COMPONENT_RULES[component];
  if (toNumber === undefined) return writeFraction(dateTime, marker);
  const index = toNumber(dateTime);
  const isNamed = isAlwaysNamed || isNameCase(presentation ?? defaultPresentation);
  return nameKind !== undefined && isNamed
    ? writeNamed({ kind: nameKind, index }, marker, context)
    : writeNumber(BigInt(index), marker);
}
