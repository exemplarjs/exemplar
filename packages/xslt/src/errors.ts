import { XdmError, type XdmValue } from '@exemplarjs/xdm';
import type { Location } from '@exemplarjs/xml';
import { collapseWhitespace, ErrorFactory } from '@exemplarjs/xml/internal';
import {
  type Converters,
  ExemplarErrorCode as XPathExemplarErrorCode,
  type TextPosition,
  XPathException,
} from '@exemplarjs/xpath';
import {
  attempt,
  convertArgument,
  dynamicError,
  isStackOverflow,
  positionOf,
  spanOf,
  type SequenceTypeMatcher,
  valueFromJS,
  stackOverflowError,
  toSerializationError,
} from '@exemplarjs/xpath/internal';
import type { ModuleReader } from '@/stylesheet/loader';

export { dynamicError } from '@exemplarjs/xpath/internal';

/**
 * An error raised compiling or running a stylesheet: a standard code such as `XTSE0010`, its
 * description, and for a static error where in the stylesheet it was found.
 *
 * @example
 * try { new XsltCompiler().compile(stylesheet); } catch (error) {
 *   if (error instanceof XsltException) console.log(error.code, error.location?.line, error.attribute);
 * } // XPST0003 12 select
 */
// eslint-disable-next-line unicorn/custom-error-definition -- named as XPathException is, Java style
export class XsltException extends XPathException {
  /** Where in the stylesheet the error is: in an attribute's value when that can be found, else where its element starts. */
  override readonly location: Location | undefined;
  /** The name of the attribute the error was found in, when it was found in one. */
  readonly attribute: string | undefined;
  /** Where in the attribute's value the error was found; in its expression for a text value template. */
  readonly valuePosition: TextPosition | undefined;

  constructor(
    code: string,
    description: string,
    location?: Location,
    attribute?: string,
    valuePosition?: TextPosition,
    value?: XdmValue,
    cause?: unknown
  ) {
    super(code, description, undefined, undefined, value, cause);
    this.name = 'XsltException';
    this.location = location;
    this.attribute = attribute === TEXT_CONTENT ? undefined : attribute;
    this.valuePosition = valuePosition;
    if (location === undefined) return;
    const moduleSuffix = location.systemId === undefined ? '' : ` of ${location.systemId}`;
    const attributeSuffix =
      this.attribute === undefined ? '' : `, ${describePosition(valuePosition)} the ${this.attribute} attribute`;
    this.message += ` at line ${location.line}, column ${location.column}${moduleSuffix}${attributeSuffix}`;
  }
}

/** Where in an attribute's value an error is: `at character 50 of`, or `in` when that is not known. */
function describePosition(position: TextPosition | undefined): string {
  if (position === undefined) return 'in';
  return position.line === 1
    ? `at character ${position.column} of`
    : `at line ${position.line}, column ${position.column} of`;
}

/** The attribute name a text value template's expressions are compiled under, which no attribute can have. */
export const TEXT_CONTENT = '#text';

/** How much of an expression an error message quotes, up to where the error is. */
const QUOTED_TEXT_LENGTH = 24;

/** An error's description with the text of the expression it is near: `… near "…in (1, 2, 3) return $x +"`. */
export function describeAt(description: string, text: string, end: number): string {
  const before = collapseWhitespace(text.slice(0, end));
  const near = before.length > QUOTED_TEXT_LENGTH ? `…${before.slice(-QUOTED_TEXT_LENGTH)}` : before;
  return `${description} near "${near}"`;
}

/** The codes of the errors that are exemplar's own, not the XSLT specification's: XPath's, and these. */
export const ExemplarErrorCode = {
  ...XPathExemplarErrorCode,
  /** External functions are missing, given but not declared, or not functions. */
  EXTERNAL_FUNCTIONS_NOT_BOUND: 'EXTERNAL_FUNCTIONS_NOT_BOUND',
  /** A run wrote secondary results and was given no `resultDocumentHandler` to take them. */
  RESULT_DOCUMENTS_DROPPED: 'RESULT_DOCUMENTS_DROPPED',
  /** A run or a compiler was given parameters by names the stylesheet does not declare for it. */
  PARAMETERS_NOT_DECLARED: 'PARAMETERS_NOT_DECLARED',
  /** A promise arrived where the value is needed at once. */
  PROMISE_NOT_AWAITED: 'PROMISE_NOT_AWAITED',
} as const;

