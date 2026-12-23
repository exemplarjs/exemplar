import { ErrorFactory, trimWhitespace } from '@exemplarjs/xml/internal';
import { XPathException } from '@exemplarjs/xpath';
import type { DynamicContext } from '@exemplarjs/xpath/internal';
import { dynamicError } from '@/errors';
import type { ValueTemplate } from '@/runtime/expressions/value-templates';
import { DYNAMIC_NAME_ERRORS, type NameErrors } from '@/runtime/names';

/**
 * What turns the text of an instruction's attribute into its value, such as a name resolved or a format parsed,
 * raising the error for text it cannot take. Some values are read from two attributes, such as a name and its
 * namespace; `other` is the second one's text, undefined when it is absent.
 */
export abstract class AttributeReader<T> {
  abstract read(text: string, other: string | undefined): T;
}

/**
 * The value of an instruction's attribute, which may be written as a value template: worked out once while compiling
 * when its text is constant, or read from its templates each time the instruction runs.
 */
export abstract class AttributeValue<T> {
  abstract valueOf(context: DynamicContext): T;
}

/** An attribute's value worked out while compiling. */
export class ConstantAttributeValue<T> extends AttributeValue<T> {
  readonly value: T;

  constructor(value: T) {
    super();
    this.value = value;
  }

  valueOf(): T {
    return this.value;
  }
}

/** An attribute's value read from the text of its templates as the instruction runs. */
export class ComputedAttributeValue<T> extends AttributeValue<T> {
  readonly template: ValueTemplate;
  readonly other: ValueTemplate | undefined;
  readonly reader: AttributeReader<T>;

  constructor(template: ValueTemplate, other: ValueTemplate | undefined, reader: AttributeReader<T>) {
    super();
    this.template = template;
    this.other = other;
    this.reader = reader;
  }

  valueOf(context: DynamicContext): T {
    return this.reader.read(this.template.evaluateAsString(context), this.other?.evaluateAsString(context));
  }
}

/** The value a reader gives the text of one template, or two: read now when the text is constant, else as it runs. */
export function attributeValueOf<T>(
  reader: AttributeReader<T>,
  template: ValueTemplate,
  other?: ValueTemplate
): AttributeValue<T> {
  const { constantText } = template;
  if (constantText !== undefined && (other === undefined || other.constantText !== undefined))
    return new ConstantAttributeValue(reader.read(constantText, other?.constantText));
  return new ComputedAttributeValue(template, other, reader);
}

/** As `attributeValueOf` for one template, but constant text the reader rejects raises its error as the instruction runs. */
export function deferredValueOf<T>(reader: AttributeReader<T>, template: ValueTemplate): AttributeValue<T> {
  try {
    return attributeValueOf(reader, template);
  } catch (error) {
    ErrorFactory.expect(error, XPathException);
    return new ComputedAttributeValue(template, undefined, reader);
  }
}

/** The type of what an attribute's value gives, undefined when the attribute is absent. */
type ValueOf<Input> = Input extends AttributeValue<infer Value> ? Value : undefined;

/** A value made from several attributes, such as the format settings of `xsl:number`, as the instruction runs. */
class DerivedAttributeValue<T> extends AttributeValue<T> {
  readonly inputs: readonly (AttributeValue<unknown> | undefined)[];
  readonly combine: (...values: unknown[]) => T;

  constructor(inputs: readonly (AttributeValue<unknown> | undefined)[], combine: (...values: unknown[]) => T) {
    super();
    this.inputs = inputs;
    this.combine = combine;
  }

  valueOf(context: DynamicContext): T {
    return this.combine(...this.inputs.map((input) => input?.valueOf(context)));
  }
}

/** The value `combine` makes of attributes' values, in order: made now when all are absent or constant, else as it runs. */
export function derivedValueOf<Inputs extends readonly (AttributeValue<unknown> | undefined)[], T>(
  combine: (...values: { [Index in keyof Inputs]: ValueOf<Inputs[Index]> }) => T,
  ...inputs: Inputs
): AttributeValue<T> {
  const general = combine as (...values: unknown[]) => T;
  const values: unknown[] = [];
  for (const input of inputs) {
    // An input worked out only as the instruction runs.
    if (input !== undefined && !(input instanceof ConstantAttributeValue))
      return new DerivedAttributeValue(inputs, general);
    values.push(input?.value);
  }
  return new ConstantAttributeValue(general(...values));
}

/** What reads an attribute's text as it is. */
class TextReader extends AttributeReader<string> {
  read(text: string): string {
    return text;
  }
}

/** Reads an attribute's text as it is; it holds nothing. */
export const AS_TEXT: AttributeReader<string> = new TextReader();

/**
 * What reads an attribute that may hold only some values (XSLT §2.14): XTDE0030 as it runs for computed text it
 * cannot hold. The compiler raises XTSE0020 for constant text it cannot hold, which `parse` tells it. A name in the
 * text that does not resolve raises the static or the dynamic error `codes` names.
 */
export abstract class CheckedReader<T> extends AttributeReader<T> {
  readonly attribute: string;

  constructor(attribute: string) {
    super();
    this.attribute = attribute;
  }

  /** The value text gives, or undefined for text the attribute cannot hold. */
  abstract parse(text: string, codes: NameErrors): T | undefined;

  read(text: string): T {
    return this.parse(text, DYNAMIC_NAME_ERRORS) ?? dynamicError('XTDE0030', `${this.attribute} cannot be "${text}"`);
  }
}

/** What reads an attribute whose text is its value, when it passes a test. */
export class AllowedTextReader extends CheckedReader<string> {
  readonly isAllowed: (text: string) => boolean;

  constructor(attribute: string, isAllowed: (text: string) => boolean) {
    super(attribute);
    this.isAllowed = isAllowed;
  }

  parse(text: string): string | undefined {
    return this.isAllowed(text) ? text : undefined;
  }
}

/** What reads an attribute that holds one of a set of tokens, its whitespace trimmed, as the value the token stands for. */
export class TokenReader<T> extends CheckedReader<T> {
  readonly values: ReadonlyMap<string, T>;

  constructor(attribute: string, values: ReadonlyMap<string, T>) {
    super(attribute);
    this.values = values;
  }

  parse(text: string): T | undefined {
    return this.values.get(trimWhitespace(text));
  }
}
