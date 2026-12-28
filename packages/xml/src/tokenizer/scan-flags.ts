/** What a scan noticed in the text it passed, which later normalization has to handle, as bits. */

/** A CR, which line-end normalization turns into LF. */
export const CR = 1;
/** XML 1.1 NEL or LS, which become line feeds. */
export const NEL_OR_LS = 2;
/** A character or predefined-entity reference, to decode. */
export const REFERENCE = 4;
/** Tab, LF or CR in an attribute value, which normalization turns into spaces. */
export const WHITESPACE = 8;
/** An attribute value refers to an entity that is neither predefined nor a character reference. */
export const ENTITY = 16;
