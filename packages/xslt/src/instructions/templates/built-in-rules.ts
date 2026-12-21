import {
  ANY_NODE,
  Axis,
  isArray,
  isAtomicValue,
  isNode,
  NodeKind,
  type XdmItem,
  type XdmNode,
  type XdmValue,
} from '@exemplarjs/xdm';
import { concatenated, nodeListOnAxis, sequenceOf, SingletonSequence } from '@exemplarjs/xdm/internal';
import { after, type Awaitable, stringValueOf } from '@exemplarjs/xpath/internal';
import { dynamicError } from '@/errors';
import { FINISHED } from '@/runtime/core';
import { DEFAULT_COPY_OPTIONS, type Output } from '@/runtime/output/output';
import type { Mode } from '@/runtime/templates/modes';
import { type Arguments } from '@/runtime/templates/rules';
import type { TemplateCall } from '@/runtime/templates/template-call';
import { applyTemplates } from '@/runtime/templates/templates';
import { endElementAfter } from '../helpers.ts';

// Module-level constants, so V8 can inline them; an imported binding is read again on every use.
const { ATTRIBUTE, DOCUMENT, ELEMENT, TEXT } = NodeKind;
const { ATTRIBUTE: ATTRIBUTE_AXIS, CHILD: CHILD_AXIS } = Axis;
const ANY_NODE_TEST = ANY_NODE;

/** A node's attributes, to which the shallow rules apply templates apart from its children, so each counts from 1 (§6.7.3). */
function attributesOf(node: XdmNode): XdmValue {
  return sequenceOf(nodeListOnAxis(node, ATTRIBUTE_AXIS, ANY_NODE_TEST));
}

/** A node's children. */
function childrenOf(node: XdmNode): XdmValue {
  return sequenceOf(nodeListOnAxis(node, CHILD_AXIS, ANY_NODE_TEST));
}

/** Whether an item is a document or element node, whose contents a built-in rule may process. */
function isContainer(item: XdmItem): item is XdmNode {
  return isNode(item) && (item.kind === DOCUMENT || item.kind === ELEMENT);
}

/**
 * What a mode does with an item none of its rules match, as `xsl:mode on-no-match` names it (XSLT §6.8): one
 * object for each, chosen when the mode is declared. A rule that applies templates passes on the parameters it
 * was given, in the caller's call.
 */
export abstract class BuiltInRule {
  /** Applies templates to the items the rule picks from an item, or else writes what it writes of the item. */
  apply(item: XdmItem, mode: Mode, caller: TemplateCall, out: Output, args: Arguments): Awaitable<void> {
    const items = this.itemsToApply(item);
    if (items !== undefined) return applyTemplates(items, mode, caller, out, args);
    this.writeItem(item, out);
    return FINISHED;
  }

  /** The items templates are applied to for an item; undefined for none. */
  protected itemsToApply(_item: XdmItem): XdmValue | undefined {
    return undefined;
  }

  /** Writes what the rule writes of an item it applies no templates for. */
  protected writeItem(_item: XdmItem, _out: Output): void {
    // Most rules write nothing.
  }
}

/** `text-only-copy`: the text of text nodes, attributes and atomic values; templates applied to a container's children and an array's members. */
class TextOnlyCopyRule extends BuiltInRule {
  protected override itemsToApply(item: XdmItem): XdmValue | undefined {
    if (isArray(item)) return concatenated(item.members);
    return isContainer(item) ? childrenOf(item) : undefined;
  }

  protected override writeItem(item: XdmItem, out: Output): void {
    // A function item, maps included, gives nothing.
    if (isAtomicValue(item)) out.text(stringValueOf(item));
    else if (isNode(item) && (item.kind === TEXT || item.kind === ATTRIBUTE)) out.text(item.stringValue);
  }
}

/** `shallow-copy`: a copy of the item, with templates applied to an element's attributes and children, or a document's children. */
class ShallowCopyRule extends BuiltInRule {
  override apply(item: XdmItem, mode: Mode, caller: TemplateCall, out: Output, args: Arguments): Awaitable<void> {
    if (!isContainer(item)) {
      out.appendCopies(new SingletonSequence(item), DEFAULT_COPY_OPTIONS);
      return FINISHED;
    }
    out.startCopy(item);
    if (item.kind === DOCUMENT) {
      return after(applyTemplates(childrenOf(item), mode, caller, out, args), () => out.endDocument());
    }
    // The children are applied from this frame, as a helper call costs recursion depth.
    const children = childrenOf(item);
    const pending = applyTemplates(attributesOf(item), mode, caller, out, args);
    if (pending !== undefined)
      return endElementAfter(
        pending.then(() => applyTemplates(children, mode, caller, out, args)),
        out
      );
    return endElementAfter(applyTemplates(children, mode, caller, out, args), out);
  }
}

/** `deep-copy`: a copy of the item and all it holds. */
class DeepCopyRule extends BuiltInRule {
  protected override writeItem(item: XdmItem, out: Output): void {
    out.appendCopies(new SingletonSequence(item), DEFAULT_COPY_OPTIONS);
  }
}

/** `shallow-skip`: nothing of the item, with templates applied to a container's attributes and children and an array's members. */
class ShallowSkipRule extends BuiltInRule {
  override apply(item: XdmItem, mode: Mode, caller: TemplateCall, out: Output, args: Arguments): Awaitable<void> {
    if (isArray(item)) return applyTemplates(concatenated(item.members), mode, caller, out, args);
    if (!isContainer(item)) return FINISHED;
    // The children are applied from this frame, as a helper call costs recursion depth.
    const children = childrenOf(item);
    const pending = applyTemplates(attributesOf(item), mode, caller, out, args);
    if (pending !== undefined) return pending.then(() => applyTemplates(children, mode, caller, out, args));
    return applyTemplates(children, mode, caller, out, args);
  }
}

/** `deep-skip`: nothing of the item, with templates applied to a document's children. */
class DeepSkipRule extends BuiltInRule {
  protected override itemsToApply(item: XdmItem): XdmValue | undefined {
    return isNode(item) && item.kind === DOCUMENT ? childrenOf(item) : undefined;
  }
}

/** `fail`: XTDE0555. */
class FailRule extends BuiltInRule {
  override apply(_item: XdmItem, mode: Mode): never {
    return dynamicError('XTDE0555', `No template rule in mode ${mode.name} matches the item`);
  }
}

/** The rule of a mode that names none. */
export const TEXT_ONLY_COPY_RULE: BuiltInRule = new TextOnlyCopyRule();

/** The built-in rules, by the name `on-no-match` gives each. */
export const BUILT_IN_RULES: ReadonlyMap<string, BuiltInRule> = new Map([
  ['text-only-copy', TEXT_ONLY_COPY_RULE],
  ['shallow-copy', new ShallowCopyRule()],
  ['deep-copy', new DeepCopyRule()],
  ['shallow-skip', new ShallowSkipRule()],
  ['deep-skip', new DeepSkipRule()],
  ['fail', new FailRule()],
]);