/**
 * Runs a step, giving a listener the error that ends it, raised at once or by the promise the step
 * gives, as the XsltException then raised; errors that carry no code are not the stylesheet's to hear
 * of, and a writer's error for a character the encoding lacks is SERE0008.
 */
export function runReportingErrors<Result>(
  listener: { error?(error: XsltException): void },
  step: () => Result
): Result {
  const fail = (error: unknown): never => {
    // A listener's own error goes to the caller as thrown, a full stack named; a nested run's to the run that started it.
    if (error instanceof ListenerError)
      throw isStackOverflow(error.thrown) ? toXsltException(error.thrown) : error.thrown;
    const raised = toXsltException(toSerializationError(error));
    if (raised instanceof XsltException) listener.error?.(raised);
    throw raised;
  };
  return attempt<Result, Result>(step, (result) => result, fail) as Result;
}

/**
 * The engine's error for a full call stack, named STACK_OVERFLOW where it was first seen in the stylesheet; no catch
 * takes it, as it is not an error of the stylesheet, until the run ends with the exception it carries.
 */
class StackOverflowError extends Error {
  override name = 'StackOverflowError';
  readonly exception: XPathException;

  constructor(exception: XPathException) {
    super(exception.message);
    this.exception = exception;
  }
}

/**
 * An error of XPath or XDM, or a full call stack, as the XsltException the stylesheet's caller and listener are given; any
 * other as it is. One of post-processing loses its mark, so a run that started this one catches it as any other.
 */
function toXsltException(error: unknown): unknown {
  if (error instanceof StackOverflowError) return toXsltException(error.exception);
  if (isStackOverflow(error)) return toXsltException(stackOverflowError());
  if (error instanceof XdmError) return createXsltException(error.code, error.description, undefined, undefined, error);
  if (!(error instanceof XPathException)) return error;
  const isPostProcessing = error.cause instanceof PostProcessingError;
  if (error instanceof XsltException && !isPostProcessing) return error;
  const { code, description, value } = error;
  const xsltException = error instanceof XsltException ? error : undefined;
  const cause = isPostProcessing ? undefined : error.cause;
  const { location, attribute, valuePosition } = xsltException ?? {};
  return ErrorFactory.create(XsltException, code, description, location, attribute, valuePosition, value, cause);
}

/**
 * The codes of errors that are the run's, not the stylesheet's, whichever run raised them: a wait, a full call stack.
 * A stylesheet's own `fn:error` with one of these codes in the err namespace is not caught either.
 */
const RUN_ERROR_CODES: ReadonlySet<string> = new Set([
  ExemplarErrorCode.PROMISE_NOT_AWAITED,
  ExemplarErrorCode.STACK_OVERFLOW,
]);

/** The cause that marks a serialization error of post-processing a final result (§2.3.6); a cause, as locating keeps it. */
class PostProcessingError extends Error {
  override name = 'PostProcessingError';

  constructor() {
    super('Raised in post-processing the final result');
  }
}

/** Raises a serialization error for what a final result cannot hold, as post-processing would; no `xsl:try` catches it. */
export function failPostProcessing(code: string, message: string): never {
  return dynamicError(code, message, undefined, ErrorFactory.create(PostProcessingError));
}

/**
 * Whether an error is one a stylesheet handles, in xsl:try or as no match in a pattern: a dynamic error of XPath or
 * XDM, neither the run's nor one of post-processing a final result.
 */
export function isCatchableError(error: unknown): error is XPathException | XdmError {
  return (
    (error instanceof XPathException || error instanceof XdmError) &&
    !RUN_ERROR_CODES.has(error.code) &&
    !(error.cause instanceof PostProcessingError)
  );
}

/** What the code of a static error starts with: XSLT's, and XPath's and XQuery's static ones. */
const STATIC_ERROR_PREFIXES = ['XTSE', 'XPST', 'XQST'] as const;

/** Whether an error code is that of a static error. */
export function isStaticErrorCode(code: string): boolean {
  return STATIC_ERROR_PREFIXES.some((prefix) => code.startsWith(prefix));
}

/** Whether an error is a dynamic error of XPath or XDM, which compiling may find before the code runs. */
export function isDynamicError(error: unknown): boolean {
  return isCatchableError(error) && !isStaticErrorCode(error.code);
}

