/** What an attribute is to namespaces; the values are bits, so the kinds a start tag holds can be or-ed together. */

/** An attribute without a prefix, which is in no namespace. */
export const UNPREFIXED = 0;
/** A namespace declaration, `xmlns` or `xmlns:p`. */
export const XMLNS = 1;
/** An attribute with a prefix. */
export const PREFIXED = 2;
/** The `xml:id` attribute, which is PREFIXED as well. */
export const XML_ID = 4;
/** An attribute the DTD defaults that the reader does not report, though a validator sees it. */
export const UNAPPLIED_DEFAULT = 8;
