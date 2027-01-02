/** Hooks and helpers the other exemplar packages share; not part of the public API. */
export {
  ADD_FILTER,
  ANCESTOR_XML_ATTRIBUTES,
  ATTRIBUTE_DEFAULT,
  CREATE_READER,
  DOCUMENT_LENGTH,
  DTD_COMPLETE,
  DTD_ITEMS,
  ELEMENT_SERIAL,
  ENCLOSING_BASE,
  type EnclosingBase,
  ERROR_REPORTER,
  EVENT_OFFSET,
  EVENT_POSITION,
  type EntityListener,
  EXTERNAL_ENTITY,
  REPORTED_URI,
  HAS_FILTERS,
  INCLUDED_DECLARATIONS,
  IS_DECLARATION_INCLUDED,
  WITH_SYSTEM_ID,
  SET_ENTITY_LISTENER,
  PARSER_LINK,
  START_TAG_SERIAL,
  NAMESPACES_IN_SCOPE,
  READ_EVENT,
  READER_OPTIONS,
  isIndex,
  outOfRange,
} from './cursor/internal.ts';
export type { ExternalEntity } from './entities/entity-stack.ts';
export { isCharacterData } from './cursor/event-type.ts';
export { StreamReader, isReader } from './cursor/stream-reader.ts';
export { cursorOf, isUnfilteredCursor, reportedEntityURI } from './filters/delegate.ts';
export { ReaderInput } from './cursor/reader-input.ts';
export {
  NO_LOCATION,
  type ParserLink,
  type SAXAttributes,
  type SAXLocator,
  ParserLocator,
  StructureCheck,
  attributeIndex,
  locationOf,
} from './util/structure-check.ts';
export { EntityScope } from './util/entity-scope.ts';
export { SAXTreeHandler } from './util/sax-tree-handler.ts';
export { EventDispatcher, reportEntity } from './events/event-dispatch.ts';
export { AsyncInput } from './cursor/core/async-input.ts';
export { consumeEvents } from './events/event-reader.ts';
export type { ErrorState } from './cursor/core/error-reporter.ts';
export type { DocumentValidator, ValidationContext, Validator } from './cursor/validation.ts';
export type { ResolvedOptions } from './config/options.ts';
export {
  DecodeError,
  fatalDecoder,
  UNDEFINED_CHARACTER,
  UTF16_UNIT_BYTES,
  withCarry,
} from './input/encodings/decoders.ts';
export { SINGLE_BYTE_TABLES } from './input/encodings/tables.ts';
export { handleCatalogMiss } from './entities/external.ts';
export { canonicalEncoding, DecoderRegistry } from './input/encodings/decoder-registry.ts';
export { decoderNameForText, detectEncoding } from './input/encodings/detect.ts';
export { type ByteStream, type InputSource, openSource, readStream, asSourceObject } from './input/source.ts';
export { accessAllows, accessRefusedError, orElse, resolverMissingError } from './resolvers/resolver.ts';
export type { LineSegment } from './tokenizer/lines.ts';

// The shared helpers in src/util.
export { BYTE_BITS, BYTE_MASK, BYTE_VALUES, HEX_DIGITS_PER_BYTE, NO_BYTES, startsWithBytes } from './util/bytes.ts';
export { ErrorFactory } from './util/errors.ts';
export {
  CODE_UNIT_HEX_DIGITS,
  Char,
  SURROGATE_PAIR_LENGTH,
  Unicode,
  byCodePoint,
  byCodeUnit,
  codePointAt,
  codePointLabel,
  containsNonChar,
  isAsciiDigit,
  isChar,
  isRestrictedChar,
} from './util/chars.ts';
export { Radix, upperHex } from './util/numbers.ts';
export { ignoreRejection } from './util/promises.ts';
export { GROWTH_FACTOR, grown, lastIndexAtOrBefore } from './util/arrays.ts';
export { LruCache } from './util/lru-cache.ts';
export { computeIfAbsent } from './util/maps.ts';
export { copyString, copyStringsInGroups, withoutByteOrderMark } from './util/strings.ts';
export { NAME_SLOTS, NameCache, slotOf } from './util/names/name-cache.ts';
export { NameCheck } from './util/names/name-check.ts';
export { startsWithDeclaration } from './tokenizer/declaration.ts';
export {
  isNameChar,
  isNameStartChar,
  isNcName,
  isNmtoken,
  isXmlName,
  splitLexicalQName,
  localPartOf,
  prefixOf,
  splitQName,
} from './util/names/names.ts';
export {
  XML_NAMESPACE,
  XMLNS_NAMESPACE,
  xmlnsAttributeName,
  declaredPrefixOf,
  declaredPrefixes,
  reservedBindingProblem,
  namespacesInScope,
} from './util/names/namespaces.ts';
export { type NodeLike, NodeType, attributesOf, prefixDeclaredBy } from './util/nodes.ts';
export { checkRegexFlags, releaseMatchedText, type TranslatedRegex, translateRegex } from './util/regex/regex.ts';
export { RegexError } from './util/regex/regex-error.ts';
export { absoluteURI, parseURI } from './util/uri-resolution.ts';
export {
  escapeAndResolveURI,
  escapeAndResolveTargetURI,
  escapeURI,
  fragmentId,
  hasScheme,
  isURIReference,
  percentEscape,
  resolveTargetURI,
  resolveURI,
  splitFragment,
} from './util/uri.ts';
export {
  collapseWhitespace,
  isAllWhitespace,
  isWhitespaceSpan,
  isWhitespaceChar,
  normalizePublicId,
  splitWhitespace,
  trimLeadingWhitespace,
  trimWhitespace,
  WHITESPACE_CLASS,
} from './util/whitespace.ts';
