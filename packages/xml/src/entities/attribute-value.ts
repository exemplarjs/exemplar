import type { EntityDeclaration } from '@/dtd/declarations';
import type { DeclarationStore } from '@/dtd/store';
import { ErrorCode } from '@/errors/codes';
import { Char } from '@/util/chars';
import { isXmlName } from '@/util/names/names';
import { normalizeLineEnds } from '@/util/normalize';
import { decodeCharacterReference, PREDEFINED_ENTITIES } from '@/util/references';
import type { EntityCounter } from './limits.ts';

/**
 * Why a reference to a general entity finds no declaration (§4.1). `fatal` is undeclared where that is a fatal
 * error (WFC: Entity Declared); `unread` is not declared in what was read, when the declaration may be in what
 * was not; `undeclared` is undeclared in a DTD that was read in full, a validity error (VC: Entity Declared).
 */
type EntityLookupFailure = 'fatal' | 'unread' | 'undeclared';

/** Looks up a general entity in the DTD, and then among the entities the options declare in advance. */
export function lookupGeneralEntity(
  store: DeclarationStore,
  configuredEntities: ReadonlyMap<string, string>,
  name: string
): EntityDeclaration | EntityLookupFailure {
  const entity = store.generalEntity(name);
  if (entity) return entity;
  const value = configuredEntities.get(name);
  if (value !== undefined) return { name, isParameterEntity: false, value, declaredExternally: false };
  if (store.undeclaredEntityIsFatal) return 'fatal';
  return store.hasUnreadDeclarations ? 'unread' : 'undeclared';
}

/** What expanding an attribute value needs from the reader. */
export interface ExpansionContext {
  readonly store: DeclarationStore;
  /** Entities the options declare in advance, by name, with their replacement text. */
  readonly configuredEntities: ReadonlyMap<string, string>;
  readonly counter: EntityCounter;
  readonly version11: boolean;
  readonly namespaceAware: boolean;

  /** Throws a fatal error. */
  fail(code: ErrorCode, message: string): never;

  /** Reports a recoverable error. */
  error(code: ErrorCode, message: string): void;
}

/** Whether a code unit is one of the whitespace characters attribute-value normalization turns into a space. */
function isNormalizedWhitespace(char: number): boolean {
  return char === Char.TAB || char === Char.LINE_FEED || char === Char.CARRIAGE_RETURN;
}

/**
 * Normalizes a value as §3.3.3 says for CDATA: each whitespace character becomes a space, and
 * references are expanded, recursively for entities. `openEntities` lists the entities being
 * expanded, so that one referring to itself is caught.
 */
function normalizeValue(text: string, context: ExpansionContext, openEntities: string[]): string {
  let normalized = '';
  let copiedTo = 0;
  let pos = 0;
  while (pos < text.length) {
    // eslint-disable-next-line prefer-code-point -- ASCII is never half a surrogate pair
    const char = text.charCodeAt(pos);
    if (char === Char.AMPERSAND) {
      const semicolon = text.indexOf(';', pos);
      if (semicolon === -1) context.fail(ErrorCode.WF_REFERENCE, 'Expected ; to end the reference');
      normalized += text.slice(copiedTo, pos) + expandReference(text.slice(pos + 1, semicolon), context, openEntities);
      copiedTo = semicolon + 1;
      pos = copiedTo;
      continue;
    }
    if (isNormalizedWhitespace(char)) {
      normalized += `${text.slice(copiedTo, pos)} `;
      copiedTo = pos + 1;
    } else if (char === Char.LESS_THAN) {
      context.fail(
        ErrorCode.WF_LT_IN_ATTRIBUTE,
        '< is not allowed in an attribute value, nor in entities it refers to'
      );
    }
    pos++;
  }
  return copiedTo === 0 ? text : normalized + text.slice(copiedTo);
}

/** Expands one reference in an attribute value, given what lies between its `&` and `;`: `#…`, `#x…` or an entity name. */
function expandReference(body: string, context: ExpansionContext, openEntities: string[]): string {
  if (body.startsWith('#')) {
    const character = decodeCharacterReference(body, context.version11);
    return character ?? context.fail(ErrorCode.WF_CHARACTER_REFERENCE, `&${body}; does not refer to a legal character`);
  }
  if (!isXmlName(body)) context.fail(ErrorCode.WF_REFERENCE, 'Expected a name or # after &');
  const predefined = PREDEFINED_ENTITIES.get(body);
  if (predefined !== undefined) return predefined;
  if (context.namespaceAware && body.includes(':')) {
    context.fail(ErrorCode.NS_COLON, 'An entity name must not contain a colon');
  }
  const found = lookupGeneralEntity(context.store, context.configuredEntities, body);
  if (typeof found === 'string') return handleEntityLookupFailure(body, found, context);
  return expandEntity(found, context, openEntities);
}

/** Handles a reference to an entity that can't be used here: a fatal error, or reported and expanded to nothing. */
function handleEntityLookupFailure(name: string, failure: EntityLookupFailure, context: ExpansionContext): string {
  const undeclared = `The entity ${name} is not declared`;
  if (failure === 'fatal') context.fail(ErrorCode.WF_UNDECLARED_ENTITY, undeclared);
  if (failure === 'undeclared') context.error(ErrorCode.VC_ENTITY_DECLARED, undeclared);
  else context.error(ErrorCode.UNREAD_ENTITY_IN_ATTRIBUTE, `The declaration of the entity ${name} has not been read`);
  return '';
}

/** Expands an entity in an attribute value, which must be parsed, internal and not recursive. */
function expandEntity(declaration: EntityDeclaration, context: ExpansionContext, openEntities: string[]): string {
  const { name, value } = declaration;
  if (declaration.notation !== undefined) {
    context.fail(ErrorCode.WF_UNPARSED_ENTITY, `The entity ${name} is unparsed and cannot be referred to`);
  }
  if (value === undefined) {
    context.fail(
      ErrorCode.WF_EXTERNAL_ENTITY_IN_ATTRIBUTE,
      `The external entity ${name} cannot be used in an attribute`
    );
  }
  if (openEntities.includes(name)) context.fail(ErrorCode.WF_RECURSIVE_ENTITY, `The entity ${name} refers to itself`);
  const exceeded = context.counter.countGeneralExpansion(value.length);
  if (exceeded) context.fail(exceeded.code, exceeded.message);
  openEntities.push(name);
  const expanded = normalizeValue(value, context, openEntities);
  openEntities.pop();
  return expanded;
}

/**
 * Normalizes a CDATA attribute value (§3.3.3), expanding its references. Its line ends are normalized
 * first unless `lineEndsNormalized` says that has been done, as for replacement text and DTD text.
 */
export function expandAttributeValue(value: string, context: ExpansionContext, lineEndsNormalized = false): string {
  return normalizeValue(lineEndsNormalized ? value : normalizeLineEnds(value, context.version11), context, []);
}

/** Normalizes a value of a type other than CDATA, such as NMTOKENS (§3.3.3): no spaces at either end, and one between tokens. */
export function normalizeTokens(value: string): string {
  if (!value.includes(' ')) return value;
  return value
    .split(' ')
    .filter((token) => token !== '')
    .join(' ');
}
