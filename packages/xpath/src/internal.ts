/** The parser, compiler and run time, for the packages that build on this one; not part of the public API. */
export { deepCopy, valueFromJS } from './api/variable-binding.ts';
export { logTrace } from './api/console-listener.ts';
export { failArgument, isItem } from './api/input-checks.ts';
export { functionLibrary } from './api/xpath-compiler.ts';
export { dynamicError, type ErrorLocator, locateRejection, type TextSpan } from './api/xpath-exception.ts';
export { testsKindOnly, declaredTypeCheck, fits as fitsDeclaredType } from './build/argument-conversion.ts';
export { buildExpression } from './build/builder.ts';
export { firstItemOf } from './build/build-operators.ts';
export { isCondition, isLastCall, literalPosition } from './build/build-steps.ts';
export type { VariableScope } from './build/build-context.ts';
export {
  type Binding,
  DelegatingExpression,
  Expression,
  type ItemSink,
  SingleOperandExpression,
} from './expressions/expression.ts';
export { IfExpression } from './expressions/control/if-expression.ts';
export { LetExpression } from './expressions/control/let-expression.ts';
export { type Collation, codepointCollation } from './functions/collations/collation.ts';
export { COLLATIONS } from './functions/collations/resolve-collation.ts';
export { numberOf } from './functions/core/numbers.ts';
export { builderOf, fragmentDocument, readingAs, suppliedDocument } from './functions/documents/documents.ts';
export { stringValueOf } from './runtime/plain-values.ts';
export { anyURIResult, characterCount, integerResult, qNameResult, stringResult } from './functions/core/values.ts';
export {
  type DecimalFormat,
  findDecimalFormatFault,
  DEFAULT_DECIMAL_FORMAT,
  isDecimalFormatValue,
} from './functions/formatting/number-picture.ts';
export { OPTIONAL_DIGIT } from './functions/formatting/digit-pattern.ts';
export { formatInteger, parsePrimaryToken, type PrimaryToken } from './functions/formatting/integer-format.ts';
export { PositionalPredicate } from './expressions/navigation/predicate.ts';
export {
  convertArgument,
  describeCount,
  describeItem,
  describeNodeKind,
  typeMismatchMessage,
} from './functions/function-conversion.ts';
export { booleanOption, optionValue } from './functions/options.ts';
export {
  CALL_CACHE_CAPACITY,
  type CallBody,
  type FocusFreeFunction,
  type FunctionDefinition,
  type FunctionImplementation,
  FunctionLibrary,
  isAsync,
  asynchronous,
} from './functions/function-library.ts';
export {
  defineFocusFunction,
  defineFunction,
  definePreparedFocusFunction,
  definePreparedFunction,
  sequenceTypeOf,
  withContextOverload,
} from './functions/signatures.ts';
export { atomize, atomizeItem } from './runtime/atomization.ts';
export { firstAtomic } from './runtime/compatibility.ts';
export { compareSortKeys, isNaNValue, strictlyEqual } from './runtime/atomic-equality.ts';
export {
  addToBucket,
  AtomicKeyIndex,
  type CollatedKeyFunction,
  containsNumber,
  createCollatedKeyFunction,
  createIndexKeyFunction,
  type IndexKeyFunction,
  keysEqual,
} from './runtime/index-keys.ts';
export { hasNamedFunction } from './runtime/named-functions.ts';
export { booleanResult, effectiveBooleanValue } from './runtime/boolean-value.ts';
export { numericResult, predicateMatches } from './runtime/predicate-values.ts';
export {
  type CallContext,
  DynamicContext,
  type Environment,
  READS_FOCUS,
  READS_ITEM,
  READS_NOTHING,
  READS_POSITION_OR_SIZE,
  READS_ROOT,
  READS_SIZE,
} from './runtime/dynamic-context.ts';
export { type StaticType, StaticTypes, typeOfSequenceType } from './types/static-type.ts';
export { compileNodeTest, type StepTest } from './runtime/node-tests.ts';
export { callFunction } from './runtime/function-items.ts';
export { flatten } from './functions/arrays/array-functions.ts';
export { after, ASYNC, attempt, mapIndexes, SYNCHRONOUS, type Awaitable } from './runtime/awaitable.ts';
export { toAwaitable, failFromHost, failNotAwaited, ResourcePool } from './runtime/resources.ts';
export { readTemporalOptions } from './runtime/temporal.ts';
export { MarkupWriter, XHTML_NAMESPACE } from './serialization/markup-writer.ts';
export { serialized } from './serialization/serialize.ts';
export {
  DISABLE_ESCAPING,
  ENABLE_ESCAPING,
  type ParameterValue,
  applyParameterDefaults,
  clarkNameOf,
  parametersOfElement,
  parametersOfMap,
  isParametersElement,
  type SerializationParameters,
  serializationParameters,
} from './serialization/serialization-parameters.ts';
export { checkEncoding, toSerializationError, writerFor } from './serialization/xml-output.ts';
export { CompilerState } from './static/compiler-state.ts';
export { type ItemMatcher, type ItemShape, type SequenceTypeMatcher, SequenceTypes } from './static/matchers.ts';
export { isSubtype } from './static/subtyping.ts';
export {
  DEFAULT_NAMESPACES,
  ERROR_NAMESPACE,
  EvaluationContext,
  expandedKey,
  FN_NAMESPACE,
  intlSupports,
  type MissingCallCompiler,
  StaticContext,
  type StaticContextOptions,
} from './static/static-context.ts';
export { resolveElementName, type ResolvedName, splitEQName, toExpandedKey } from './static/name-resolution.ts';
export { errorCodeOf, errorNameOf } from './api/error-codes.ts';
export { isStackOverflow, positionOf, spanOf, stackOverflowError } from './api/xpath-exception.ts';
export { isSchemaTypeName, sequenceTypeFromText } from './static/type-resolution.ts';
export { findCommentEnd } from './syntax/lexer.ts';
export { parseXPath } from './syntax/parser.ts';
export type * from './syntax/syntax-tree.ts';
export { visitSyntax } from './syntax/syntax-walk.ts';
export type { StringComparer } from './runtime/general-comparison.ts';
