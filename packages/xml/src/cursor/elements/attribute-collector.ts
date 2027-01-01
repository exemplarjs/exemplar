import type { ResolvedOptions } from '@/config/options';
import type { EventCore } from '@/cursor/core/event-core';
import { fail, outOfRange } from '@/cursor/internal';
import type { AttributeDeclaration, AttributeType } from '@/dtd/declarations';
import { normalizeTokens } from '@/entities/attribute-value';
import { ErrorCode } from '@/errors/codes';
import * as ScanFlag from '@/tokenizer/scan-flags';
import { matchesAt, sameSpan } from '@/tokenizer/scanner';
import type { Tokenizer } from '@/tokenizer/tokenizer';
import { isNcName, localPartOf, prefixOf } from '@/util/names/names';
import { XML_NAMESPACE, XMLNS_COLON, XMLNS_NAMESPACE } from '@/util/names/namespaces';
import { normalizeAttributeValue } from '@/util/normalize';
import * as AttributeKind from './attribute-kinds.ts';
import { AttributeList } from './attributes.ts';
import { checkQName, type NamespaceScopes } from './namespace-scopes.ts';
import { XmlAttributeScopes } from './xml-attribute-scopes.ts';

/** Up to this many attributes, duplicates are found by comparing the hashes of each pair rather than with a set. */
const MAX_PAIRWISE_ATTRIBUTES = 64;

/** The ScanFlag bits that mean an attribute value needs normalizing: references, and whitespace or NEL to turn into spaces. */
const NORMALIZATION_FLAGS = ScanFlag.REFERENCE | ScanFlag.WHITESPACE | ScanFlag.NEL_OR_LS;

/** The DTD's attribute declarations for an element, by attribute name; undefined when it has none. */
type DeclaredAttributes = ReadonlyMap<string, AttributeDeclaration> | undefined;

/**
 * Reads the current start tag's attributes: checks them, applies their namespace declarations, and
 * answers the reader's attribute accessors.
 *
 * Usually an attribute is read straight from the tokenizer's buffer, as offsets, and sliced only
 * when asked for. When the DTD declares attributes for the element, a value refers to an entity,
 * or a validator reads the document, the names and values are instead listed as strings in an
 * `AttributeList`, with the DTD's defaults and types added; `listed` says which. Namespaces are
 * processed alike for both.
 *
 * Two numberings appear. A tag index counts the attributes as the start tag writes them, followed
 * by any defaults. The reader's callers count only the attributes they are shown: `xmlns`
 * declarations are hidden unless `namespacePrefixes` is on, and defaults when
 * `applyAttributeDefaults` is off. `tagIndexOf` turns the second into the first.
 */
export class AttributeCollector {
  readonly #core: EventCore;
  readonly #options: ResolvedOptions;
  readonly #scopes: NamespaceScopes;
  /** The AttributeKind bits of the attributes the accessors leave out. */
  readonly #hiddenKinds: number;
  /** Whether the names and values are listed as strings, with the DTD's defaults, rather than read from the buffer. */
  listed = false;
  /** The attributes as strings, when `listed`. */
  readonly list = new AttributeList();
  /** What each attribute is to namespaces, by tag index: AttributeKind bits. */
  readonly #kinds: number[] = [];
  /** The namespace binding each prefixed attribute's prefix resolves to, by tag index. */
  readonly #bindings: number[] = [];
  /** A hash of each attribute's local name, by tag index. */
  readonly #localNameHashes: number[] = [];
  /** The tag indexes of the attributes the accessors report. */
  readonly #visible: number[] = [];
  #visibleCount = 0;
  /** The tag index of the `xml:id` attribute, or -1. */
  #xmlIdTagIndex = -1;
  /** Its normalized value. */
  #xmlIdValue = '';
  /** The ID values seen so far, each with whether an `xml:id` held it; xml:id must not repeat any of them. */
  #ids: Map<string, boolean> | undefined;
  /** The `xml:` attributes of the open elements, for an element canonicalized on its own. */
  readonly #xmlAttributeScopes: XmlAttributeScopes;

