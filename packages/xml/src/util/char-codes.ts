/** Code units the scanners and writers compare against, named for their characters; import them as `Char` from `chars.ts`. */

export const TAB = 0x09;
export const LINE_FEED = 0x0a;
export const CARRIAGE_RETURN = 0x0d;
export const SPACE = 0x20;
export const EXCLAMATION = 0x21;
export const DOUBLE_QUOTE = 0x22;
export const HASH = 0x23;
export const PERCENT = 0x25;
export const AMPERSAND = 0x26;
export const APOSTROPHE = 0x27;
export const LEFT_PAREN = 0x28;
export const RIGHT_PAREN = 0x29;
export const PLUS = 0x2b;
export const HYPHEN = 0x2d;
export const PERIOD = 0x2e;
export const SLASH = 0x2f;
export const DIGIT_ZERO = 0x30;
export const DIGIT_NINE = 0x39;
export const COLON = 0x3a;
export const SEMICOLON = 0x3b;
export const LESS_THAN = 0x3c;
export const EQUALS = 0x3d;
export const GREATER_THAN = 0x3e;
export const QUESTION = 0x3f;
export const UPPER_A = 0x41;
export const UPPER_F = 0x46;
export const UPPER_Z = 0x5a;
export const LEFT_BRACKET = 0x5b;
export const RIGHT_BRACKET = 0x5d;
export const UNDERSCORE = 0x5f;
export const LOWER_A = 0x61;
export const LOWER_F = 0x66;
export const LOWER_X = 0x78;
export const LOWER_Z = 0x7a;
export const VERTICAL_BAR = 0x7c;
export const DELETE = 0x7f;
/** The first code unit beyond ASCII. */
export const NON_ASCII = 0x80;
/** NEL, a line end in XML 1.1. */
export const NEXT_LINE = 0x85;
/** The last C1 control. */
export const C1_LAST = 0x9f;
/** U+00FF, the last character of Latin-1. */
export const LATIN_1_LAST = 0xff;
/** LS, a line end in XML 1.1. */
export const LINE_SEPARATOR = 0x20_28;
/** U+FEFF, the byte order mark. */
export const BYTE_ORDER_MARK = 0xfe_ff;
/** U+FFFE and U+FFFF, which no XML version allows. */
export const NONCHARACTER_FFFE = 0xff_fe;
