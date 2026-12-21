import { XdmAtomicValue, type XdmValue } from '@exemplarjs/xdm';
import { SingletonSequence } from '@exemplarjs/xdm/internal';
import {
  ASYNC,
  DynamicContext,
  type Environment,
  Expression,
  READS_NOTHING,
  StaticTypes,
} from '@exemplarjs/xpath/internal';
import { ValueTemplate } from '@/runtime/expressions/value-templates';
import type { Output } from '@/runtime/output/output';

/** An expression that gives a string, synchronously or as a promise, counting how often it is evaluated. */
export class StringExpression extends Expression {
  readonly text: string;
  evaluations = 0;

  constructor(text: string, isAsync = false) {
    super(StaticTypes.ONE_STRING, READS_NOTHING);
    this.text = text;
    this.isAsync = isAsync;
  }

  evaluate(): XdmValue {
    this.evaluations++;
    return new SingletonSequence(XdmAtomicValue.string(this.text));
  }

  override evaluateAsync(): Promise<XdmValue> {
    return Promise.resolve(this.evaluate());
  }
}

/** A dynamic context whose run is async or not, as `isAsync` says, and has nothing else an expression could read. */
export function createDynamicContext(isAsync: boolean): DynamicContext {
  return new DynamicContext(undefined, 0, 0, [], { resources: { isAsync } } as unknown as Environment);
}

/** An async value template that records which of its text methods is called: the synchronous or the async one. */
export class RecordingTemplate extends ValueTemplate {
  readonly calls: string[] = [];

  constructor() {
    super(undefined, ASYNC);
  }

  evaluateAsString(): string {
    this.calls.push('evaluateAsString');
    return 'text';
  }

  override evaluateAsStringAsync(): string {
    this.calls.push('evaluateAsStringAsync');
    return 'text';
  }
}

/** An output that takes text and attributes and drops them. */
export const DROPPING_OUTPUT = { text: () => undefined, attribute: () => undefined } as unknown as Output;