  constructor(core: EventCore) {
    this.#core = core;
    this.#options = core.options;
    this.#scopes = core.scopes;
    this.#xmlAttributeScopes = new XmlAttributeScopes(core.elements);
    const options = core.options;
    const hidesXmlns = options.namespaceAware && !options.namespacePrefixes;
    this.#hiddenKinds = AttributeKind.UNAPPLIED_DEFAULT | (hidesXmlns ? AttributeKind.XMLNS : 0);
  }

  /**
   * Reads the attributes of the start tag `tokenizer` holds, the element at depth `elementDepth`.
   * `listed` asks for them as strings; `declared` holds the DTD's attribute declarations for the element.
   */
  read(tokenizer: Tokenizer, elementDepth: number, listed: boolean, declared: DeclaredAttributes): void {
    this.#visibleCount = 0;
    this.listed = listed;
    this.#xmlIdTagIndex = -1;
    // Kept small enough to inline: most start tags have no attributes and no prefix, and need nothing more.
    if (listed || tokenizer.attributeCount !== 0 || tokenizer.nameFirstColon >= 0)
      this.#readAll(tokenizer, elementDepth, declared);
  }

  /** Checks, lists and classifies the attributes, and processes the namespaces of the element's name and attributes. */
  #readAll(tokenizer: Tokenizer, elementDepth: number, declared: DeclaredAttributes): void {
    const { checkWellFormedness, namespaceAware } = this.#options;
    const hasDistinctLocalNames = checkWellFormedness && this.#checkDuplicates(tokenizer);
    if (this.listed) this.#listAll(tokenizer, declared);
    const count = this.listed ? this.list.count : tokenizer.attributeCount;
    const present = this.#classify(tokenizer, count);
    if (!namespaceAware) {
      if ((present & AttributeKind.PREFIXED) !== 0) this.#recordXmlAttributes(count, elementDepth);
      return;
    }
    if ((present & AttributeKind.XMLNS) !== 0) this.#declareNamespaces(tokenizer, count);
    if (tokenizer.nameFirstColon >= 0) this.#scopes.bindElement(tokenizer, elementDepth);
    if ((present & AttributeKind.PREFIXED) !== 0) {
      const hasSeveralBindings = this.#resolveAttributes(tokenizer, count, elementDepth);
      // Qualified names that were checked differ, so only two prefixes can give the same expanded name.
      const mayRepeat = !checkWellFormedness || (hasSeveralBindings && (this.listed || !hasDistinctLocalNames));
      if (mayRepeat) this.#checkExpandedNames(tokenizer, count);
    }
    if ((present & AttributeKind.XML_ID) !== 0) this.#readXmlId(elementDepth, declared?.get('xml:id')?.type);
  }

  /**
   * Checks that no attribute name appears twice in a start tag (WFC: Unique Att Spec). Returns whether their
   * local names are known to differ too.
   */
  #checkDuplicates(tokenizer: Tokenizer): boolean {
    const { attributeCount, attributeNameEnd, buffer } = tokenizer;
    if (attributeCount > MAX_PAIRWISE_ATTRIBUTES) return checkDuplicatesBySet(tokenizer);
    const hashes = this.#localNameHashes;
    let areDistinct = true;
    for (let i = 0; i < attributeCount; i++) {
      const start = localNameStart(tokenizer, i);
      const end = attributeNameEnd[i] as number;
      const hash = nameHash(buffer, start, end);
      hashes[i] = hash;
      for (let j = 0; j < i; j++) {
        if (hashes[j] !== hash) continue;
        const otherStart = localNameStart(tokenizer, j);
        const otherLength = (attributeNameEnd[j] as number) - otherStart;
        if (otherLength !== end - start || !sameSpan(buffer, start, otherStart, otherLength)) continue;
        areDistinct = false;
        if (nameOf(tokenizer, i) === nameOf(tokenizer, j)) failDuplicate(tokenizer, i);
      }
    }
    return areDistinct;
  }

  /** Lists the start tag's attributes as strings, with the DTD's defaults and types. */
  #listAll(tokenizer: Tokenizer, declared: DeclaredAttributes): void {
    const list = this.list;
    list.count = 0;
    for (let i = 0; i < tokenizer.attributeCount; i++) {
      const name = nameOf(tokenizer, i);
      const refersToEntity = ((tokenizer.attributeFlags[i] as number) & ScanFlag.ENTITY) !== 0;
      const value = refersToEntity ? this.#core.expander.expandedAttributeValue(i) : spanValue(tokenizer, i);
      const type = declared?.get(name)?.type ?? 'CDATA';
      const normalized = type === 'CDATA' ? value : normalizeTokens(value);
      list.add(name, normalized, type, true, normalized !== value);
      if (type === 'ID' && name !== 'xml:id') this.#recordId(normalized, false);
    }
    if (declared === undefined) return;
    const specifiedNames = new Set(list.names.slice(0, list.count));
    for (const { name, value, type } of declared.values())
      if (value !== undefined && !specifiedNames.has(name)) list.add(name, value, type, false);
  }

  /** Sorts the attributes by what they are to namespaces, listing those the accessors report; returns the kinds present. */
  #classify(tokenizer: Tokenizer, count: number): number {
    let present = 0;
    let visibleCount = 0;
    for (let i = 0; i < count; i++) {
      const kind =
        i < tokenizer.attributeCount ? specifiedKind(tokenizer, i) : this.#defaultKind(this.list.names[i] as string);
      present |= kind;
      this.#kinds[i] = kind;
      if ((kind & this.#hiddenKinds) === 0) this.#visible[visibleCount++] = i;
    }
    this.#visibleCount = visibleCount;
    return present;
  }

  /** What an attribute the DTD defaults is to namespaces: declarations apply even when other defaults are left out. */
  #defaultKind(name: string): number {
    const kind = attributeKind(name, 0, name.length, name.indexOf(':'));
    return kind === AttributeKind.XMLNS || this.#options.applyAttributeDefaults
      ? kind
      : AttributeKind.UNAPPLIED_DEFAULT;
  }

  /** Applies the start tag's `xmlns` declarations, binding their prefixes. */
  #declareNamespaces(tokenizer: Tokenizer, count: number): void {
    for (let i = 0; i < count; i++) {
      if (this.#kinds[i] !== AttributeKind.XMLNS) continue;
      const name = this.name(i);
      const prefixed = name !== 'xmlns';
      if (prefixed) this.#checkQName(tokenizer, i);
      const prefix = prefixed ? name.slice(XMLNS_COLON.length) : '';
      this.#scopes.declare(tokenizer, this.#core.version11, prefix, this.value(i), attributeErrorIndex(tokenizer, i));
    }
  }

  /** Checks that the name of the attribute at a tag index, which has a colon, is a QName; the DTD parser checked its own. */
  #checkQName(tokenizer: Tokenizer, tagIndex: number): void {
    if (tagIndex >= tokenizer.attributeCount) return;
    checkQName(
      tokenizer,
      tokenizer.attributeNameStart[tagIndex] as number,
      tokenizer.attributeNameEnd[tagIndex] as number,
      tokenizer.attributeFirstColon[tagIndex] as number,
      tokenizer.attributeColonCount[tagIndex] as number
    );
  }

  /** Resolves the prefixed attributes, recording the `xml:` ones; returns whether other prefixes have several bindings. */
  #resolveAttributes(tokenizer: Tokenizer, count: number, elementDepth: number): boolean {
    let firstBinding = -1;
    let hasSeveralBindings = false;
    for (let i = 0; i < count; i++) {
      if (((this.#kinds[i] as number) & AttributeKind.PREFIXED) === 0) continue;
      this.#checkQName(tokenizer, i);
      const binding = this.#resolvePrefix(tokenizer, i);
      this.#bindings[i] = binding;
      if (this.#scopes.uri(binding) === XML_NAMESPACE) this.#recordXmlAttribute(i, elementDepth);
      else if (firstBinding < 0) firstBinding = binding;
      else if (binding !== firstBinding) hasSeveralBindings = true;
    }
    return hasSeveralBindings;
  }

  /** The binding of the prefix of the attribute at a tag index. */
  #resolvePrefix(tokenizer: Tokenizer, tagIndex: number): number {
    const errorIndex = attributeErrorIndex(tokenizer, tagIndex);
    if (tagIndex < tokenizer.attributeCount) {
      const colon = tokenizer.attributeFirstColon[tagIndex] as number;
      return this.#scopes.resolvePrefix(tokenizer, tokenizer.buffer, errorIndex, colon, errorIndex);
    }
    const name = this.list.names[tagIndex] as string;
    return this.#scopes.resolvePrefix(tokenizer, name, 0, name.indexOf(':'), errorIndex);
  }

  /** Records the `xml:` attributes of a start tag read without namespaces, which binds no prefix. */
  #recordXmlAttributes(count: number, elementDepth: number): void {
    for (let i = 0; i < count; i++) {
      const isPrefixed = ((this.#kinds[i] as number) & AttributeKind.PREFIXED) !== 0;
      if (isPrefixed && this.name(i).startsWith('xml:')) this.#recordXmlAttribute(i, elementDepth);
    }
  }

  /** Records an `xml:` attribute of the element at `elementDepth`; `xml:id` is recorded once checked. */
  #recordXmlAttribute(tagIndex: number, elementDepth: number): void {
    const name = this.name(tagIndex);
    if (name !== 'xml:id') this.#xmlAttributeScopes.recordXmlAttribute(elementDepth, name, this.value(tagIndex));
  }

  /** Checks that no two prefixed attributes share a namespace and local name (NSC: Attributes Unique). */
  #checkExpandedNames(tokenizer: Tokenizer, count: number): void {
    const seen = new Set<string>();
    for (let i = 0; i < count; i++) {
      if (((this.#kinds[i] as number) & AttributeKind.PREFIXED) === 0) continue;
      const localName = this.localName(i);
      const expandedName = `{${this.namespace(i)}}${localName}`;
      if (seen.has(expandedName)) {
        const message = `Attribute ${localName} appears twice in one namespace`;
        fail(tokenizer, ErrorCode.NS_DUPLICATE_ATTRIBUTE, message, attributeErrorIndex(tokenizer, i));
      }
      seen.add(expandedName);
    }
  }

  /** Makes the `xml:id` attribute an ID, normalized as one, and reports what breaks the xml:id rules (xml:id §4). */
  #readXmlId(elementDepth: number, declaredType: AttributeType | undefined): void {
    const i = this.#kinds.indexOf(AttributeKind.PREFIXED | AttributeKind.XML_ID);
    const value = normalizeTokens(this.value(i));
    if (declaredType !== undefined && declaredType !== 'ID') {
      this.#warnInvalidXmlId(ErrorCode.XMLID_TYPE, `xml:id is declared as ${declaredType}, not ID`);
    }
    if (!isNcName(value)) this.#warnInvalidXmlId(ErrorCode.XMLID_NAME, `The xml:id ${value} is not an NCName`);
    this.#recordId(value, true);
    this.#xmlIdTagIndex = i;
    this.#xmlIdValue = value;
    if (this.listed) {
      this.list.values[i] = value;
      this.list.types[i] = 'ID';
    }
    this.#xmlAttributeScopes.recordXmlAttribute(elementDepth, 'xml:id', value);
  }

  /** Records an ID value, reporting it when it repeats one and an xml:id holds either. */
  #recordId(value: string, isXmlId: boolean): void {
    this.#ids ??= new Map();
    const earlier = this.#ids.get(value);
    if (earlier !== undefined && (isXmlId || earlier))
      this.#warnInvalidXmlId(ErrorCode.XMLID_DUPLICATE, `The ID ${value} is used twice`);
    this.#ids.set(value, isXmlId || earlier === true);
  }

  /** Warns of what breaks the xml:id rules, at the start tag's name. */
  #warnInvalidXmlId(code: ErrorCode, message: string): void {
    this.#core.errors.warn(code, message, this.#core.locationAt(this.#core.tokenizer.nameStart));
  }

  /** The `xml:` attributes of the elements from `startDepth` to above `elementDepth`, outermost first, as qualified name and value. */
  ancestorXmlAttributes(elementDepth: number, startDepth?: number): [string, string][] {
    return this.#xmlAttributeScopes.ancestorAttributes(elementDepth, startDepth);
  }

  /** The value the DTD gives by default to the attribute with a qualified name, when the start tag leaves it out. */
  defaultOf(name: string): string | undefined {
    const list = this.list;
    const tagIndex = this.listed ? list.indexOf(name) : -1;
    return tagIndex === -1 || list.isSpecified[tagIndex] ? undefined : list.values[tagIndex];
  }

  /** How many attributes the accessors report. */
  count(): number {
    return this.#visibleCount;
  }

  /** The tag index of the attribute the accessors number `attributeIndex`; throws a RangeError unless `attributeIndex` is below count(). */
  tagIndexOf(attributeIndex: number): number {
    if (attributeIndex >= this.#visibleCount) return outOfRange('Attribute', attributeIndex);
    return this.#visible[attributeIndex] as number;
  }

  /** The qualified name of the attribute at a tag index. */
  name(tagIndex: number): string {
    return this.listed ? (this.list.names[tagIndex] as string) : nameOf(this.#core.tokenizer, tagIndex);
  }

  /** The local name of the attribute at a tag index. */
  localName(tagIndex: number): string {
    if (!this.#options.namespaceAware) return this.name(tagIndex);
    if (this.listed) return localPartOf(this.list.names[tagIndex] as string);
    const { tokenizer } = this.#core;
    return tokenizer.buffer.slice(localNameStart(tokenizer, tagIndex), tokenizer.attributeNameEnd[tagIndex]);
  }

  /** The prefix of the attribute at a tag index, or the empty string. */
  prefix(tagIndex: number): string {
    const hasPrefix = this.#options.namespaceAware && this.#kinds[tagIndex] !== AttributeKind.UNPREFIXED;
    return hasPrefix ? prefixOf(this.name(tagIndex)) : '';
  }

  /** The namespace URI of the attribute at a tag index, or the empty string. */
  namespace(tagIndex: number): string {
    if (!this.#options.namespaceAware) return '';
    const kind = this.#kinds[tagIndex] as number;
    if (kind === AttributeKind.XMLNS) return XMLNS_NAMESPACE;
    return kind === AttributeKind.UNPREFIXED ? '' : this.#scopes.uri(this.#bindings[tagIndex] as number);
  }

  /** The type the DTD declares for the attribute at a tag index, CDATA when it does not; an enumeration is NMTOKEN, as in SAX. */
  type(tagIndex: number): string {
    if (tagIndex === this.#xmlIdTagIndex) return 'ID';
    if (!this.listed) return 'CDATA';
    const type = this.list.types[tagIndex] as AttributeType;
    return type === 'ENUMERATION' ? 'NMTOKEN' : type;
  }

  /** Whether the attribute at a tag index was in the start tag rather than defaulted from the DTD. */
  isSpecified(tagIndex: number): boolean {
    return !this.listed || this.list.isSpecified[tagIndex] === true;
  }

  /** The normalized value of the attribute at a tag index. */
  value(tagIndex: number): string {
    if (tagIndex === this.#xmlIdTagIndex) return this.#xmlIdValue;
    return this.listed ? (this.list.values[tagIndex] as string) : spanValue(this.#core.tokenizer, tagIndex);
  }
}

/** What an attribute the start tag writes is to namespaces. */
function specifiedKind(tokenizer: Tokenizer, tagIndex: number): number {
  return attributeKind(
    tokenizer.buffer,
    tokenizer.attributeNameStart[tagIndex] as number,
    tokenizer.attributeNameEnd[tagIndex] as number,
    tokenizer.attributeFirstColon[tagIndex] as number
  );
}

/** What the attribute named at `[start, end)` in a text is to namespaces, its first colon at `colon` or -1. */
function attributeKind(text: string, start: number, end: number, colon: number): number {
  const prefixEnd = colon < 0 ? end : colon;
  if (prefixEnd - start === 'xmlns'.length && matchesAt(text, start, 'xmlns')) return AttributeKind.XMLNS;
  if (colon < 0) return AttributeKind.UNPREFIXED;
  const isXmlId = end - start === 'xml:id'.length && matchesAt(text, start, 'xml:id');
  return isXmlId ? AttributeKind.PREFIXED | AttributeKind.XML_ID : AttributeKind.PREFIXED;
}

/** The buffer index to report an attribute at: its name, or the start tag for one the DTD defaults. */
function attributeErrorIndex(tokenizer: Tokenizer, tagIndex: number): number {
  return tagIndex < tokenizer.attributeCount
    ? (tokenizer.attributeNameStart[tagIndex] as number)
    : tokenizer.tokenStart;
}

/** An attribute's qualified name, by its index in the start tag. */
function nameOf(tokenizer: Tokenizer, tagIndex: number): string {
  return tokenizer.buffer.slice(tokenizer.attributeNameStart[tagIndex], tokenizer.attributeNameEnd[tagIndex]);
}

/** An attribute's value as the start tag gives it, normalized (§3.3.3). */
function spanValue(tokenizer: Tokenizer, tagIndex: number): string {
  const value = tokenizer.buffer.slice(tokenizer.attributeValueStart[tagIndex], tokenizer.attributeValueEnd[tagIndex]);
  if (((tokenizer.attributeFlags[tagIndex] as number) & NORMALIZATION_FLAGS) === 0) return value;
  return normalizeAttributeValue(value, tokenizer.version11, tokenizer.isReplacementText);
}

/** Where the local name of an attribute starts. */
function localNameStart(tokenizer: Tokenizer, tagIndex: number): number {
  const colon = tokenizer.attributeFirstColon[tagIndex] as number;
  return colon < 0 ? (tokenizer.attributeNameStart[tagIndex] as number) : colon + 1;
}

/** What a name's first and last characters count for in its hash: primes, so that few names share one. */
const FIRST_CHARACTER_WEIGHT = 7;
const LAST_CHARACTER_WEIGHT = 11;

/** A hash of the name at `[start, end)`, from its length and its first and last characters. */
function nameHash(text: string, start: number, end: number): number {
  // eslint-disable-next-line prefer-code-point -- hashes code units
  const characters = FIRST_CHARACTER_WEIGHT * text.charCodeAt(start) + LAST_CHARACTER_WEIGHT * text.charCodeAt(end - 1);
  return end - start + characters;
}

/** As `#checkDuplicates`, for a tag with too many attributes to compare in pairs; their local names aren't compared. */
function checkDuplicatesBySet(tokenizer: Tokenizer): false {
  const seen = new Set<string>();
  for (let i = 0; i < tokenizer.attributeCount; i++)
    if (seen.size === seen.add(nameOf(tokenizer, i)).size) failDuplicate(tokenizer, i);
  return false;
}

/** Throws WF_DUPLICATE_ATTRIBUTE for the attribute at tag index `i`. */
function failDuplicate(tokenizer: Tokenizer, tagIndex: number): never {
  return fail(
    tokenizer,
    ErrorCode.WF_DUPLICATE_ATTRIBUTE,
    `Attribute ${nameOf(tokenizer, tagIndex)} appears twice`,
    tokenizer.attributeNameStart[tagIndex]
  );
}
