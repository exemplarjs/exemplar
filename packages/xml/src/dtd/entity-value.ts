import { ErrorCode } from '@/errors/codes';
import { Char } from '@/util/chars';
import { isXmlName } from '@/util/names/names';
import { decodeCharacterReference } from '@/util/references';
import { type DtdInput, PE_IN_INTERNAL_SUBSET, type FramePosition } from './input.ts';

/**
 * Builds an entity's replacement text from the value in its declaration (§4.5): character references
 * and parameter-entity references are expanded, while general-entity references are kept as they are,
 * to be expanded when the entity is used. Errors are reported at `literal`, which the value was
 * written in; `openEntities` lists the parameter entities being included.
 */
export function expandEntityValue(
  input: DtdInput,
  value: string,
  literal: FramePosition,
  openEntities: string[]
): string {
  let expanded = '';
  let copiedTo = 0;
  for (let start = findNextReference(value, 0); start !== -1; start = findNextReference(value, copiedTo)) {
    // eslint-disable-next-line prefer-code-point -- ASCII is never half a surrogate pair
    const isParameterReference = value.charCodeAt(start) === Char.PERCENT;
    if (isParameterReference && !literal.frame.isExternal) {
      input.fail(ErrorCode.WF_PE_IN_INTERNAL_SUBSET, PE_IN_INTERNAL_SUBSET, literal);
    }
    const semicolon = value.indexOf(';', start);
    if (semicolon === -1) input.fail(ErrorCode.WF_REFERENCE, 'Expected ; to end the reference', literal);
    const body = value.slice(start + 1, semicolon);
    const expansion = isParameterReference
      ? includeParameterEntity(input, body, literal, openEntities)
      : decodeOrBypass(input, body, literal);
    expanded += value.slice(copiedTo, start) + expansion;
    copiedTo = semicolon + 1;
  }
  return expanded + value.slice(copiedTo);
}

/** Includes a parameter entity in an entity value, its replacement text expanded in turn (§4.4.5). */
function includeParameterEntity(input: DtdInput, name: string, literal: FramePosition, openEntities: string[]): string {
  if (!isXmlName(name)) input.fail(ErrorCode.WF_REFERENCE, 'Expected a parameter entity name', literal);
  if (openEntities.includes(name)) {
    input.fail(ErrorCode.WF_RECURSIVE_ENTITY, `The entity %${name}; refers to itself`, literal);
  }
  const replacement = input.resolveParameterEntity(name, literal, 'value');
  if (replacement === undefined) return '';
  input.countExpansion(replacement, true, literal);
  openEntities.push(name);
  const text = expandEntityValue(input, replacement.text, literal, openEntities);
  openEntities.pop();
  return text;
}

/**
 * Handles a reference other than a parameter-entity one, given what lies between its `&` and `;`: a character
 * reference becomes its character, and a general-entity reference is bypassed (§4.4.7), kept once its syntax is checked.
 */
function decodeOrBypass(input: DtdInput, body: string, literal: FramePosition): string {
  if (body.startsWith('#')) {
    const character = decodeCharacterReference(body, input.version11);
    if (character !== undefined) return character;
    input.fail(ErrorCode.WF_CHARACTER_REFERENCE, `&${body}; does not refer to a legal character`, literal);
  }
  if (!isXmlName(body)) input.fail(ErrorCode.WF_REFERENCE, 'Expected a name or # after &', literal);
  return `&${body};`;
}

/** The index of the next `%` or `&` at or after `from`, or -1. */
function findNextReference(value: string, from: number): number {
  const percent = value.indexOf('%', from);
  const ampersand = value.indexOf('&', from);
  if (percent === -1) return ampersand;
  return ampersand === -1 ? percent : Math.min(percent, ampersand);
}
