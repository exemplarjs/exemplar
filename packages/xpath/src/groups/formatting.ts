import { FORMAT_DATE_FUNCTIONS } from '@/functions/formatting/format-date';
import { FORMAT_INTEGER_FUNCTIONS } from '@/functions/formatting/format-integer';
import { FORMAT_NUMBER_FUNCTIONS } from '@/functions/formatting/format-number';
import type { FunctionGroup } from '@/functions/function-group';

/** The formatting functions: `format-number`, `format-integer` and the date and time formats. */
export const formattingFunctions: FunctionGroup = {
  name: 'formatting',
  functions: [...FORMAT_INTEGER_FUNCTIONS, ...FORMAT_NUMBER_FUNCTIONS, ...FORMAT_DATE_FUNCTIONS],
};
