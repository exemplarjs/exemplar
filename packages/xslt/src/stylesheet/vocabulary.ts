import type { XdmNode } from '@exemplarjs/xdm';
import { splitWhitespace, trimWhitespace } from '@exemplarjs/xml/internal';
import { isXslt, BOOLEAN_TOKENS } from './syntax.ts';

/** The attributes every XSLT element may have. */
// oxfmt-ignore
export const STANDARD_ATTRIBUTES: ReadonlySet<string> = new Set(['default-collation', 'default-mode',
  'default-validation', 'exclude-result-prefixes', 'expand-text', 'extension-element-prefixes', 'use-when', 'version',
  'xpath-default-namespace']);

/** The instructions that call templates. */
// oxfmt-ignore
export const TEMPLATE_CALLS: ReadonlySet<string> = new Set(['apply-templates', 'call-template', 'next-match',
  'apply-imports']);

/** The serialization attributes `xsl:output` and `xsl:result-document` share. */
const SERIALIZATION_ATTRIBUTES =
  'method allow-duplicate-names build-tree byte-order-mark cdata-section-elements doctype-public doctype-system encoding escape-uri-attributes html-version include-content-type indent item-separator json-node-output-method media-type normalization-form omit-xml-declaration parameter-document standalone suppress-indentation undeclare-prefixes use-character-maps';

/** The serialization attributes as `xsl:result-document` has them: value templates, but for `use-character-maps`. */
const RESULT_DOCUMENT_SERIALIZATION_ATTRIBUTES = splitWhitespace(SERIALIZATION_ATTRIBUTES)
  .map((name) => (name === 'use-character-maps' ? name : `{${name}}`))
  .join(' ');

/** The attributes of `xsl:stylesheet`, `xsl:transform` and `xsl:package`, besides the standard ones. */
const STYLESHEET_ATTRIBUTES = 'id input-type-annotations';

/**
 * What an XSLT element is: the element at the top of a module, a declaration that may stand at the
 * top level, an instruction of a sequence constructor, or a child element that belongs only inside another element.
 */
export type ElementCategory = 'top' | 'declaration' | 'instruction' | 'child';

/**
 * How an XSLT element is written: the children it may hold, as a content model, and the attributes
 * it must and may have besides the standard ones and the exclusive one. The content model lists child
 * elements in order, each followed by `?`, `*` or `+` when it may be missing or repeated, `(a|b)` for
 * either of two; `sequence-constructor` stands for a sequence constructor and `#text` for text alone.
 * With no content model the element holds a sequence constructor, and with an empty one it must be
 * empty. An attribute in curly brackets, such as `{order}`, is a value template there, as the syntax
 * summaries of the specification write it.
 */
interface ElementSyntax {
  readonly content?: string;
  readonly required?: string;
  readonly optional?: string;
  /** The attribute it may have in place of content, the error for both, and the children that are not content. */
  readonly exclusive?: string;
}

/** The elements at the top of a module. */
const TOP_ELEMENTS: Readonly<Record<string, ElementSyntax>> = {
  package: { optional: `${STYLESHEET_ATTRIBUTES} name package-version declared-modes` },
  stylesheet: { optional: `${STYLESHEET_ATTRIBUTES}` },
  transform: { optional: `${STYLESHEET_ATTRIBUTES}` },
};

