/** The members of `NodeType` as constants, which the build writes in place. */
/* eslint-disable no-magic-numbers -- the numbers DOM Level 3 gives the node types */

export const ELEMENT_NODE = 1 as const;
export const ATTRIBUTE_NODE = 2 as const;
export const TEXT_NODE = 3 as const;
export const CDATA_SECTION_NODE = 4 as const;
export const ENTITY_REFERENCE_NODE = 5 as const;
export const ENTITY_NODE = 6 as const;
export const PROCESSING_INSTRUCTION_NODE = 7 as const;
export const COMMENT_NODE = 8 as const;
export const DOCUMENT_NODE = 9 as const;
export const DOCUMENT_TYPE_NODE = 10 as const;
export const DOCUMENT_FRAGMENT_NODE = 11 as const;
export const NOTATION_NODE = 12 as const;
