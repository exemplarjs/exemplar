import { describe, expect, it } from 'vitest';
import { InvalidArgumentError } from '@exemplarjs/xml';
import { readTemporalOptions } from '@/runtime/temporal';

const NOON = new Date('2024-02-29T12:00:00Z');

describe('readTemporalOptions', () => {
  it('gives the date and the timezone in minutes, each undefined when not given', () => {
    expect(readTemporalOptions({ currentDateTime: NOON, implicitTimezone: '+01:00' })).toEqual({
      currentDateTime: NOON,
      implicitTimezone: 60,
    });
    const none = { currentDateTime: undefined, implicitTimezone: undefined };
    expect(readTemporalOptions({})).toEqual(none);
    expect(readTemporalOptions(undefined)).toEqual(none);
  });

  it("copies the date, so a later change to the caller's date is not seen", () => {
    const callerDate = new Date(NOON);
    const { currentDateTime } = readTemporalOptions({ currentDateTime: callerDate });
    callerDate.setFullYear(1999);
    expect(currentDateTime).toEqual(NOON);
  });

  it('takes a date of another realm, as from another window, which is no instance of this one’s Date', () => {
    const foreign = { getTime: () => NOON.getTime() } as Date;
    expect(readTemporalOptions({ currentDateTime: foreign }).currentDateTime).toEqual(NOON);
  });

  it.each([new Date('junk'), '2024-02-29'])('raises InvalidArgumentError for %o, which is no valid Date', (value) => {
    const read = () => readTemporalOptions({ currentDateTime: value as Date });
    expect(read).toThrow(InvalidArgumentError);
    expect(read).toThrow('currentDateTime must be a valid Date');
  });

  it('raises InvalidArgumentError for a timezone past 14 hours', () => {
    expect(() => readTemporalOptions({ implicitTimezone: '+15:00' })).toThrow(InvalidArgumentError);
  });
});
