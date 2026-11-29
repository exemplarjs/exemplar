/** The parser, compiler and run time, for the packages that build on this one; not part of the public API. */
export { itemToJS } from './api/converters.ts';
export { bindValue } from './api/variable-binding.ts';
export { functionLibrary } from './api/xpath-compiler.ts';
export { dynamicError } from './api/xpath-exception.ts';
export { fits as fitsDeclaredType } from './build/argument-conversion.ts';
export { buildExpression, type BuiltExpression } from './build/builder.ts';
export { firstItemOf } from './build/build-operators.ts';
export { isCondition, literalPosition } from './build/build-steps.ts';
export type { VariableScope } from './build/build-context.ts';
export { Expression } from './expressions/expression.ts';
export { type Collation, codepointCollation } from './functions/collations/collation.ts';
export { COLLATIONS } from './functions/collations/resolve-collation.ts';
export { numberOf } from './functions/core/numbers.ts';
export { stringValueOf } from './runtime/plain-values.ts';
export { stringResult } from './functions/core/values.ts';
export {
  type DecimalFormat,
  findDecimalFormatFault,
  DEFAULT_DECIMAL_FORMAT,
  isDecimalFormatValue,
} from './functions/formatting/number-picture.ts';
export { convertArgument } from './functions/function-conversion.ts';
export { optionValue } from './functions/options.ts';
export {
  type CallBody,
  type FocusFreeFunction,
  type FunctionDefinition,
  type FunctionImplementation,
  FunctionLibrary,
  isAsync,
  awaiting,
} from './functions/function-library.ts';
export {
  defineFocusFunction,
  defineFunction,
  defineStatefulFocusFunction,
  defineStatefulFunction,
  readSignature,
  sequenceTypeOf,
  type Signature,
} from './functions/signatures.ts';
export { atomize } from './runtime/atomization.ts';
export { booleanResult, effectiveBooleanValue } from './runtime/boolean-value.ts';
export { numericResult, predicateHolds } from './runtime/predicate-values.ts';
export {
  type CallContext,
  DynamicContext,
  type Environment,
  type FocusReads,
  READS_FOCUS,
  READS_ITEM,
  READS_NOTHING,
  READS_PLACE,
  READS_POSITION,
  READS_ROOT,
  READS_SIZE,
} from './runtime/dynamic-context.ts';
export { ANY_ITEMS, type StaticType } from './types/static-type.ts';
export { compileNodeTest, type StepTest } from './runtime/node-tests.ts';
export { callFunction } from './runtime/function-items.ts';
export { after, attempt, mapIndexes, type Awaitable } from './runtime/awaitable.ts';
export { ResourcePool } from './runtime/resources.ts';
export { MarkupWriter } from './serialization/markup-writer.ts';
export { serialized } from './serialization/serialize.ts';
export {
  DISABLE_ESCAPING,
  ENABLE_ESCAPING,
  type ParameterValue,
  applyParameterDefaults,
  type SerializationParameters,
  serializationParameters,
} from './serialization/serialization-parameters.ts';
export { checkXMLVersion, encoderOf, toSerializationError, writerFor } from './serialization/xml-output.ts';
export { CompilerState } from './static/compiler-state.ts';
export type { SequenceTypeMatcher } from './static/matchers.ts';
export { expandedKey, FN_NAMESPACE, type MissingCallCompiler, StaticContext } from './static/static-context.ts';
export { splitEQName } from './static/name-resolution.ts';
export { sequenceTypeFromText } from './static/type-resolution.ts';
export { parseXPath } from './syntax/parser.ts';
export type * from './syntax/syntax-tree.ts';
