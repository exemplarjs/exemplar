import { XPathErrorCode, xdmError } from '@/errors';
import { Decimal } from '@/numeric/decimal';

/** Months in a year, hours in a day, minutes in an hour, seconds in a minute, and milliseconds in a second. */
export const MONTHS_PER_YEAR = 12;
export const HOURS_PER_DAY = 24;
/** Hours in half a day, as a 12-hour clock counts them. */
export const HOURS_PER_HALF_DAY = 12;
export const MINUTES_PER_HOUR = 60;
export const SECONDS_PER_MINUTE = 60;
export const MILLISECONDS_PER_SECOND = 1000;
/** Seconds in an hour and in a day. */
export const SECONDS_PER_HOUR = MINUTES_PER_HOUR * SECONDS_PER_MINUTE;
export const SECONDS_PER_DAY = HOURS_PER_DAY * SECONDS_PER_HOUR;
/** Days in a week, as a bigint for day-number arithmetic. */
export const DAYS_PER_WEEK = 7n;

/** The last hour, minute and second of a day. */
const LAST_HOUR = 23;
export const LAST_MINUTE = 59;
const LAST_SECOND = 59;

/** Whether a field is a whole number from `low` to `high`. */
export function inRange(value: number | undefined, low: number, high: number): boolean {
  return value !== undefined && Number.isInteger(value) && value >= low && value <= high;
}

/** Whether an hour, a minute and a second are a time from 00:00:00 to 23:59:59. */
export function isClockTime(hour: number | undefined, minute: number | undefined, second: number | undefined): boolean {
  return inRange(hour, 0, LAST_HOUR) && inRange(minute, 0, LAST_MINUTE) && inRange(second, 0, LAST_SECOND);
}

/** The farthest a timezone may be from UTC, in hours and in minutes. */
const TIMEZONE_LIMIT_HOURS = 14;
export const TIMEZONE_LIMIT = TIMEZONE_LIMIT_HOURS * MINUTES_PER_HOUR;

/** Whether an offset in minutes is a timezone: whole minutes within 14 hours of UTC. */
export function isTimezone(minutes: number): boolean {
  return inRange(minutes, -TIMEZONE_LIMIT, TIMEZONE_LIMIT);
}

/** A minute in seconds, exact. */
export const MINUTE_IN_SECONDS: Decimal = Decimal.of(BigInt(SECONDS_PER_MINUTE));

/** A timezone offset in minutes as exact seconds. */
export function timezoneSeconds(minutes: number): Decimal {
  return Decimal.of(BigInt(minutes * SECONDS_PER_MINUTE));
}

/** Milliseconds in a day, as a JavaScript `Date` counts them. */
const MILLISECONDS_PER_DAY = SECONDS_PER_DAY * MILLISECONDS_PER_SECOND;

/** The proleptic Gregorian calendar repeats every 400 years, an era, which has this many days. */
const YEARS_PER_ERA = 400;
const DAYS_PER_ERA = 146_097n;
/** The year the day numbers count from, and a JavaScript `Date` too. */
const EPOCH_YEAR = 1970;

/** Which era after the one from 1970 to 2369 a year is in, negative before it. */
function eraOf(year: number): number {
  return Math.floor((year - EPOCH_YEAR) / YEARS_PER_ERA);
}

/** The instant a day starts in UTC, in a `Date`'s milliseconds, its year moved by whole eras to one from 1970 to 2369. */
function instantInFirstEra(year: number, month: number, day: number): number {
  return Date.UTC(year - eraOf(year) * YEARS_PER_ERA, month - 1, day);
}

/** The length of each month in a common year, January first, and February's in a leap year. */
// eslint-disable-next-line no-magic-numbers -- the Gregorian month lengths
const MONTH_LENGTHS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;
const LEAP_FEBRUARY_LENGTH = 29;
const FEBRUARY = 2;

/** The Gregorian leap-year rule: every fourth year, but not every hundredth, yet every four hundredth. */
const LEAP_YEAR_INTERVAL = 4;
const YEARS_PER_CENTURY = 100;

