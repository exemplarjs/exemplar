import { COMPONENT_FUNCTIONS } from '@/functions/date-time/components';
import { IETF_DATE_FUNCTIONS } from '@/functions/date-time/parse-ietf-date';
import { TIMEZONE_ITEMS } from '@/functions/date-time/timezones';
import type { FunctionGroup } from '@/functions/function-group';

/** The date, time and duration functions: components, timezone adjustment, the clock and `parse-ietf-date`. */
export const dateTimeFunctions: FunctionGroup = {
  name: 'date-time',
  functions: [...COMPONENT_FUNCTIONS, ...TIMEZONE_ITEMS, ...IETF_DATE_FUNCTIONS],
};