/** The codes of a stylesheet that depends on itself: a variable or key defined by itself, an accumulator whose value does. */
const CIRCULARITY_CODES: ReadonlySet<string> = new Set(['XTDE0640', 'XTDE3400']);

/**
 * Whether an error is a failure of the value being worked out, which a pattern takes as no match and an assertion as
 * false: one a stylesheet handles, and no circularity, which is the stylesheet's own error.
 */
export function isRecoverableError(error: unknown): error is XPathException | XdmError {
  return isCatchableError(error) && !CIRCULARITY_CODES.has(error.code);
}

/** What a listener threw, carried past every xsl:try and pattern to the run's caller, who is given it as it was thrown. */
class ListenerError extends Error {
  override name = 'ListenerError';
  readonly thrown: unknown;

  constructor(thrown: unknown) {
    super('A listener threw an error');
    this.thrown = thrown;
  }
}

/** Calls a listener, so that what it throws ends the run, not the stylesheet's to catch. */
export function callListener(call: () => void): void {
  try {
    call();
  } catch (error) {
    throw ErrorFactory.create(ListenerError, error);
  }
}

/** An XsltException made, not thrown: a warning to give a listener, or an error to raise later. */
export function createXsltException(
  code: string,
  message: string,
  location?: Location,
  attribute?: string,
  cause?: unknown
): XsltException {
  return ErrorFactory.create(XsltException, code, message, location, attribute, undefined, undefined, cause);
}

/** A location where a stylesheet goes on from an error as the specification says, and what it does there instead. */
export interface Recovery {
  readonly location: Location | undefined;
  /** The attribute the recovering expression is written in; undefined for the element's content. */
  readonly attribute: string | undefined;
  /** What the stylesheet does instead, such as `the pattern does not match the item (XSLT §5.5.4)`. */
  readonly outcome: string;
}

/** A `warningKey` argument for a warning raised as one. */
export const PLAIN_WARNING = false;
/** A `warningKey` argument for an error a stylesheet went on from, whose key leaves out the description. */
export const RECOVERED_ERROR = true;

/** What tells warnings apart, so each is given once: an error's code and location, else code, location and text. */
export function warningKey(
  code: string,
  description: string,
  location: Location | undefined,
  attribute: string | undefined,
  isRecoveredError: boolean
): string {
  if (location === undefined) return `${code}: ${description}`;
  const locationKey = `${code} ${attribute} ${location.systemId}:${location.line}:${location.column}`;
  return isRecoveredError ? locationKey : `${locationKey}: ${description}`;
}

/** The warning for an error a stylesheet went on from: its code, what was done instead, and the error as its cause. */
export function createRecoveryWarning(error: XPathException | XdmError, recovery: Recovery): XsltException {
  const { location, attribute, outcome } = recovery;
  return createXsltException(error.code, `${error.description}, so ${outcome}`, location, attribute, error);
}

/** The error a value gives when it does not fit a type it is converted to. */
const TYPE_MISMATCH = 'XPTY0004';
/** The error for text that cannot be cast to a type, as an untyped value converted to a declared type may be. */
const INVALID_CAST = 'FORG0001';

/** A value converted to a declared type as an argument is, its type error given the code XSLT has for the declaration. */
export function convertToType(
  value: XdmValue,
  type: SequenceTypeMatcher,
  describeRole: () => string,
  code: string
): XdmValue {
  try {
    return convertArgument(value, type, describeRole);
  } catch (error) {
    return failConversion(code, error);
  }
}

/** A JavaScript value given for a parameter, as one of its type; XTTE0590, named by `describeRole`, when the type cannot take it. */
export function parameterFromJS(
  value: unknown,
  type: SequenceTypeMatcher | undefined,
  describeRole: () => string,
  converters: Converters
): XdmValue {
  try {
    return valueFromJS(value, type, describeRole, converters);
  } catch (error) {
    const { description, cause } = ErrorFactory.expect(error, XPathException);
    return dynamicError('XTTE0590', description, undefined, cause);
  }
}

/** How an expanded key in no namespace starts. */
const NO_NAMESPACE = 'Q{}';

