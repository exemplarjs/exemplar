import { EMPTY_SEQUENCE, type XdmValue } from '@exemplarjs/xdm';
import type { Location } from '@exemplarjs/xml';
import {
  after,
  type Awaitable,
  convertArgument,
  declaredTypeCheck,
  DelegatingExpression,
  DynamicContext,
  Expression,
  type ItemSink,
  locateRejection,
  READS_FOCUS,
  READS_ITEM,
  READS_NOTHING,
  READS_ROOT,
  type SequenceTypeMatcher,
  SingleOperandExpression,
  type StaticType,
  StaticTypes,
  typeOfSequenceType,
} from '@exemplarjs/xpath/internal';
import { type AttributeExpression, convertToType, dynamicError, errorAtLocation, errorInExpression } from '@/errors';
import { errorAtInstruction, type Instruction } from '@/instructions/instruction';
import { isAsyncRun, requireSynchronous } from '@/runtime/core';
import { CheckedOutput, type ResultCheck, resultCheckOf } from '@/runtime/output/checked-output';
import { type Output, OutputRole } from '@/runtime/output/output';
import { SequenceOutput } from '@/runtime/output/sequence-output';
import { TreeOutput } from '@/runtime/output/tree-output';
import { callOf, withCall } from '@/runtime/templates/template-call';
import { transformOf } from '@/runtime/transform/transform';
import type { ModuleReader } from '@/stylesheet/loader';

/** Everything of the focus: the item, its position and size, and the tree's root. */
const READS_EVERYTHING = READS_FOCUS | READS_ROOT;
const { STAGED, TEMPORARY } = OutputRole;

/** An expression that keeps the item it starts with in a slot, which `current()` reads while the inner expression runs. */
export class CurrentItemExpression extends DelegatingExpression {
  readonly #inner: Expression;
  readonly #slot: number;

  constructor(inner: Expression, slot: number) {
    super(inner.type, inner.reads | READS_ITEM);
    this.#inner = inner;
    this.#slot = slot;
    this.isAsync = inner.isAsync;
  }

  /** The inner expression, once the current item is in its slot. */
  protected delegateFor(context: DynamicContext): Expression {
    context.variables[this.#slot] = context.item as unknown as XdmValue;
    return this.#inner;
  }

  override get pushesItems(): boolean {
    return this.#inner.pushesItems;
  }
}

/** A value, its rejection located in its expression's attribute; apart, as the longer call would enlarge its caller's frame. */
function locateRejectionIn(value: Awaitable<XdmValue>, expression: LocatedExpression): Awaitable<XdmValue> {
  return locateRejection(value, errorInExpression, expression);
}

/**
 * An expression written in an attribute, whose errors are located where it is written in the stylesheet; an error
 * raised after an await is located too.
 */
export class LocatedExpression extends SingleOperandExpression implements AttributeExpression {
  readonly location: Location | undefined;
  readonly attribute: string;
  readonly attributeValue: string | undefined;
  readonly reader: ModuleReader | undefined;
  readonly text: string;
  readonly textStart: number;

  constructor(inner: Expression, attributeExpression: AttributeExpression) {
    super(inner.type, inner);
    this.isAsync = inner.isAsync;
    ({
      location: this.location,
      attribute: this.attribute,
      attributeValue: this.attributeValue,
      reader: this.reader,
      text: this.text,
      textStart: this.textStart,
    } = attributeExpression);
  }

  evaluate(context: DynamicContext): XdmValue {
    try {
      return this.operand.evaluate(context);
    } catch (error) {
      throw errorInExpression(error, this);
    }
  }

  override effectiveBooleanValue(context: DynamicContext): boolean {
    try {
      return this.operand.effectiveBooleanValue(context);
    } catch (error) {
      throw errorInExpression(error, this);
    }
  }

  override effectiveBooleanValueOf(value: XdmValue): boolean {
    try {
      return this.operand.effectiveBooleanValueOf(value);
    } catch (error) {
      throw errorInExpression(error, this);
    }
  }

  override evaluateAsString(context: DynamicContext): string | undefined {
    try {
      return this.operand.evaluateAsString(context);
    } catch (error) {
      throw errorInExpression(error, this);
    }
  }

  override evaluateAsync(context: DynamicContext): Awaitable<XdmValue> {
    try {
      return locateRejectionIn(this.operand.evaluateAsync(context), this);
    } catch (error) {
      throw errorInExpression(error, this);
    }
  }

  override get pushesItems(): boolean {
    return this.operand.pushesItems;
  }

  override writeTo(context: DynamicContext, sink: ItemSink): void {
    try {
      this.operand.writeTo(context, sink);
    } catch (error) {
      throw errorInExpression(error, this);
    }
  }
}

/** A value known when the stylesheet compiles, as a static variable's is. */
export class ConstantValue extends Expression {
  readonly #value: XdmValue;

