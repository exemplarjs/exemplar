import { XPathErrorCode, xdmError } from '@/errors';
import { inIntegerRange } from '@/numeric/integer';
import { acceptsText, applyWhitespace, whitespaceOf } from '@/text/string-values';
import type { AtomicType } from '@/types/built-in-types';
import { primitiveContentOf } from './primitive-content.ts';

/** Content of the wrong kind for a type, or a type no value can have: XPTY0004. */
function typeMismatch(type: AtomicType, reason: string): never {
  return xdmError(XPathErrorCode.TYPE_MISMATCH, `A value of type ${type.toString()} cannot be ${reason}`);
}

/** A value the type cannot hold: FORG0001. */
function notInType(type: AtomicType, content: unknown): never {
  return xdmError(XPathErrorCode.INVALID_VALUE_FOR_CAST, `${String(content)} is not a valid ${type.toString()}`);
}

/**
 * Checks that content is a value of a type: of the kind its primitive holds, in range for an
 * integer type, and for text, already in its whitespace form and accepted by its rules. Raises
 * XPTY0004 for the wrong kind or an abstract type, and FORG0001 for a value outside the type.
 */
export function checkContent(type: AtomicType, content: unknown): void {
  if (type.abstract) typeMismatch(type, 'made, as the type is abstract');
  if (!primitiveContentOf(type).accepts(content, type))
    typeMismatch(type, `made from ${typeof content} content ${String(content)}`);
  if (typeof content === 'bigint') {
    if (!inIntegerRange(content, type)) notInType(type, content);
  } else if (typeof content === 'string') {
    const whitespaceHandled = applyWhitespace(content, whitespaceOf(type)) === content;
    if (!whitespaceHandled || !acceptsText(type, content)) notInType(type, JSON.stringify(content));
  }
}
