import { ErrorCode } from '@exemplarjs/xml';
import {
  Char,
  codePointLabel,
  ErrorFactory,
  isChar,
  isRestrictedChar,
  SURROGATE_PAIR_LENGTH,
  Unicode,
} from '@exemplarjs/xml/internal';
import { unicodeEscape } from './encoders.ts';
import { WriterError } from './error.ts';
import type { NormalizationForm } from './options.ts';

const { AMPERSAND, CARRIAGE_RETURN, DOUBLE_QUOTE, GREATER_THAN, LESS_THAN, LINE_FEED, LINE_SEPARATOR, NEXT_LINE, TAB } =
  Char;
const { SUPPLEMENTARY_FIRST } = Unicode;

/** How many characters `]]` takes, the start of the `]]>` that text must not hold. */
export const CDATA_BRACKETS_LENGTH = 2;

/** How text and attribute values are escaped for one writer. */
export interface EscapeOptions {
  /** Escape only what XML requires, rather than everything re-reading would change. */
  readonly minimal: boolean;
  /** Whether the document is XML 1.1, whose RestrictedChars, NEL and LS are written as references. */
  readonly version11: boolean;
  /** Whether XML 1.0 too has DELETE, the C1 controls and LS written as references. */
  readonly escapeControls: boolean;
  /** Matches a character the output encoding cannot hold. */
  readonly unencodable: RegExp | undefined;
  /** Throw on characters XML does not allow. */
  readonly checkCharacters: boolean;
  /** Characters written as the strings they map to, unescaped; none by default. */
  readonly characterMap?: ReadonlyMap<string, string>;
  /** The normalization form for text and attribute values, around what the character map replaces; none by default. */
  readonly normalizationForm: NormalizationForm | undefined;
}

/** Escapes character data and attribute values. */
export interface Escaper {
  /** What it escapes for. */
  readonly options: EscapeOptions;

  /** Character data, escaped. */
  text(text: string): string;

  /** An attribute value, escaped for writing between double quotes. */
  attribute(value: string): string;
}

/** What XML 1.0 does not allow (XML 1.0 [2] Char). */
// oxlint-disable-next-line no-control-regex -- finding control characters is the point
const NOT_CHAR_XML_10 = /[\0-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF\uFFFE\uFFFF]/;
/** What XML 1.1 does not allow or needs as a reference: outside Char, RestrictedChar, NEL and LS (XML 1.1 [2], [2a]). */
// oxlint-disable-next-line no-control-regex -- finding control characters is the point
const SPECIAL_XML_11 = /[\0-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u2028\uD800-\uDFFF\uFFFE\uFFFF]/;

/** Whether a code point is a control or line end XML 1.1 needs as a reference: restricted characters, and NEL and LS, which re-reading treats as line ends. */
function isControlOrLineEnd(code: number): boolean {
  return isRestrictedChar(code) || code === NEXT_LINE || code === LINE_SEPARATOR;
}

/** Whether markup, which cannot hold references, can hold a code point: in XML 1.1 no RestrictedChar. */
function allowedLiterally(code: number, version11: boolean): boolean {
  return isChar(code, version11) && !(version11 && isRestrictedChar(code));
}

/** A string as `\uXXXX` escapes of its code units, which a regular expression matches literally. */
function codeUnitEscapes(text: string): string {
  // eslint-disable-next-line prefer-code-point -- each code unit, a surrogate pair as two
  return Array.from({ length: text.length }, (_, index) => unicodeEscape(text.charCodeAt(index))).join('');
}