/** The declarations, which stand at the top level of a module. */
const DECLARATIONS: Readonly<Record<string, ElementSyntax>> = {
  accumulator: { content: 'accumulator-rule+', required: 'name initial-value', optional: 'as streamable' },
  'attribute-set': {
    content: '(attribute|fallback)*',
    required: 'name',
    optional: 'use-attribute-sets visibility streamable',
  },
  'character-map': { content: '(output-character|fallback)*', required: 'name', optional: 'use-character-maps' },
  'decimal-format': {
    content: 'fallback*',
    optional:
      'name decimal-separator grouping-separator infinity minus-sign exponent-separator NaN percent per-mille zero-digit digit pattern-separator',
  },
  expose: { content: 'fallback*', required: 'component names visibility' },
  function: {
    content: 'param* sequence-constructor',
    required: 'name',
    optional: 'as visibility streamability override-extension-function override new-each-time cache',
  },
  'global-context-item': { content: 'fallback*', optional: 'as use' },
  import: { content: 'fallback*', required: 'href' },
  'import-schema': { content: '', optional: 'namespace schema-location' },
  include: { content: 'fallback*', required: 'href' },
  key: { exclusive: 'use XTSE1205', required: 'name match', optional: 'composite collation' },
  mode: {
    content: 'fallback*',
    optional:
      'name streamable use-accumulators on-no-match on-multiple-match warning-on-no-match warning-on-multiple-match typed visibility',
  },
  'namespace-alias': { content: 'fallback*', required: 'stylesheet-prefix result-prefix' },
  output: { content: 'fallback*', optional: `name ${SERIALIZATION_ATTRIBUTES}` },
  param: { exclusive: 'select XTSE0620', required: 'name', optional: 'as required tunnel static' },
  'preserve-space': { content: 'fallback*', required: 'elements' },
  'strip-space': { content: 'fallback*', required: 'elements' },
  template: {
    content: 'context-item? param* sequence-constructor',
    optional: 'match name priority mode as visibility',
  },
  'use-package': { content: '(accept|override)*', required: 'name', optional: 'package-version' },
  variable: { exclusive: 'select XTSE0620', required: 'name', optional: 'as static visibility' },
};

/** The instructions of a sequence constructor. */
const INSTRUCTIONS: Readonly<Record<string, ElementSyntax>> = {
  'analyze-string': {
    content: 'matching-substring? non-matching-substring? fallback*',
    required: 'select {regex}',
    optional: '{flags}',
  },
  'apply-imports': { content: 'with-param*' },
  'apply-templates': { content: '(sort|with-param)*', optional: 'select mode' },
  assert: { required: 'test', optional: 'select {error-code}' },
  attribute: { exclusive: 'select XTSE0840', required: '{name}', optional: '{namespace} {separator} type validation' },
  break: { exclusive: 'select XTSE3125' },
  'call-template': { content: 'with-param*', required: 'name' },
  choose: { content: 'when+ otherwise?' },
  comment: { exclusive: 'select XTSE0940' },
  copy: { optional: 'select copy-namespaces inherit-namespaces use-attribute-sets type validation' },
  'copy-of': {
    content: 'fallback*',
    required: 'select',
    optional: 'copy-accumulators copy-namespaces type validation',
  },
  document: { optional: 'validation type' },
  element: { required: '{name}', optional: '{namespace} inherit-namespaces use-attribute-sets type validation' },
  evaluate: {
    content: '(with-param|fallback)*',
    required: 'xpath',
    optional: 'as base-uri with-params context-item namespace-context schema-aware',
  },
  fallback: {},
  'for-each': { content: 'sort* sequence-constructor', required: 'select' },
  'for-each-group': {
    content: 'sort* sequence-constructor',
    required: 'select',
    optional: 'group-by group-adjacent group-starting-with group-ending-with composite {collation}',
  },
  fork: { content: '(sequence|for-each-group|fallback)*' },
  if: { required: 'test' },
  iterate: { content: 'param* on-completion? sequence-constructor', required: 'select' },
  map: {},
  'map-entry': { exclusive: 'select XTSE3280 fallback', required: 'key' },
  merge: { content: 'merge-source+ merge-action fallback*' },
  message: { optional: 'select {terminate} {error-code}' },
  namespace: { exclusive: 'select XTSE0910 fallback', required: '{name}' },
  'next-iteration': { content: '(with-param|fallback)*' },
  'next-match': { content: '(with-param|fallback)*' },
  number: {
    content: 'fallback*',
    optional:
      'value select level count from {format} {lang} {letter-value} {ordinal} {start-at} {grouping-separator} {grouping-size}',
  },
  'on-empty': { exclusive: 'select XTSE3185 fallback' },
  'on-non-empty': { exclusive: 'select XTSE3185 fallback' },
  'perform-sort': { exclusive: 'select XTSE1040 sort fallback', content: 'sort+ sequence-constructor' },
  'processing-instruction': { exclusive: 'select XTSE0880', required: '{name}' },
  'result-document': {
    optional: `{format} {href} validation type {output-version} ${RESULT_DOCUMENT_SERIALIZATION_ATTRIBUTES}`,
  },
  sequence: { exclusive: 'select XTSE3185 fallback' },
  'source-document': { required: '{href}', optional: 'streamable use-accumulators validation type' },
  text: { content: '#text', optional: 'disable-output-escaping' },
  try: {
    exclusive: 'select XTSE3140 catch fallback',
    content: 'sequence-constructor catch (catch|fallback)*',
    optional: 'rollback-output',
  },
  'value-of': { exclusive: 'select XTSE0870', optional: '{separator} disable-output-escaping' },
  'where-populated': {},
};

