/** The kinds of token the tokenizer produces. */

export const START_TAG = 1;
export const END_TAG = 2;
/** Character data, which may include character references and references to the predefined entities. */
export const TEXT = 3;
export const CDATA = 4;
export const COMMENT = 5;
export const PI = 6;
export const DOCTYPE = 7;
/** A reference to an entity that is neither predefined nor a character reference, such as `&chapter;`. */
export const ENTITY_REFERENCE = 8;
/** The end of the input. */
export const END = 9;
/** More input has yet to arrive from an asynchronous source. */
export const NEED_INPUT = 10;
