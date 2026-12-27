import { FORBIDDEN_C0_HIGH, FORBIDDEN_C0_LOW } from '@/util/chars';

/** What a `SearchCache` can search for, for the tokenizer and the line counter. */

/** `<` */
export const LESS_THAN = 0;
/** `&` */
export const AMPERSAND = 1;
/** A CR, `\r` */
export const CARRIAGE_RETURN = 2;
/** An LF, `\n` */
export const LINE_FEED = 3;
/** `]]>`, which ends a CDATA section */
export const CDATA_END = 4;
/** `--`, which may only appear in a comment as part of the `-->` that ends it */
export const DOUBLE_HYPHEN = 5;
/** `?>`, which ends a PI */
export const PI_END = 6;
/** A C0 control XML 1.0 forbids, up to U+0012 */
export const FORBIDDEN_LOW = 7;
/** A C0 control XML 1.0 forbids, from U+0013 */
export const FORBIDDEN_HIGH = 8;
/** A character that ends a line in XML 1.1: CR, LF, NEL or LS */
export const LINE_END_XML_11 = 9;

/** The text or pattern of each needle, by its number. */
export const NEEDLES: readonly (string | RegExp)[] = [
  '<',
  '&',
  '\r',
  '\n',
  ']]>',
  '--',
  '?>',
  new RegExp(FORBIDDEN_C0_LOW, 'g'),
  new RegExp(FORBIDDEN_C0_HIGH, 'g'),
  /[\n\r\u0085\u2028]/g,
];
