import { InvalidArgumentError } from '@exemplarjs/xml';
import { ErrorFactory } from '@exemplarjs/xml/internal';
import { characterCount, type ParameterValue, toExpandedKey } from '@exemplarjs/xpath/internal';
import type { OutputFormat } from '@/runtime/output/output-format';

/**
 * Serialization parameters a caller gives a run, which take precedence over the stylesheet's
 * unnamed `xsl:output` for the principal result (Serialization 3.1 §3). Each one left out keeps
 * the stylesheet's value; the element lists add to the stylesheet's, and the character map is
 * applied after the stylesheet's. Elements are named by local name, for one in no namespace, or
 * by expanded name as `Q{uri}local`.
 *
 * @example
 * executable.transform(source, { serialization: { method: 'xml', indent: true } });
 */
export interface SerializationOptions {
  /** The output method; by default the stylesheet's, else HTML or XHTML for an `html` element at the top, else XML. */
  readonly method?: 'xml' | 'html' | 'xhtml' | 'text' | 'json' | 'adaptive';
  /** Whether the result is indented. */
  readonly indent?: boolean;
  /** The encoding the result is written for; characters it cannot hold are written as references. */
  readonly encoding?: string;
  /** Whether the XML and XHTML methods leave out the XML declaration. */
  readonly omitXMLDeclaration?: boolean;
  /** The XML declaration's `standalone`, or `'omit'` to write none. */
  readonly standalone?: boolean | 'omit';
  /** The XML version the XML and XHTML methods write. */
  readonly version?: string;
  /** The version of HTML the HTML and XHTML methods write, such as 5. */
  readonly htmlVersion?: number;
  /** The public identifier of the DOCTYPE written. */
  readonly doctypePublic?: string;
  /** The system identifier of the DOCTYPE written. */
  readonly doctypeSystem?: string;
  /** The media type, which the HTML content type `meta` element names. */
  readonly mediaType?: string;
  /** Whether the result starts with a byte order mark. */
  readonly byteOrderMark?: boolean;
  /** Whether the HTML and XHTML methods escape non-ASCII characters in URI attributes. */
  readonly escapeURIAttributes?: boolean;
  /** Whether the HTML and XHTML methods add a content type `meta` element to `head`. */
  readonly includeContentType?: boolean;
  /** Whether XML 1.1 output undeclares prefixes an element does not inherit. */
  readonly undeclarePrefixes?: boolean;
  /** The Unicode normalization form text is written in, or `'none'`. */
  readonly normalizationForm?: 'NFC' | 'NFD' | 'NFKC' | 'NFKD' | 'none';
  /** Elements whose text is written as CDATA sections, each `local` in no namespace or `Q{uri}local`. */
  readonly cdataSectionElements?: readonly string[];
  /** Elements inside which indentation adds nothing, named as `cdataSectionElements` names them. */
  readonly suppressIndentation?: readonly string[];
  /** What is written between the items of the result. */
  readonly itemSeparator?: string;
  /** Whether the JSON method allows a map with two keys written alike. */
  readonly allowDuplicateNames?: boolean;
  /** The method the JSON method writes nodes by. */
  readonly jsonNodeOutputMethod?: 'xml' | 'html' | 'xhtml' | 'text';
  /** Whether the result is built into a tree before it is serialized, as XSLT's `build-tree` says. */
  readonly buildTree?: boolean;
  /** Characters written as the strings they map to, as an `xsl:character-map` maps them. */
  readonly characterMap?: Readonly<Record<string, string>>;
}

/** The `xsl:output` attribute each option stands for. */
const OPTION_ATTRIBUTES: Readonly<Record<Exclude<keyof SerializationOptions, 'characterMap'>, string>> = {
  method: 'method',
  indent: 'indent',
  encoding: 'encoding',
  omitXMLDeclaration: 'omit-xml-declaration',
  standalone: 'standalone',
  version: 'version',
  htmlVersion: 'html-version',
  doctypePublic: 'doctype-public',
  doctypeSystem: 'doctype-system',
  mediaType: 'media-type',
  byteOrderMark: 'byte-order-mark',
  escapeURIAttributes: 'escape-uri-attributes',
  includeContentType: 'include-content-type',
  undeclarePrefixes: 'undeclare-prefixes',
  normalizationForm: 'normalization-form',
  cdataSectionElements: 'cdata-section-elements',
  suppressIndentation: 'suppress-indentation',
  itemSeparator: 'item-separator',
  allowDuplicateNames: 'allow-duplicate-names',
  jsonNodeOutputMethod: 'json-node-output-method',
  buildTree: 'build-tree',
};

/** An element's name as an option gives it, `local` or `Q{uri}local`, as the serializer holds it: `{uri}local`. */
function elementNameOf(name: string): string {
  return toExpandedKey(name).slice(1);
}

/** The strings characters are mapped to, by character; InvalidArgumentError for a key of none or several, which would map nothing. */
function toCharacterMap(strings: Readonly<Record<string, string>>): Map<string, string> {
  for (const key of Object.keys(strings))
    if (characterCount(key) !== 1)
      throw ErrorFactory.create(
        InvalidArgumentError,
        `A character map's keys are single characters, not ${JSON.stringify(key)}`
      );
  return new Map(Object.entries(strings));
}

/** What serialization options change in an output definition: its parameters by attribute name, and the characters mapped. */
export function outputChangesOf(options: SerializationOptions): OutputFormat {
  const changes = new Map<string, ParameterValue>();
  for (const [option, attribute] of Object.entries(OPTION_ATTRIBUTES)) {
    const value = options[option as keyof typeof OPTION_ATTRIBUTES];
    if (value === undefined) continue;
    changes.set(attribute, typeof value === 'object' ? value.map((name) => elementNameOf(name)) : String(value));
  }
  if (options.characterMap !== undefined) changes.set('use-character-maps', toCharacterMap(options.characterMap));
  return changes;
}