/** Builds the escaper for one writer's options. */
export function escaper(options: EscapeOptions): Escaper {
  const { minimal, version11, unencodable, checkCharacters, characterMap, normalizationForm: form } = options;
  const escapesControls = version11 || options.escapeControls;
  // The character class without its brackets.
  const special = (escapesControls ? SPECIAL_XML_11 : NOT_CHAR_XML_10).source.slice(1, -1);
  const mapped = [...(characterMap?.keys() ?? [])].map((char) => `|${codeUnitEscapes(char)}`).join('');
  const extraAlternatives = (unencodable === undefined ? '' : `|${unencodable.source}`) + mapped;
  // One test finds anything to escape, any character XML forbids, and any the encoding lacks.
  const textClass = minimal ? '[&<' + special + ']|]]>' : String.raw`[&<>\r` + special + ']';
  const attributeClass = minimal ? '[&<"' + special + ']' : String.raw`[&<"\t\n\r` + special + ']';
  const textNeedsEscaping = new RegExp(textClass + extraAlternatives);
  const valueNeedsEscaping = new RegExp(attributeClass + extraAlternatives);
  /** A character markup does not need escaped: as it is, refused, or a reference for a control or what the encoding lacks. */
  const escapeCharacter = (char: string, code: number): string => {
    if (!isChar(code, version11)) {
      if (checkCharacters) {
        throw ErrorFactory.create(
          WriterError,
          ErrorCode.WRITE_CHARACTER,
          `${codePointLabel(code)} is not allowed in XML`
        );
      }
      return char;
    }
    if ((escapesControls && isControlOrLineEnd(code)) || (unencodable?.test(char) ?? false)) return `&#${code};`;
    return char;
  };
  /** A character of text escaped: `&` and `<`, `>` after `]]`, and in round-trip mode any `>` and CR. */
  const escapeInText = (char: string, code: number, text: string, index: number): string => {
    if (code === AMPERSAND) return '&amp;';
    if (code === LESS_THAN) return '&lt;';
    if (code === GREATER_THAN && (!minimal || text.slice(index - CDATA_BRACKETS_LENGTH, index) === ']]')) return '&gt;';
    if (code === CARRIAGE_RETURN && !minimal) return `&#${code};`;
    return escapeCharacter(char, code);
  };
  /** A character of an attribute value escaped: `&`, `<` and `"`, and in round-trip mode tab, LF and CR. */
  const escapeInValue = (char: string, code: number): string => {
    if (code === AMPERSAND) return '&amp;';
    if (code === LESS_THAN) return '&lt;';
    if (code === DOUBLE_QUOTE) return '&quot;';
    if (!minimal && (code === TAB || code === LINE_FEED || code === CARRIAGE_RETURN)) return `&#${code};`;
    return escapeCharacter(char, code);
  };
  // Without a character map, text is normalized whole before the test that finds anything to escape.
  const mapsCharacters = characterMap !== undefined && characterMap.size > 0;
  const formBetweenMapped = mapsCharacters ? form : undefined;
  const formForWholeText = mapsCharacters ? undefined : form;
  return {
    options,
    text: (text) => {
      const normalized = formForWholeText === undefined ? text : text.normalize(formForWholeText);
      return formBetweenMapped !== undefined || textNeedsEscaping.test(normalized)
        ? mapCharacters(normalized, characterMap, escapeInText, formBetweenMapped)
        : normalized;
    },
    attribute: (value) => {
      const normalized = formForWholeText === undefined ? value : value.normalize(formForWholeText);
      return formBetweenMapped !== undefined || valueNeedsEscaping.test(normalized)
        ? mapCharacters(normalized, characterMap, escapeInValue, formBetweenMapped)
        : normalized;
    },
  };
}

/** Writes a character the character map does not map, given its code point, the text, and its offset there. */
export type CharacterWriter = (char: string, code: number, text: string, index: number) => string;

/**
 * Writes each character as the character map maps it, else as `other` writes it (unchanged by default);
 * a surrogate pair counts as one character. XSLT's character maps, for an output method that writes its own text.
 * With a normalization form, the text between mapped characters is normalized before `other` writes it.
 *
 * @example
 * mapCharacters('a-b', new Map([['-', '&#x2D;']])); // 'a&#x2D;b'
 */
export function mapCharacters(
  text: string,
  characterMap: ReadonlyMap<string, string> | undefined,
  other?: CharacterWriter,
  normalizationForm?: NormalizationForm
): string {
  if (normalizationForm !== undefined) return normalizeAndMap(text, characterMap, other, normalizationForm);
  if (other === undefined && (characterMap === undefined || characterMap.size === 0)) return text;
  let written = '';
  for (let i = 0; i < text.length; i++) {
    const code = text.codePointAt(i) as number;
    const char = code >= SUPPLEMENTARY_FIRST ? text.slice(i, i + SURROGATE_PAIR_LENGTH) : (text[i] as string);
    const mapped = characterMap?.get(char);
    if (mapped === undefined) written += other === undefined ? char : other(char, code, text, i);
    else written += mapped;
    i += char.length - 1;
  }
  return written;
}