/** Whether a year is a leap year in the proleptic Gregorian calendar, where year 0 is 1 BCE and is one. */
function isLeapYear(year: number): boolean {
  return (year % LEAP_YEAR_INTERVAL === 0 && year % YEARS_PER_CENTURY !== 0) || year % YEARS_PER_ERA === 0;
}

/** The days in a month of a year; with no year, as for `xs:gMonthDay`, February has 29. */
export function daysInMonth(year: number | undefined, month: number): number {
  if (month === FEBRUARY && (year === undefined || isLeapYear(year))) return LEAP_FEBRUARY_LENGTH;
  return MONTH_LENGTHS[month - 1] as number;
}

/** Division rounded toward negative infinity, as calendar arithmetic needs for years before the epoch. */
export function floorDivide(dividend: bigint, divisor: bigint): bigint {
  return (dividend - floorModulo(dividend, divisor)) / divisor;
}

/** The remainder of `floorDivide`, which takes the divisor's sign. */
export function floorModulo(dividend: bigint, divisor: bigint): bigint {
  const remainder = dividend % divisor;
  const signsDiffer = remainder < 0n !== divisor < 0n;
  return remainder !== 0n && signsDiffer ? remainder + divisor : remainder;
}

/** The largest year a date can have, 2^31 - 1; the smallest is its negation. */
export const MAX_YEAR = 2_147_483_647;

/** A year within `MAX_YEAR` of year zero, the range exemplar's dates have; FODT0001 otherwise. */
export function checkYear(year: bigint): number {
  const value = Number(year);
  if (Math.abs(value) > MAX_YEAR)
    return xdmError(XPathErrorCode.DATE_TIME_OVERFLOW, `The year ${year} is out of range`);
  return value;
}

/** A count of months, or of a duration's days, that must be a safe integer; FODT0002 otherwise. */
export function safeCount(count: bigint, unit: string): number {
  const value = Number(count);
  if (!Number.isSafeInteger(value))
    return xdmError(XPathErrorCode.DURATION_OVERFLOW, `A duration of ${count} ${unit} is out of range`);
  return value;
}

/** Whole seconds split into days, rounded down so that the rest is a time of day, and that time's hours, minutes and seconds. */
export function splitSeconds(whole: bigint): { days: bigint; hour: number; minute: number; second: number } {
  const days = floorDivide(whole, BigInt(SECONDS_PER_DAY));
  const ofDay = Number(floorModulo(whole, BigInt(SECONDS_PER_DAY)));
  return {
    days,
    hour: Math.floor(ofDay / SECONDS_PER_HOUR),
    minute: Math.floor((ofDay % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE),
    second: ofDay % SECONDS_PER_MINUTE,
  };
}

/**
 * The day number of a date: days since 1970-01-01, negative before it, in the proleptic Gregorian
 * calendar. A JavaScript `Date` counts the days within an era, as its own range is only some 270,000 years.
 *
 * ```ts
 * dayNumber(1970, 1, 1); // 0n
 * dayNumber(2000, 3, 1); // 11017n
 * ```
 */
export function dayNumber(year: number, month: number, day: number): bigint {
  const dayOfEra = instantInFirstEra(year, month, day) / MILLISECONDS_PER_DAY;
  return BigInt(eraOf(year)) * DAYS_PER_ERA + BigInt(dayOfEra);
}

/** A date by year, month and day. */
export interface CivilDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

/** The date of a day number, the inverse of `dayNumber`; FODT0001 when its year is out of range. */
export function civilDate(days: bigint): CivilDate {
  const era = floorDivide(days, DAYS_PER_ERA);
  const date = new Date(Number(floorModulo(days, DAYS_PER_ERA)) * MILLISECONDS_PER_DAY);
  const year = BigInt(date.getUTCFullYear()) + era * BigInt(YEARS_PER_ERA);
  return { year: checkYear(year), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}
