import { timezoneFromOption } from '@exemplarjs/xdm/internal';
import { InvalidArgumentError } from '@exemplarjs/xml';
import { ErrorFactory } from '@exemplarjs/xml/internal';
import type { TemporalOptions } from '@/api/evaluation-options';

/** The date and timezone temporal options give, the timezone in minutes; each undefined when not given. */
interface TemporalValues {
  readonly currentDateTime: Date | undefined;
  readonly implicitTimezone: number | undefined;
}

/** What no options give, shared so that an evaluation without them allocates nothing. */
const NO_TEMPORAL_VALUES: TemporalValues = { currentDateTime: undefined, implicitTimezone: undefined };

/** A copy of a date given as an option, so that a change to the caller's does not reach an evaluation in progress. */
function copyDate(date: Date): Date {
  // Asked for its time, not its class, which for a date from another window is that window's own.
  const copy = new Date((date as Partial<Date> | null)?.getTime?.() ?? Number.NaN);
  if (Number.isNaN(copy.getTime()))
    throw ErrorFactory.create(InvalidArgumentError, 'currentDateTime must be a valid Date');
  return copy;
}

/** Reads temporal options, raising an InvalidArgumentError for an invalid date or timezone. */
export function readTemporalOptions(options: TemporalOptions | undefined): TemporalValues {
  if (options === undefined) return NO_TEMPORAL_VALUES;
  const { currentDateTime, implicitTimezone } = options;
  return {
    currentDateTime: currentDateTime === undefined ? undefined : copyDate(currentDateTime),
    implicitTimezone: implicitTimezone === undefined ? undefined : timezoneFromOption(implicitTimezone),
  };
}
