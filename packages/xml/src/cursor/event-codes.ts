/** The members of `EventType` as constants, which the build writes in place. */
/* eslint-disable no-magic-numbers -- the numbers StAX gives the events */

export const START_ELEMENT = 1 as const;
export const END_ELEMENT = 2 as const;
export const PROCESSING_INSTRUCTION = 3 as const;
export const CHARACTERS = 4 as const;
export const COMMENT = 5 as const;
export const SPACE = 6 as const;
export const START_DOCUMENT = 7 as const;
export const END_DOCUMENT = 8 as const;
export const ENTITY_REFERENCE = 9 as const;
export const ATTRIBUTE = 10 as const;
export const DTD = 11 as const;
export const CDATA = 12 as const;
export const NAMESPACE = 13 as const;
export const NOTATION_DECLARATION = 14 as const;
export const ENTITY_DECLARATION = 15 as const;
export const NEED_INPUT = 257 as const;
export const START_ENTITY = 258 as const;
export const END_ENTITY = 259 as const;
