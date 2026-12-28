/** What an ASCII character can be in a name (§2.3 [4], [4a]); the order lets a loop test `>= NAME_START_CHAR`. */

/** Not in names at all. */
export const NONE = 0;
/** A NameChar but not a NameStartChar: a digit, `-` or `.`. */
export const NAME_CHAR = 1;
/** A NameStartChar: a letter or `_`. */
export const NAME_START_CHAR = 2;
/** `:`, a NameStartChar that namespaces give a meaning of its own. */
export const COLON = 3;
