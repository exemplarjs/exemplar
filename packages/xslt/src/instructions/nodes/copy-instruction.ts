import { isNode, NodeKind, type XdmItem, type XdmNode, type XdmValue } from '@exemplarjs/xdm';
import { SingletonSequence } from '@exemplarjs/xdm/internal';
import type { Location } from '@exemplarjs/xml';
import { after, type Awaitable, type DynamicContext, type Expression } from '@exemplarjs/xpath/internal';
import { dynamicError } from '@/errors';
import { evaluateIn, FINISHED } from '@/runtime/core';
import { DEFAULT_COPY_OPTIONS, type Output } from '@/runtime/output/output';
import { type Instruction, runInstruction } from '../instruction.ts';
import { ElementConstructorInstruction } from './element-constructor-instruction.ts';

// Module-level constants, so V8 can inline them; an imported binding is read again on every use.
const { DOCUMENT, ELEMENT } = NodeKind;

/**
 * `xsl:copy`: a copy of the context item, or of the one item `select` gives, without its content, which the body then
 * makes. A copied element gets the attributes of its attribute sets before its content; a document gets none.
 */
export class CopyInstruction extends ElementConstructorInstruction {
  readonly select: Expression | undefined;
  readonly copiesNamespaces: boolean;

  constructor(
    location: Location | undefined,
    select: Expression | undefined,
    copiesNamespaces: boolean,
    attributes: Instruction,
    body: Instruction,
    inheritsNamespaces: boolean
  ) {
    super(location, attributes, body, inheritsNamespaces);
    this.select = select;
    this.copiesNamespaces = copiesNamespaces;
  }

  override run(context: DynamicContext, out: Output): Awaitable<void> {
    const { select } = this;
    if (select !== undefined) {
      const value = select.isAsync ? evaluateIn(select, context) : select.evaluate(context);
      if (value instanceof Promise) return value.then((selected) => this.copySelected(selected, context, out));
      return this.copySelected(value, context, out);
    }
    const { item } = context;
    if (item === undefined || !isNode(item) || item.kind !== ELEMENT) return this.copyItem(item, context, out);
    return super.run(context, out);
  }

  /** Copies the one item `select` gave, with it as the focus of the content; nothing for none. */
  copySelected(selected: XdmValue, outer: DynamicContext, out: Output): Awaitable<void> {
    const item = selected.at(0);
    if (selected.length > 1) dynamicError('XTTE3180', 'xsl:copy copies one item');
    if (item === undefined) return FINISHED;
    const context = outer.withFocus(item, 1, 1);
    if (!isNode(item) || item.kind !== ELEMENT) return this.copyItem(item, context, out);
    return super.run(context, out);
  }

  /** Copies an item that is no element: a document with its content, any other as it is. */
  copyItem(item: XdmItem | undefined, context: DynamicContext, out: Output): Awaitable<void> {
    if (item === undefined) return dynamicError('XTTE0945', 'xsl:copy needs a context item');
    if (!isNode(item) || item.kind !== DOCUMENT) {
      out.appendCopies(new SingletonSequence(item), DEFAULT_COPY_OPTIONS);
      return FINISHED;
    }
    out.startCopy(item);
    return after(runInstruction(this.body, context, out), () => out.endDocument());
  }

  startElement(context: DynamicContext, out: Output): void {
    out.startCopy(context.item as XdmNode, this.copiesNamespaces);
  }
}
