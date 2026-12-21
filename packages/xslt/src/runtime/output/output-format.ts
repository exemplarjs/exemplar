import type { XdmValue } from '@exemplarjs/xdm';
import { trimWhitespace } from '@exemplarjs/xml/internal';
import type { ParameterValue } from '@exemplarjs/xpath/internal';
import { isYes } from '@/stylesheet/syntax';
import { BOOLEAN_ATTRIBUTES } from '@/stylesheet/vocabulary';

/** What an `xsl:output` attribute gives a parameter: its text, or the element names it lists as `{uri}local`. */
export type OutputAttributeValue = string | readonly string[];

/** A character map: the maps it includes, and the string it writes for each character. */
export interface CharacterMap {
  readonly uses: readonly string[];
  readonly characters: ReadonlyMap<string, string>;
}

/**
 * An output definition's serialization parameters by attribute name: element names as `{uri}local`, and under
 * `use-character-maps` the keys of the character maps it names, or the characters they map once `withCharacterMap`
 * has found them.
 */
export type OutputFormat = ReadonlyMap<string, ParameterValue>;

/** The serialization parameters whose values are taken as written, as white space counts in them. */
export const VERBATIM_PARAMETERS: ReadonlySet<string> = new Set(['item-separator', 'doctype-public', 'doctype-system']);

/** The parameter, of no attribute, by which an XHTML result is written by the XML method when the definition names none, as with XSLT 1.0 behavior. */
export const XHTML_AS_XML = '#xhtml-as-xml';

/** The value a parameter's text gives it, as an `xsl:output` attribute writes it; undefined for none, such as `omit` for `standalone`. */
function parseParameter(name: string, text: string): string | boolean | undefined {
  if (BOOLEAN_ATTRIBUTES.has(name)) return isYes(text);
  // A zero-length identifier is none: it takes away one an earlier declaration gave.
  if (VERBATIM_PARAMETERS.has(name)) return text === '' && name !== 'item-separator' ? undefined : text;
  const trimmed = trimWhitespace(text);
  if (name !== 'standalone') return trimmed;
  return trimmed === 'omit' ? undefined : isYes(trimmed);
}

/** Sets an output parameter, text as an attribute writes it, or takes it away for none; names and mapped characters add to those it has. */
export function setOutputParameter(output: Map<string, ParameterValue>, name: string, value: ParameterValue): void {
  const parsed = typeof value === 'string' ? parseParameter(name, value) : value;
  const previous = output.get(name);
  if (parsed === undefined) output.delete(name);
  else if (Array.isArray(parsed) && Array.isArray(previous)) output.set(name, [...previous, ...parsed]);
  else if (parsed instanceof Map && previous instanceof Map) output.set(name, new Map([...previous, ...parsed]));
  else output.set(name, parsed);
}

/** What `item-separator` says for no separator, taking away one an earlier definition gave. */
const NO_SEPARATOR = '#absent';

/** Sets an output parameter an `xsl:output` or `xsl:result-document` attribute gives, `#absent` taking away a separator. */
export function setOutputAttribute(
  output: Map<string, ParameterValue>,
  name: string,
  value: OutputAttributeValue
): void {
  setOutputParameter(output, name, name === 'item-separator' && value === NO_SEPARATOR ? undefined : value);
}

/** An output definition with the parameters given to a run set, undefined taking one away, its own characters mapped first. */
export function applyOutputChanges(
  output: OutputFormat | undefined,
  changes: OutputFormat | undefined
): OutputFormat | undefined {
  if (changes === undefined) return output;
  const changed = new Map(output);
  for (const [name, value] of changes) setOutputParameter(changed, name, value);
  return changed;
}

/** Adds to `characterMap` what a character map and the maps it includes give, the including map's own entries last. */
function addCharacters(key: string, maps: ReadonlyMap<string, CharacterMap>, characterMap: Map<string, string>): void {
  const map = maps.get(key);
  if (map === undefined) return;
  for (const used of map.uses) addCharacters(used, maps, characterMap);
  for (const [character, text] of map.characters) characterMap.set(character, text);
}

/** An output definition with the characters its character maps map in place of their keys, among the maps of the package it is in. */
export function withCharacterMap(
  format: OutputFormat | undefined,
  maps: ReadonlyMap<string, CharacterMap>
): OutputFormat | undefined {
  const keys = format?.get('use-character-maps');
  if (!Array.isArray(keys)) return format;
  const characterMap = new Map<string, string>();
  for (const key of keys) addCharacters(key, maps, characterMap);
  return new Map(format).set('use-character-maps', characterMap);
}

/** Whether a result is made into a tree before it is serialized: as its output definition says, else for every method but JSON and adaptive. */
export function buildsTree(format: OutputFormat | undefined): boolean {
  const method = format?.get('method');
  return (format?.get('build-tree') as boolean | undefined) ?? (method !== 'json' && method !== 'adaptive');
}

/** Whether a result must be kept as a sequence until the run ends: no tree is built from it, or its items are separated. */
export function usesSequenceOutput(format: OutputFormat | undefined): boolean {
  return !buildsTree(format) || format?.has('item-separator') === true;
}

/** A final result of a run: what was constructed for a URI, and the output definition it is serialized by. */
export interface FinalResult {
  readonly uri: string;
  readonly value: XdmValue;
  readonly format: OutputFormat | undefined;
}