/** The elements that belong inside another XSLT element, such as `xsl:when` inside `xsl:choose`. */
const CHILD_ELEMENTS: Readonly<Record<string, ElementSyntax>> = {
  accept: { content: 'fallback*', required: 'component names visibility' },
  // The specification gives xsl:accumulator-rule's exclusive select no code of its own.
  'accumulator-rule': { exclusive: 'select XTSE0620', required: 'match', optional: 'phase' },
  catch: { exclusive: 'select XTSE3150', optional: 'errors' },
  'context-item': { content: 'fallback*', optional: 'as use' },
  'matching-substring': {},
  'merge-action': {},
  'merge-key': { exclusive: 'select XTSE3200', optional: '{lang} {order} {collation} {case-order} {data-type}' },
  'merge-source': {
    content: 'merge-key+',
    required: 'select',
    optional: 'name for-each-item for-each-source streamable use-accumulators sort-before-merge validation type',
  },
  'non-matching-substring': {},
  'on-completion': { exclusive: 'select XTSE3125' },
  otherwise: {},
  'output-character': { content: 'fallback*', required: 'character string' },
  override: { content: '(template|function|variable|param|attribute-set)*' },
  sort: { exclusive: 'select XTSE1015', optional: '{lang} {order} {collation} {stable} {case-order} {data-type}' },
  when: { required: 'test' },
  'with-param': { exclusive: 'select XTSE0620', required: 'name', optional: 'as tunnel' },
};

/** The attributes whose value is yes or no, on whatever XSLT element has them. */
// oxfmt-ignore
export const BOOLEAN_ATTRIBUTES: ReadonlySet<string> = new Set(['declared-modes', 'tunnel', 'required', 'static',
  'indent', 'omit-xml-declaration', 'copy-namespaces', 'inherit-namespaces', 'composite', 'streamable', 'override',
  'override-extension-function', 'expand-text', 'copy-accumulators', 'rollback-output', 'warning-on-no-match',
  'warning-on-multiple-match', 'byte-order-mark', 'escape-uri-attributes', 'include-content-type', 'undeclare-prefixes',
  'allow-duplicate-names', 'build-tree', 'disable-output-escaping', 'sort-before-merge', 'cache']);

/** The values an attribute may have, for those that take one of a fixed list. */
const ATTRIBUTE_VALUES: Readonly<Record<string, string>> = {
  level: 'single multiple any',
  validation: 'strict lax preserve strip',
  'default-validation': 'strict lax preserve strip',
  'input-type-annotations': 'preserve strip unspecified',
  visibility: 'public private final abstract',
  'on-no-match': 'deep-copy shallow-copy deep-skip shallow-skip text-only-copy fail',
  'on-multiple-match': 'use-last fail',
  phase: 'start end',
  streamability: 'unclassified absorbing inspection filter shallow-descent deep-descent ascent',
  'new-each-time': 'yes no maybe true false 1 0',
  typed: 'yes no true false 1 0 strict lax unspecified',
};

/** The values an attribute may have on some elements, by attribute, then element, where they differ from its values elsewhere. */
const ELEMENT_ATTRIBUTE_VALUES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  visibility: { accept: 'public private final abstract hidden' },
  use: { 'context-item': 'required optional absent', 'global-context-item': 'required optional absent' },
};

