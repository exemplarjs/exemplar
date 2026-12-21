import { type CivilDate, DAYS_PER_WEEK, dayNumber, floorModulo } from '@exemplarjs/xdm/internal';

/**
 * The calendar arithmetic behind the `d`, `F`, `W` and `w` components of `format-date`: days
 * of the year, ISO weekdays (Monday 1 to Sunday 7) and ISO 8601 week numbers. A week belongs to
 * the year, or month, that holds its Thursday, so 2005-01-01, a Saturday, is in week 53 of 2004.
 */

/** How far Thursday, which decides a week's year and month, is from Monday. */
const THURSDAY_OFFSET = 3n;

/** The weekday index, from Monday as 0, of 1970-01-01, a Thursday. */
const EPOCH_WEEKDAY = 3n;

/** The weekday of a day number, from Monday as 0 to Sunday as 6. */
function weekdayIndex(days: bigint): bigint {
  return floorModulo(days + EPOCH_WEEKDAY, DAYS_PER_WEEK);
}

/** The day of the year, from 1. */
export function dayOfYear(date: CivilDate): number {
  return Number(dayNumber(date.year, date.month, date.day) - dayNumber(date.year, 1, 1)) + 1;
}

/** The ISO weekday: Monday 1 to Sunday 7. */
export function isoWeekday(date: CivilDate): number {
  return Number(weekdayIndex(dayNumber(date.year, date.month, date.day))) + 1;
}

/** The day number of the Thursday of a date's week. */
function thursdayOf(date: CivilDate): bigint {
  const days = dayNumber(date.year, date.month, date.day);
  return days - weekdayIndex(days) + THURSDAY_OFFSET;
}

/** The week of a period that holds a date: counted to its week's Thursday, from the last of the periods' first days that is not after it. */
function weekOfPeriod(date: CivilDate, periodStarts: readonly bigint[]): number {
  const thursday = thursdayOf(date);
  const start = periodStarts.findLast((firstDay) => firstDay <= thursday) as bigint;
  return Number((thursday - start) / DAYS_PER_WEEK) + 1;
}

/** The ISO 8601 week of the year: week 1 holds the year's first Thursday, and earlier days are in the last week of the year before. */
export function weekOfYear(date: CivilDate): number {
  const { year } = date;
  return weekOfPeriod(
    date,
    [year - 1, year, year + 1].map((each) => dayNumber(each, 1, 1))
  );
}

/**
 * The week of the month: week 1 holds the month's first Thursday, and earlier days are in the last
 * week of the month before. Later days stay in their own month, as its fifth or sixth week.
 */
export function weekOfMonth(date: CivilDate): number {
  const { year, month } = date;
  // Month 0 is the December of the year before.
  return weekOfPeriod(date, [dayNumber(year, month - 1, 1), dayNumber(year, month, 1)]);
}
