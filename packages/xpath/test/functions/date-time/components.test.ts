import { describe, expect, it } from 'vitest';
import { errorCode, evaluate } from '../../helpers/evaluate.ts';
import { expectOutcomes } from '../../helpers/outcomes.ts';

describe('the components of durations (F&O §8.2 examples)', () => {
  it('give years and months with the duration sign, carried over from extra months', () => {
    expectOutcomes([
      ['years-from-duration(xs:yearMonthDuration("P20Y15M"))', 'xs:integer 21'],
      ['years-from-duration(xs:yearMonthDuration("-P15M"))', 'xs:integer -1'],
      ['years-from-duration(xs:dayTimeDuration("-P2DT15H"))', 'xs:integer 0'],
      ['months-from-duration(xs:yearMonthDuration("P20Y15M"))', 'xs:integer 3'],
      ['months-from-duration(xs:yearMonthDuration("-P20Y18M"))', 'xs:integer -6'],
      ['months-from-duration(xs:dayTimeDuration("-P2DT15H0M0S"))', 'xs:integer 0'],
    ]);
  });

  it('give days, hours and minutes with the duration sign, carried over from extra hours', () => {
    expectOutcomes([
      ['days-from-duration(xs:dayTimeDuration("P3DT10H"))', 'xs:integer 3'],
      ['days-from-duration(xs:dayTimeDuration("P3DT55H"))', 'xs:integer 5'],
      ['days-from-duration(xs:yearMonthDuration("P3Y5M"))', 'xs:integer 0'],
      ['hours-from-duration(xs:dayTimeDuration("P3DT10H"))', 'xs:integer 10'],
      ['hours-from-duration(xs:dayTimeDuration("P3DT12H32M12S"))', 'xs:integer 12'],
      ['hours-from-duration(xs:dayTimeDuration("PT123H"))', 'xs:integer 3'],
      ['hours-from-duration(xs:dayTimeDuration("-P3DT10H"))', 'xs:integer -10'],
      ['minutes-from-duration(xs:dayTimeDuration("P3DT10H"))', 'xs:integer 0'],
      ['minutes-from-duration(xs:dayTimeDuration("-P5DT12H30M"))', 'xs:integer -30'],
    ]);
  });

  it('give the seconds as a decimal with their fraction and the duration sign', () => {
    expectOutcomes([
      ['seconds-from-duration(xs:dayTimeDuration("P3DT10H12.5S"))', 'xs:decimal 12.5'],
      ['seconds-from-duration(xs:dayTimeDuration("-PT256S"))', 'xs:decimal -16'],
      ['seconds-from-duration(xs:dayTimeDuration("PT0S"))', 'xs:decimal 0'],
    ]);
  });

  it('take any xs:duration, and give a zero component as 0, not -0', () => {
    expectOutcomes([
      ['years-from-duration(xs:duration("-P1Y2M3DT4H"))', 'xs:integer -1'],
      ['days-from-duration(xs:duration("-P1Y"))', 'xs:integer 0'],
    ]);
  });

  it('give the empty sequence for the empty sequence', () => {
    expect(
      evaluate(
        'years-from-duration(()), months-from-duration(()), days-from-duration(()), hours-from-duration(()), minutes-from-duration(()), seconds-from-duration(())'
      )
    ).toEqual([]);
  });

  it('raise XPTY0004 for an argument that is not a duration', () => {
    expect(errorCode('years-from-duration(xs:date("2024-01-01"))')).toBe('XPTY0004');
  });
});