  constructor(value: XdmValue) {
    super(StaticTypes.ANY_ITEMS, READS_NOTHING);
    this.#value = value;
  }

  evaluate(): XdmValue {
    return this.#value;
  }
}

/** The default value of a parameter of a template with `use="absent"`, evaluated with no focus (XSLT §10.1.1). */
export class AbsentFocusValue extends Expression {
  readonly #inner: Expression;

  constructor(inner: Expression) {
    super(inner.type, READS_NOTHING);
    this.#inner = inner;
    this.isAsync = inner.isAsync;
  }

  evaluate(context: DynamicContext): XdmValue {
    return this.#inner.evaluate(context.withoutFocus());
  }

  override evaluateAsync(context: DynamicContext): Awaitable<XdmValue> {
    return this.#inner.evaluateAsync(context.withoutFocus());
  }
}

/** The empty sequence, as a variable with neither `select` nor content has. */
export const EMPTY_SEQUENCE_EXPRESSION: Expression = new ConstantValue(EMPTY_SEQUENCE);

/** An expression that raises an error when it is evaluated, as a call of a function the stylesheet lacks does in XSLT 1.0 mode. */
export class RaisingExpression extends Expression {
  readonly code: string;
  readonly message: string;

  constructor(code: string, message: string) {
    super(StaticTypes.ANY_ITEMS, READS_NOTHING);
    this.code = code;
    this.message = message;
  }

  evaluate(): XdmValue {
    return dynamicError(this.code, this.message);
  }
}

/** A read of a global variable's value, which the run evaluates when it is first asked for. */
export class GlobalVariableReference extends Expression {
  readonly #index: number;

  /** A read of the global at `index`, of its declared `type`; `isAsync` when its value may wait for what it reads. */
  constructor(index: number, isAsync: boolean, type: StaticType) {
    super(type, READS_NOTHING);
    this.#index = index;
    this.isAsync = isAsync;
  }

  /** The value at once; PROMISE_NOT_AWAITED for one that waits, which a caller that cannot wait has misjudged. */
  evaluate(context: DynamicContext): XdmValue {
    return requireSynchronous(this.evaluateAsync(context));
  }

  /** The value, or in a run that waits, the promise of a global that may wait. */
  override evaluateAsync(context: DynamicContext): Awaitable<XdmValue> {
    return transformOf(context).globalValue(this.#index);
  }
}

/** An expression whose value is needed at once: PROMISE_NOT_AWAITED for one that would wait. */
class SynchronousExpression extends SingleOperandExpression {
  constructor(inner: Expression) {
    super(inner.type, inner);
  }

  evaluate(context: DynamicContext): XdmValue {
    const { operand } = this;
    return requireSynchronous(isAsyncRun(context) ? operand.evaluateAsync(context) : operand.evaluate(context));
  }
}

/** The expression itself where it cannot wait, else one that raises PROMISE_NOT_AWAITED for a promise. */
export function synchronousExpression(expression: Expression): Expression {
  return expression.isAsync ? new SynchronousExpression(expression) : expression;
}

/**
 * A value converted once it is made, as a variable's is to its declared type; waited for first when it must be. A type
 * error calls the value `role` and has the code XSLT gives the declaration, located at the `as` attribute of
 * `location`; without a code, a type error is XPath's own.
 */
export class ConvertedValue extends SingleOperandExpression {
  readonly #type: SequenceTypeMatcher;
  /** Whether a value has the type as it is: its count alone, where the inner expression's items are sure to fit. */
  readonly #hasType: (value: XdmValue) => boolean;
  readonly #code: string | undefined;
  readonly #location: Location | undefined;
  /** What a type error calls the value. */
  readonly #describeRole: () => string;
  /** The check of items written as they are made, when the type asks for one node kind; else undefined. */
  readonly #check: ResultCheck | undefined;

  constructor(inner: Expression, type: SequenceTypeMatcher, role: string, code?: string, location?: Location) {
    super(typeOfSequenceType(type), inner);
    this.#type = type;
    this.#hasType = declaredTypeCheck(inner.type, type);
    this.#code = code;
    this.#location = location;
    this.#describeRole = () => role;
    this.isAsync = inner.isAsync;
    this.#check = code === undefined ? undefined : resultCheckOf(type, this.#describeRole, code, location);
  }

  /** Whether the items are written as they are made: for a type that asks for one node kind. */
  override get pushesItems(): boolean {
    return this.#check !== undefined;
  }

  /** Writes the items as they are made, checked against the type as they are written, when it asks for one node kind. */
  override writeTo(context: DynamicContext, sink: ItemSink): void {
    const check = this.#check;
    if (check === undefined) return super.writeTo(context, sink);
    // The sinks of XSLT are its outputs.
    const checked = new CheckedOutput(sink as Output, callOf(context).isTemporary, check);
    this.operand.writeTo(context, checked);
    checked.finish();
  }

