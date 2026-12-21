import { XdmError, type XdmValue, XS_NAMESPACE } from '@exemplarjs/xdm';
import { SingletonSequence } from '@exemplarjs/xdm/internal';
import { ErrorFactory } from '@exemplarjs/xml/internal';
import { XPathErrorCode, XPathException } from '@/api/xpath-exception';
import type { Expression } from '@/expressions/expression';
import { type Cast, CastAs } from '@/expressions/types/cast-as';
import { CastableAs } from '@/expressions/types/castable-as';
import { Literal } from '@/expressions/values/literal';
import { castOptions, type CastTarget, castValue, constructorCast, constructorTarget } from '@/runtime/casts';
import { resolveElementName } from '@/static/name-resolution';
import type { CastSyntax, ExpressionSyntax, SingleTypeSyntax } from '@/syntax/syntax-tree';
import type { StaticType } from '@/types/static-type';
import type { BuildContext } from './build-context.ts';
import { build } from './builder.ts';

/** The types a cast cannot target, as no value is of them alone. */
const ABSTRACT_TARGETS: ReadonlySet<string> = new Set(['anyAtomicType', 'NOTATION', 'anySimpleType']);

/** The target of a cast; XPST0080 for an abstract type, XPST0051 for an unknown one. */
function castTarget(type: SingleTypeSyntax, context: BuildContext): CastTarget {
  const { staticContext } = context;
  const { namespaceURI, localName } = resolveElementName(type.name, staticContext);
  if (namespaceURI === XS_NAMESPACE && ABSTRACT_TARGETS.has(localName))
    return staticContext.fail(
      XPathErrorCode.CAST_TO_ABSTRACT_TYPE,
      `Nothing can be cast to the abstract type xs:${localName}`,
      type
    );
  const target = namespaceURI === XS_NAMESPACE ? constructorTarget(localName) : undefined;
  return (
    target ??
    staticContext.fail(XPathErrorCode.UNKNOWN_TYPE, `${type.name.localName} is not a known atomic type`, type.name)
  );
}

/** What is known of a cast's result: one value of the target type, or none where empty is allowed; any atomic values for a union or a list. */
function castType(target: CastTarget, allowsEmpty: boolean): StaticType {
  if (typeof target === 'string' || 'listOf' in target) return { items: 'atomic', cardinality: 'many' };
  return { items: 'atomic', cardinality: allowsEmpty ? 'optional' : 'one', atomicType: target };
}

/** A cast of an operand; of a literal, cast once here, unless that fails, when the error is raised on evaluation. */
function castOf(operand: Expression, cast: Cast, type: StaticType): Expression {
  if (operand instanceof Literal) {
    try {
      const value = cast(new SingletonSequence(operand.value));
      const only = value.at(0);
      if (value.length === 1 && only !== undefined) return new Literal(only as Literal['value']);
    } catch (error) {
      ErrorFactory.expect(error, XdmError, XPathException);
    }
  }
  return new CastAs(operand, cast, type);
}

/** Builds `a cast as T` and `a castable as T`. */
export function buildCast(syntax: CastSyntax, context: BuildContext): Expression {
  const operand = build(syntax.operand, context);
  const target = castTarget(syntax.type, context);
  const options = castOptions(context.staticContext.evaluationContext);
  const { allowsEmpty } = syntax.type;
  const cast = (value: XdmValue): XdmValue => castValue(value, target, options, allowsEmpty);
  if (syntax.kind === 'castable-as') return new CastableAs(operand, cast);
  return castOf(operand, cast, castType(target, allowsEmpty));
}

/** Builds a call of a constructor function, `xs:integer($a)`, as the cast `$a cast as xs:integer?`. */
export function buildConstructorCall(
  target: CastTarget,
  argument: ExpressionSyntax,
  context: BuildContext
): Expression {
  const cast = constructorCast(target, castOptions(context.staticContext.evaluationContext));
  return castOf(build(argument, context), cast, castType(target, true));
}