/** A name as an error message gives it: an expanded key in no namespace without its `Q{}`, any other as it is. */
export function displayName(name: string): string {
  return name.startsWith(NO_NAMESPACE) ? name.slice(NO_NAMESPACE.length) : name;
}

/** What a parameter is called in a type error. */
export function parameterRole(name: string): string {
  return `The parameter $${displayName(name)}`;
}

/** Raises XTDE0050 for a mandatory stylesheet parameter that was given no value. */
export function failMissingParameter(name: string): never {
  return dynamicError('XTDE0050', `The stylesheet parameter $${displayName(name)} needs a value`);
}

/** Raises an error from a conversion to a declared type again, a type error with the code XSLT has for the declaration. */
export function failConversion(code: string, error: unknown): never {
  // Whichever package raised it, the error is known by its code.
  const raised = error as { readonly code?: unknown; readonly description?: string; readonly message?: string };
  const isTypeError = raised.code === TYPE_MISMATCH || raised.code === INVALID_CAST;
  if (isTypeError) return dynamicError(code, raised.description ?? raised.message ?? '', undefined, error);
  throw error;
}

/**
 * Where an expression is written: the attribute it is written in, its text from `textStart` in the attribute's value,
 * where its element starts, the attribute's value as written, and what reads its module again to find a character.
 */
export interface AttributeExpression {
  readonly location: Location | undefined;
  readonly attribute: string;
  /** The attribute's value as written; undefined for a text value template, whose expressions no attribute holds. */
  readonly attributeValue: string | undefined;
  readonly reader: ModuleReader | undefined;
  readonly text: string;
  readonly textStart: number;
}

/**
 * An error raised at run time, located at `location`, in `attribute` when one is named, unless it has a location
 * already. An engine stack overflow becomes a StackOverflowError located there; another kind of error is left as it is.
 */
export function errorAtLocation(error: unknown, location: Location | undefined, attribute?: string): unknown {
  if (!(error instanceof XPathException || error instanceof XdmError))
    return stackOverflowAt(error, location, attribute);
  if (error instanceof XsltException && error.location !== undefined) return error;
  if (location === undefined) return error;
  const raised = error instanceof XPathException ? error : undefined;
  const { code, description, cause } = error;
  return ErrorFactory.create(XsltException, code, description, location, attribute, undefined, raised?.value, cause);
}

/** The engine's error for a full call stack, first seen here, as a StackOverflowError located here; any other as it is. */
function stackOverflowAt(error: unknown, location: Location | undefined, attribute: string | undefined): unknown {
  if (error instanceof StackOverflowError || !isStackOverflow(error)) return error;
  const located = errorAtLocation(stackOverflowError(), location, attribute) as XPathException;
  return ErrorFactory.create(StackOverflowError, located);
}

/** An error an expression raised, located at the character of its text it was raised at, else as `errorAtLocation` does. */
export function errorInExpression(error: unknown, attributeExpression: AttributeExpression): unknown {
  // An error with a text of its own was located in another expression, as one xsl:evaluate compiles; an XsltException,
  // which has no span, keeps the location it has.
  const { location, attribute } = attributeExpression;
  if (error instanceof XPathException && error.text === undefined && location !== undefined) {
    const span = spanOf(error);
    if (span !== undefined)
      return errorInAttribute(error.code, error.description, attributeExpression, span.start, error.value, error.cause);
  }
  return errorAtLocation(error, location, attribute);
}

/** An error at `offset` in an expression's text, located in its attribute's value and module where they hold it. */
export function errorInAttribute(
  code: string,
  description: string,
  attributeExpression: AttributeExpression,
  offset: number,
  value?: XdmValue,
  cause?: unknown
): XsltException {
  const { location, attribute, attributeValue, reader, text, textStart } = attributeExpression;
  // No attribute holds a text value template's expression, which is located in the expression alone.
  if (attributeValue?.startsWith(text, textStart) !== true) {
    const position = positionOf(text, offset);
    return ErrorFactory.create(XsltException, code, description, location, attribute, position, value, cause);
  }
  const valueIndex = textStart + offset;
  const found =
    location === undefined
      ? undefined
      : reader?.attributeValueLocation(location, attribute, attributeValue, valueIndex);
  const position = positionOf(attributeValue, valueIndex);
  return ErrorFactory.create(XsltException, code, description, found ?? location, attribute, position, value, cause);
}
