/** The surrogate ranges, and the code points that pairs of them encode; import them as `Unicode` from `chars.ts`. */

/** The last code point before the surrogates. */
export const LAST_BEFORE_SURROGATES = 0xd7_ff;
export const HIGH_SURROGATE_FIRST = 0xd8_00;
export const HIGH_SURROGATE_LAST = 0xdb_ff;
export const LOW_SURROGATE_FIRST = 0xdc_00;
export const LOW_SURROGATE_LAST = 0xdf_ff;
/** The first code point after the surrogates, which starts the private use area. */
export const PRIVATE_USE_FIRST = 0xe0_00;
/** The first code point beyond the BMP. */
export const SUPPLEMENTARY_FIRST = 0x1_00_00;
export const LAST_CODE_POINT = 0x10_ff_ff;
