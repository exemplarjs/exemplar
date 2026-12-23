import type { XdmMap, XdmValue } from '@exemplarjs/xdm';
import { ROOT_NODE } from '@exemplarjs/xdm/internal';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import { propagatingEmpty } from '@/functions/core/values';
import type { FunctionDefinition } from '@/functions/function-library';
import { booleanOption, choiceOption, optionsArgument } from '@/functions/options';
import { ResultTreeWriter } from '@/functions/result-tree-writer';
import { definePreparedFunction } from '@/functions/signatures';
import { readJson } from './json-options.ts';
import type { JsonEntry, JsonValue } from './json-parser.ts';

/** The values of `json-to-xml`'s `duplicates` option. */
const DUPLICATE_CHOICES = ['reject', 'use-first', 'retain'] as const;

/** Writes the XML representation of JSON (F&O §17.5.2). */
class JsonTreeWriter extends ResultTreeWriter {
  readonly #duplicates: (typeof DUPLICATE_CHOICES)[number];
  /** Whether strings may hold escapes, which are then marked as escaped. */
  readonly #preservesEscapes: boolean;

  constructor(duplicates: (typeof DUPLICATE_CHOICES)[number], preservesEscapes: boolean) {
    super();
    this.#duplicates = duplicates;
    this.#preservesEscapes = preservesEscapes;
  }

  /** A JSON value as a document, with a base URI if there is one. */
  write(value: JsonValue, baseURI: string | undefined): XdmValue {
    this.builder.startDocument(null);
    if (baseURI !== undefined) this.builder.setBaseURI(ROOT_NODE, baseURI);
    this.startRootElement(elementName(value));
    this.#writeContent(value);
    this.builder.endElement();
    this.builder.endDocument();
    return this.finish();
  }

  /** Writes what is inside a value's element: members, or text, none for null. */
  #writeContent(value: JsonValue): void {
    if (value.kind === 'object') {
      for (const entry of this.#applyDuplicatesRule(value.entries)) this.#writeMember(entry.value, entry.key);
    } else if (value.kind === 'array') {
      for (const member of value.members) this.#writeMember(member, undefined);
    } else if (value.kind !== 'null') {
      if (value.kind === 'string') this.#markEscapes('escaped', value.text);
      this.builder.text(value.text);
    }
  }

  /** Writes a member of an object, with its key, or of an array, as an element. */
  #writeMember(value: JsonValue, key: string | undefined): void {
    this.startElement(elementName(value));
    if (key !== undefined) {
      this.attribute('key', key);
      this.#markEscapes('escaped-key', key);
    }
    this.#writeContent(value);
    this.builder.endElement();
  }

  /** Adds the attribute that says a text holds escapes, when it does. */
  #markEscapes(name: string, text: string): void {
    if (this.#preservesEscapes && text.includes('\\')) this.attribute(name, 'true');
  }

  /** An object's members, as the duplicates rule keeps them: all, the first of each key, or FOJS0003 for any key twice. */
  #applyDuplicatesRule(entries: readonly JsonEntry[]): Iterable<JsonEntry> {
    if (this.#duplicates === 'retain') return entries;
    const byKey = new Map<string, JsonEntry>();
    for (const entry of entries) {
      if (!byKey.has(entry.key)) byKey.set(entry.key, entry);
      else if (this.#duplicates === 'reject')
        dynamicError(XPathErrorCode.DUPLICATE_JSON_KEY, `The JSON object gives the key "${entry.key}" twice`);
    }
    return byKey.values();
  }
}

/** The name of a value's element: its kind, or `map` for an object. */
function elementName({ kind }: JsonValue): string {
  return kind === 'object' ? 'map' : kind;
}

/** JSON text as a document holding its XML representation, with a base URI. */
function jsonToXml(text: string, options: XdmMap, baseURI: string | undefined): XdmValue {
  const duplicates = choiceOption(options, 'duplicates', DUPLICATE_CHOICES, 'retain');
  if (booleanOption(options, 'validate', false))
    return dynamicError(
      XPathErrorCode.JSON_VALIDATION_UNSUPPORTED,
      'Validating the XML representation of JSON needs a schema'
    );
  const writer = new JsonTreeWriter(duplicates, booleanOption(options, 'escape', false));
  return writer.write(readJson(text, options), baseURI);
}

/** `fn:json-to-xml`: JSON text as a document with the static base URI; the empty sequence for none. */
export const JSON_TO_XML_FUNCTIONS: readonly FunctionDefinition[] = [
  definePreparedFunction(
    'fn:json-to-xml($json-text as xs:string?, $options? as map(*)) as document-node()?',
    ({ baseURI }) => propagatingEmpty((text: string, [, options]) => jsonToXml(text, optionsArgument(options), baseURI))
  ),
];