/** Whether an attribute's value is one its name allows on an element; true for an attribute with no fixed list of values. */
export function isAllowedValue(attribute: string, value: string, element = ''): boolean {
  const trimmed = trimWhitespace(value);
  if (BOOLEAN_ATTRIBUTES.has(attribute)) return BOOLEAN_TOKENS.has(trimmed);
  const allowed = ELEMENT_ATTRIBUTE_VALUES[attribute]?.[element] ?? ATTRIBUTE_VALUES[attribute];
  return allowed === undefined || splitWhitespace(allowed).includes(trimmed);
}

/** What stands for text in a content model, and for an element that is not XSLT's. */
export const TEXT_TOKEN = '#text';
export const OTHER_TOKEN = '#other';

/** What stands for a sequence constructor in a content model. */
const SEQUENCE_CONSTRUCTOR_TOKEN = 'sequence-constructor';

/** What a sequence constructor may hold: text, an element outside XSLT, `xsl:variable`, or an instruction. */
const SEQUENCE_CONSTRUCTOR_CONTENT = [TEXT_TOKEN, OTHER_TOKEN, 'variable', ...Object.keys(INSTRUCTIONS)];

/** One step of a content model: the tokens it takes, its occurrence indicator, if any, and the step in words. */
interface Particle {
  readonly tokens: readonly string[];
  readonly occurrence: string;
  readonly description: string;
}

/** How a step of a content model reads in words, by its occurrence indicator. */
const OCCURRENCE_WORDS: Readonly<Record<string, string>> = { '?': 'at most one ', '*': 'any ', '+': 'one or more ' };

/** One step of a content model as written, such as `when+` or `(sort|with-param)*`. */
function parseParticle(particleText: string): Particle {
  if (particleText === SEQUENCE_CONSTRUCTOR_TOKEN)
    return { tokens: SEQUENCE_CONSTRUCTOR_CONTENT, occurrence: '*', description: 'a sequence constructor' };
  if (particleText === TEXT_TOKEN) return { tokens: [TEXT_TOKEN], occurrence: '*', description: 'text' };
  const occurrence = /[?*+]$/v.exec(particleText)?.[0] ?? '';
  const tokens = particleText.replaceAll(/[\(\)?*+]/gv, '').split('|');
  const elements = tokens.map((name) => `xsl:${name}`).join(' or ');
  return { tokens, occurrence, description: (OCCURRENCE_WORDS[occurrence] ?? '') + elements };
}

/**
 * The children an XSLT element may hold, in order, as `ElementSyntax.content` writes them. A top
 * element has none, as it holds declarations, which are checked each where it stands.
 *
 * @example
 * new ContentModel('when+ otherwise?').matches(['when', 'when', 'otherwise']); // true
 */
export class ContentModel {
  /** The tokens some step of the model takes. */
  readonly #tokens: ReadonlySet<string>;
  /** The model as a pattern for the tokens of an element's children, a space after each. */
  readonly #pattern: RegExp;
  /** Whether the model is any number of its tokens in any order, as a sequence constructor's is. */
  readonly #allowsAnyOrder: boolean;
  /** Whether the model has a sequence constructor, whose whitespace text is passed over in checking the order. */
  readonly allowsSequenceConstructor: boolean;
  /** The model in words, such as `one or more xsl:when, then at most one xsl:otherwise`. */
  readonly description: string;

  constructor(model: string) {
    const particles = splitWhitespace(model).map((particleText) => parseParticle(particleText));
    const steps = particles.map(({ tokens, occurrence }) => `(?:(?:${tokens.join('|')}) )${occurrence}`);
    this.#tokens = new Set(particles.flatMap(({ tokens }) => tokens));
    this.#pattern = new RegExp(`^${steps.join('')}$`, 'v');
    this.#allowsAnyOrder = particles.length === 1 && particles[0]?.occurrence === '*';
    this.allowsSequenceConstructor = model.includes(SEQUENCE_CONSTRUCTOR_TOKEN);
    this.description = particles.map(({ description }) => description).join(', then ');
  }

  /** Whether the model takes nothing but `xsl:fallback`, as an element that must be empty does. */
  get allowsOnlyFallback(): boolean {
    return this.#tokens.size === 1 && this.#tokens.has('fallback');
  }

  /** Whether the model holds elements alone, some other than `xsl:fallback`. */
  get allowsOnlyElements(): boolean {
    return this.#tokens.size > 0 && !this.#tokens.has(TEXT_TOKEN) && !this.allowsOnlyFallback;
  }

