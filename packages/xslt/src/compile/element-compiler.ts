import type { XdmNode } from '@exemplarjs/xdm';
import type { Location } from '@exemplarjs/xml';
import type { EvaluationContext, Expression } from '@exemplarjs/xpath/internal';
import { errorAtLocation } from '@/errors';
import {
  type AttributeReader,
  type AttributeValue,
  attributeValueOf,
  type CheckedReader,
  ComputedAttributeValue,
  ConstantAttributeValue,
} from '@/runtime/expressions/attribute-values';
import type { ValueTemplate } from '@/runtime/expressions/value-templates';
import { STATIC_NAME_ERRORS } from '@/runtime/names';
import { xsltChildren } from '@/stylesheet/content';
import { compileValueTemplate } from './expressions.ts';
import { type Frame, SYNCHRONOUS_CODE } from './frame.ts';
import type { StylesheetCompiler } from './stylesheet-compiler.ts';

/**
 * Compiles what is written on one element, such as an instruction, with the variables of its frame in scope: its
 * attributes as expressions, value templates and values, raising static errors at the element.
 *
 * ```ts
 * const compiler = new ElementCompiler(element, stylesheetCompiler, frame); // <xsl:if test="@id">
 * const test = compiler.compileRequiredExpression('test');
 * const body = compileConstructor(compiler);
 * ```
 */
export class ElementCompiler {
  readonly element: XdmNode;
  /** The compiler of the stylesheet the element is in, which knows its components. */
  readonly stylesheet: StylesheetCompiler;
  readonly frame: Frame;

  constructor(element: XdmNode, stylesheet: StylesheetCompiler, frame: Frame) {
    this.element = element;
    this.stylesheet = stylesheet;
    this.frame = frame;
  }

  /** The compiler of another element in the same frame, such as a child. */
  forElement(element: XdmNode): ElementCompiler {
    return new ElementCompiler(element, this.stylesheet, this.frame);
  }

  /** The compilers of the element's XSLT children of a name, in order. */
  xsltChildCompilers(localName: string): ElementCompiler[] {
    return xsltChildren(this.element, localName).map((child) => this.forElement(child));
  }

  /** Where the element starts. */
  get location(): Location | undefined {
    return this.stylesheet.locationOf(this.element);
  }

  /** The element's base URI, if it has one. */
  get baseURI(): string | undefined {
    return this.element.baseURI ?? undefined;
  }

  /** What the functions prepared on the element read as they run, shared by all its expressions. */
  get evaluationContext(): EvaluationContext {
    return this.stylesheet.evaluationContextOf(this.element);
  }

  /** Whether the element is processed with XSLT 1.0 behavior (§3.9.1). */
  get isBackwardsCompatible(): boolean {
    return this.stylesheet.isBackwardsCompatible(this.element);
  }

  /** Raises a static error at the element, and in one of its attributes when one is named. */
  fail(code: string, message: string, attribute?: string): never {
    return this.stylesheet.fail(code, message, this.element, attribute);
  }

  /** A yes-or-no attribute's value, or the default when the element has none. */
  booleanAttribute(name: string, defaultValue?: 'yes' | 'no', namespaceURI?: string): boolean {
    return this.stylesheet.booleanAttribute(this.element, name, defaultValue, namespaceURI);
  }

  /** The expression an attribute holds, compiled, or undefined without the attribute. */
  compileExpression(attribute = 'select'): Expression | undefined {
    const text = this.element.attribute(attribute);
    if (text === undefined) return undefined;
    return this.stylesheet.compileExpression(this.element, text, attribute, this.frame);
  }

  /** The expression a required attribute holds, compiled; XTSE0010 without the attribute. */
  compileRequiredExpression(attribute = 'select'): Expression {
    return this.compileExpression(attribute) ?? this.stylesheet.failMissingAttribute(this.element, attribute);
  }

  /** The value template an attribute holds, such as a name or a sort order, evaluated at once; undefined without the attribute. */
  compileValueTemplate(attribute: string): ValueTemplate | undefined {
    const text = this.element.attribute(attribute);
    if (text === undefined) return undefined;
    return this.frame.within(SYNCHRONOUS_CODE, () => compileValueTemplate(this, text, attribute));
  }

  /** The value template a required attribute holds, compiled; XTSE0010 without the attribute. */
  compileRequiredValueTemplate(attribute: string): ValueTemplate {
    return this.compileValueTemplate(attribute) ?? this.stylesheet.failMissingAttribute(this.element, attribute);
  }

  /** What a reader gives the element's templates, read now when constant; an error is located at the element. */
  attributeValueOf<T>(
    reader: AttributeReader<T>,
    template: ValueTemplate,
    secondTemplate?: ValueTemplate
  ): AttributeValue<T> {
    try {
      return attributeValueOf(reader, template, secondTemplate);
    } catch (error) {
      throw errorAtLocation(error, this.location);
    }
  }

  /** The value of an attribute, read as `reader` says; undefined without the attribute. */
  compileAttributeValue<T>(attribute: string, reader: AttributeReader<T>): AttributeValue<T> | undefined {
    const template = this.compileValueTemplate(attribute);
    return template === undefined ? undefined : this.attributeValueOf(reader, template);
  }

  /**
   * The value of an attribute that may hold only some values, undefined without the attribute: XTSE0020 while
   * compiling for constant text the reader cannot take, XTDE0030 as it runs for computed text (XSLT §2.14).
   */
  compileCheckedValue<T>(reader: CheckedReader<T>): AttributeValue<T> | undefined {
    const template = this.compileValueTemplate(reader.attribute);
    if (template === undefined) return undefined;
    const { constantText } = template;
    if (constantText === undefined) return new ComputedAttributeValue(template, undefined, reader);
    const value = reader.parse(constantText, STATIC_NAME_ERRORS);
    if (value === undefined) this.stylesheet.failInvalidValue(this.element, reader.attribute, constantText);
    return new ConstantAttributeValue(value);
  }
}