describe('the components of dates and times (F&O §9.5 examples)', () => {
  it('give the year, month and day of a date and time, in its own timezone', () => {
    expectOutcomes([
      ['year-from-dateTime(xs:dateTime("1999-05-31T21:30:00-05:00"))', 'xs:integer 1999'],
      ['year-from-dateTime(xs:dateTime("1999-12-31T24:00:00"))', 'xs:integer 2000'],
      ['year-from-dateTime(xs:dateTime("-0002-06-06T00:00:00"))', 'xs:integer -2'],
      ['month-from-dateTime(xs:dateTime("1999-12-31T19:20:00-05:00"))', 'xs:integer 12'],
      [
        'month-from-dateTime(adjust-dateTime-to-timezone(xs:dateTime("1999-12-31T19:20:00-05:00"), xs:dayTimeDuration("PT0S")))',
        'xs:integer 1',
      ],
      ['day-from-dateTime(xs:dateTime("1999-12-31T20:00:00-05:00"))', 'xs:integer 31'],
    ]);
  });

  it('give the hours, minutes and seconds of a date and time', () => {
    expectOutcomes([
      ['hours-from-dateTime(xs:dateTime("1999-12-31T21:20:00-05:00"))', 'xs:integer 21'],
      ['hours-from-dateTime(xs:dateTime("1999-12-31T24:00:00"))', 'xs:integer 0'],
      ['minutes-from-dateTime(xs:dateTime("1999-05-31T13:30:00+05:30"))', 'xs:integer 30'],
      ['seconds-from-dateTime(xs:dateTime("1999-05-31T13:20:00-05:00"))', 'xs:decimal 0'],
      ['seconds-from-dateTime(xs:dateTime("2024-01-01T00:00:05.250"))', 'xs:decimal 5.25'],
    ]);
  });

  it('give the timezone of a date and time as a duration, or nothing when it has none', () => {
    expectOutcomes([
      ['timezone-from-dateTime(xs:dateTime("1999-05-31T13:20:00-05:00"))', 'xs:dayTimeDuration -PT5H'],
      ['timezone-from-dateTime(xs:dateTime("2000-06-12T13:20:00Z"))', 'xs:dayTimeDuration PT0S'],
      ['timezone-from-dateTime(xs:dateTime("2004-08-27T00:00:00"))', ''],
    ]);
  });

  it('give the year, month, day and timezone of a date', () => {
    expectOutcomes([
      ['year-from-date(xs:date("1999-05-31"))', 'xs:integer 1999'],
      ['year-from-date(xs:date("-0002-06-01"))', 'xs:integer -2'],
      ['month-from-date(xs:date("2000-01-01+05:00"))', 'xs:integer 1'],
      ['day-from-date(xs:date("1999-05-31-05:00"))', 'xs:integer 31'],
      ['timezone-from-date(xs:date("1999-05-31-05:00"))', 'xs:dayTimeDuration -PT5H'],
      ['timezone-from-date(xs:date("2000-06-12Z"))', 'xs:dayTimeDuration PT0S'],
      ['timezone-from-date(xs:date("2000-06-12"))', ''],
    ]);
  });

  it('give the hours, minutes, seconds and timezone of a time', () => {
    expectOutcomes([
      ['hours-from-time(xs:time("21:23:00"))', 'xs:integer 21'],
      ['hours-from-time(xs:time("01:23:00+05:00"))', 'xs:integer 1'],
      ['hours-from-time(xs:time("24:00:00"))', 'xs:integer 0'],
      ['minutes-from-time(xs:time("13:00:00Z"))', 'xs:integer 0'],
      ['seconds-from-time(xs:time("13:20:10.5"))', 'xs:decimal 10.5'],
      ['timezone-from-time(xs:time("13:20:00+05:30"))', 'xs:dayTimeDuration PT5H30M'],
      ['timezone-from-time(xs:time("13:20:00"))', ''],
    ]);
  });

  it('take a xs:dateTimeStamp as a xs:dateTime', () => {
    expect(evaluate('year-from-dateTime(xs:dateTimeStamp("2024-02-29T00:00:00Z"))')).toEqual(['xs:integer 2024']);
  });

  it('give the empty sequence for the empty sequence', () => {
    expect(
      evaluate(
        'year-from-dateTime(()), seconds-from-dateTime(()), timezone-from-dateTime(()), day-from-date(()), timezone-from-date(()), hours-from-time(()), seconds-from-time(()), timezone-from-time(())'
      )
    ).toEqual([]);
  });

  it('raise XPTY0004 for a value of another date or time type', () => {
    expect(errorCode('year-from-date(xs:dateTime("2024-01-01T00:00:00"))')).toBe('XPTY0004');
    expect(errorCode('hours-from-time(xs:dateTime("2024-01-01T00:00:00"))')).toBe('XPTY0004');
  });
});