  /** Whether some step of the model takes a child. */
  allows(token: string): boolean {
    return this.#tokens.has(token);
  }

  /** Whether children come in the order and numbers the model asks. */
  matches(tokens: readonly string[]): boolean {
    if (this.#allowsAnyOrder) return tokens.every((token) => this.allows(token));
    return this.#pattern.test(tokens.map((token) => `${token} `).join(''));
  }
}

/** The content model of an element that holds a sequence constructor alone, such as a literal result element. */
export const SEQUENCE_CONSTRUCTOR_MODEL = new ContentModel(SEQUENCE_CONSTRUCTOR_TOKEN);

/** An attribute that excludes content beside it, such as xsl:value-of's `select`: the error for content there, and the children that are not content. */
export interface ExclusiveAttribute {
  readonly name: string;
  readonly code: string;
  readonly nonContentChildren: readonly string[];
}

/** What the table says of one XSLT element, read; a top element has no content model, as its children are each checked where they stand. */
export interface ElementEntry {
  readonly category: ElementCategory;
  readonly content: ContentModel | undefined;
  readonly allowedAttributes: ReadonlySet<string>;
  readonly requiredAttributes: readonly string[];
  /** The attributes that are value templates. */
  readonly valueTemplateAttributes: ReadonlySet<string>;
  readonly exclusive: ExclusiveAttribute | undefined;
}

/** The attributes a list in the table names, without the curly brackets of value templates. */
function attributeNamesOf(list: string): string[] {
  return splitWhitespace(list.replaceAll(/[\{\}]/gv, ''));
}

/** An element's entry, read from its syntax. */
function createElementEntry(
  category: ElementCategory,
  { content = SEQUENCE_CONSTRUCTOR_TOKEN, required = '', optional = '', exclusive = '' }: ElementSyntax
): ElementEntry {
  const [name, code = '', ...nonContentChildren] = splitWhitespace(exclusive);
  const attributes = [required, optional, name].join(' ');
  const valueTemplates = splitWhitespace(attributes).filter((token) => token.startsWith('{'));
  return {
    category,
    content: category === 'top' ? undefined : new ContentModel(content),
    allowedAttributes: new Set([...STANDARD_ATTRIBUTES, ...attributeNamesOf(attributes)]),
    requiredAttributes: attributeNamesOf(required),
    valueTemplateAttributes: new Set(valueTemplates.flatMap((token) => attributeNamesOf(token))),
    exclusive: name === undefined ? undefined : { name, code, nonContentChildren },
  };
}

/** Each XSLT element's entry, by local name. */
const ELEMENT_ENTRIES = new Map(
  (
    [
      ['top', TOP_ELEMENTS],
      ['declaration', DECLARATIONS],
      ['instruction', INSTRUCTIONS],
      ['child', CHILD_ELEMENTS],
    ] as const
  ).flatMap(([category, table]) =>
    Object.entries(table).map(([name, syntax]): [string, ElementEntry] => [name, createElementEntry(category, syntax)])
  )
);

/** What the table says of an XSLT element, or undefined for a name that is not one. */
export function findElementEntry(localName: string): ElementEntry | undefined {
  return ELEMENT_ENTRIES.get(localName);
}

/** The category of an XSLT element, or undefined for a name that is not one. */
export function categoryOf(localName: string): ElementCategory | undefined {
  return findElementEntry(localName)?.category;
}

/** Whether an element can be the outermost element of a stylesheet module: `xsl:stylesheet`, `xsl:transform` or `xsl:package`. */
export function isModuleElement(element: XdmNode): boolean {
  return isXslt(element) && categoryOf(element.localName) === 'top';
}

/**
 * Whether an XSLT element of a local name holds only elements, so that its whitespace text is stripped whatever
 * `xml:space` says (XSLT §4.3): a top element, one whose content model holds only elements, or `xsl:mode`.
 */
export function isElementOnly(localName: string): boolean {
  const entry = findElementEntry(localName);
  if (entry === undefined) return false;
  return entry.content === undefined || entry.content.allowsOnlyElements || localName === 'mode';
}