/** `mapCharacters` with a normalization form: what the map replaces is left out of normalizing, and what normalizing makes is not mapped. */
function normalizeAndMap(
  text: string,
  characterMap: ReadonlyMap<string, string> | undefined,
  other: CharacterWriter | undefined,
  form: NormalizationForm
): string {
  let written = '';
  let run = '';
  for (const char of text) {
    const mapped = characterMap?.get(char);
    if (mapped === undefined) {
      run += char;
      continue;
    }
    written += mapCharacters(run.normalize(form), undefined, other) + mapped;
    run = '';
  }
  return written + mapCharacters(run.normalize(form), undefined, other);
}

/** What is wrong with text written where no reference can stand, if it holds a character the encoding lacks. */
export function encodingProblem(text: string, unencodable: RegExp | undefined, context: string): string | undefined {
  const found = unencodable?.exec(text);
  if (!found) return undefined;
  return `${codePointLabel(text.codePointAt(found.index) as number)} cannot be written in ${context} in this encoding`;
}

/** What is wrong with text written where no reference can stand, if it holds a character the XML version does not allow there. */
export function characterProblem(text: string, version11: boolean, context: string): string | undefined {
  if (!(version11 ? SPECIAL_XML_11 : NOT_CHAR_XML_10).test(text)) return undefined;
  for (let i = 0; i < text.length; i++) {
    const code = text.codePointAt(i) as number;
    if (code >= SUPPLEMENTARY_FIRST) i++;
    if (!allowedLiterally(code, version11)) return `${codePointLabel(code)} is not allowed in ${context}`;
  }
  return undefined;
}

/** Throws when markup that cannot hold references holds a character XML or the encoding does not allow. */
export function checkLiteral(text: string, options: EscapeOptions, context: string): void {
  const problem = encodingProblem(text, options.unencodable, context);
  if (problem !== undefined) throw ErrorFactory.create(WriterError, ErrorCode.WRITE_ENCODING, problem);
  const refused = options.checkCharacters ? characterProblem(text, options.version11, context) : undefined;
  if (refused !== undefined) throw ErrorFactory.create(WriterError, ErrorCode.WRITE_CHARACTER, refused);
}

/** A literal in whichever quotes it does not hold, as a DOCTYPE's identifiers are written. */
export function quotedLiteral(literal: string): string {
  return literal.includes('"') ? `'${literal}'` : `"${literal}"`;
}

/** An XML declaration, with `standalone` when it is given. */
export function xmlDeclaration(version: string, encoding: string, standalone: boolean | undefined): string {
  const yesOrNo = standalone ? 'yes' : 'no';
  const standaloneDeclaration = standalone === undefined ? '' : ` standalone="${yesOrNo}"`;
  return `<?xml version="${version}" encoding="${encoding}"${standaloneDeclaration}?>`;
}

/** A DOCTYPE declaration: a name, an external identifier if there is a system or public id, and an internal subset if given. */
export function doctypeDeclaration(
  name: string,
  publicId: string | null | undefined,
  systemId: string | null | undefined,
  internalSubset?: string | null
): string {
  let declaration = `<!DOCTYPE ${name}`;
  if (publicId) declaration += ` PUBLIC ${quotedLiteral(publicId)} ${quotedLiteral(systemId ?? '')}`;
  else if (systemId) declaration += ` SYSTEM ${quotedLiteral(systemId)}`;
  if (internalSubset) declaration += ` [${internalSubset}]`;
  return `${declaration}>`;
}

/** Text as CDATA sections, split around `]]>`. */
export function cdataSections(text: string): string {
  return `<![CDATA[${text.replaceAll(']]>', ']]]]><![CDATA[>')}]]>`;
}

/** Text as CDATA sections, with the characters an encoding lacks as references between them. */
export function cdataSectionsAround(text: string, unencodable: RegExp): string {
  let written = '';
  let run = '';
  for (const char of text) {
    if (!unencodable.test(char)) {
      run += char;
      continue;
    }
    if (run !== '') written += cdataSections(run);
    written += `&#${char.codePointAt(0) as number};`;
    run = '';
  }
  return run === '' ? written : written + cdataSections(run);
}