  evaluate(context: DynamicContext): XdmValue {
    return this.convert(this.operand.evaluate(context));
  }

  override evaluateAsync(context: DynamicContext): Awaitable<XdmValue> {
    return after(this.operand.evaluateAsync(context), (value) => this.convert(value));
  }

  /** The value as its declared type; an error the declaration's code names, located at its `as` attribute. */
  convert(value: XdmValue): XdmValue {
    if (this.#hasType(value)) return value;
    const code = this.#code;
    if (code === undefined) return convertArgument(value, this.#type, this.#describeRole);
    try {
      return convertToType(value, this.#type, this.#describeRole, code);
    } catch (error) {
      throw errorAtLocation(error, this.#location, 'as');
    }
  }
}

/** What a sequence constructor's instructions make, as a value: the value, or a promise of it while the instructions wait. */
export abstract class BodyValue extends Expression {
  protected readonly body: Instruction;
  protected readonly baseURI: string | undefined;
  /**
   * Whether its instructions start temporary output, as a variable's content does where the code around writes final
   * output: while they run `xsl:result-document` is an error and text written unescaped is not recorded.
   */
  startsTemporaryOutput = false;

  /** `isAsync` says whether its instructions may be async, as their declaration may be; `type` is what they make. */
  constructor(
    body: Instruction,
    baseURI: string | undefined,
    isAsync: boolean,
    type: StaticType = StaticTypes.ANY_ITEMS
  ) {
    super(type, READS_EVERYTHING);
    this.body = body;
    this.baseURI = baseURI;
    this.isAsync = isAsync;
  }

  /** The value at once; PROMISE_NOT_AWAITED where the instructions wait, which a caller that cannot wait has misjudged. */
  evaluate(context: DynamicContext): XdmValue {
    const bodyContext = this.bodyContextOf(context);
    const out = this.createOutput(bodyContext);
    const { body } = this;
    // The catch is inline, as a helper call costs recursion depth.
    try {
      requireSynchronous(body.run(bodyContext, out));
    } catch (error) {
      throw errorAtInstruction(error, body);
    }
    return out.finishValue();
  }

  override evaluateAsync(context: DynamicContext): Awaitable<XdmValue> {
    const bodyContext = this.bodyContextOf(context);
    const out = this.createOutput(bodyContext);
    const { body } = this;
    // The catch is inline, as a helper call costs recursion depth.
    let pending: Awaitable<void>;
    try {
      pending = body.run(bodyContext, out);
    } catch (error) {
      throw errorAtInstruction(error, body);
    }
    return pending === undefined ? out.finishValue() : this.valueAfter(pending, out);
  }

  /** The value once the instructions, still pending, are done; apart, as the longer calls would enlarge its caller's frame. */
  protected async valueAfter(pending: Promise<void>, out: SequenceOutput | TreeOutput): Promise<XdmValue> {
    await locateRejection(pending, errorAtInstruction, this.body);
    return out.finishValue();
  }

  /** The output its instructions write to in their context, which then gives the value. */
  protected abstract createOutput(bodyContext: DynamicContext): SequenceOutput | TreeOutput;

  /** The context its instructions run in: with output temporary, where they start it and the run notes it. */
  protected bodyContextOf(context: DynamicContext): DynamicContext {
    if (!this.startsTemporaryOutput) return context;
    const call = callOf(context);
    if (call.isTemporary || !call.transform.settings.tracksOutputState) return context;
    return withCall(context, call.withTemporaryOutput());
  }
}

/** A sequence constructor as an expression: the items it constructs. */
export class ConstructedValue extends BodyValue {
  /** Runs the instructions straight into the output the items are written to. */
  override writeTo(context: DynamicContext, sink: ItemSink): void {
    const { body } = this;
    // The catch is inline, as a helper call costs recursion depth; the sinks of XSLT are its outputs.
    try {
      requireSynchronous(body.run(this.bodyContextOf(context), sink as Output));
    } catch (error) {
      throw errorAtInstruction(error, body);
    }
  }

  protected createOutput(bodyContext: DynamicContext): SequenceOutput {
    const { isTemporary, transform } = callOf(bodyContext);
    return new SequenceOutput(transform, isTemporary ? TEMPORARY : STAGED, transform.unescapedRanges, this.baseURI);
  }
}

/** A variable's content as the document node a variable without `as` holds. */
export class DocumentValue extends BodyValue {
  /** Known to give one document node. */
  constructor(body: Instruction, baseURI: string | undefined, isAsync: boolean) {
    super(body, baseURI, isAsync, StaticTypes.ONE_DOCUMENT);
  }

  protected createOutput(bodyContext: DynamicContext): TreeOutput {
    return TreeOutput.ofDocument(transformOf(bodyContext).names, TEMPORARY, undefined, this.baseURI);
  }
}
