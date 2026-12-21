import { isNode, type XdmItem, type XdmNode, XdmValue } from '@exemplarjs/xdm';
import { InvalidArgumentError } from '@exemplarjs/xml';
import { ErrorFactory } from '@exemplarjs/xml/internal';
import { failArgument, isItem } from '@exemplarjs/xpath/internal';
import type { TransformOptions } from './transform-options.ts';

/** Checks that the source of a run is a node, as JavaScript callers may give its text instead. */
export function checkSource(source: XdmNode | undefined): void {
  if (source !== undefined && !isNode(source))
    failArgument('The source must be a node, such as the document XdmDocumentBuilder parses from text', source);
}

/** Checks that the items a run is given are XDM items; undefined stands for one not given. */
export function checkItems(items: readonly (XdmItem | undefined)[]): void {
  for (const item of items)
    if (item !== undefined && !isItem(item))
      failArgument('The items a run is given must be nodes, atomic values or functions', item);
}

/** Where a run starts, as the options say it: at a named template, or by applying templates to items; else from its source. */
export type RunStart = Pick<TransformOptions, 'initialTemplate' | 'initialMatchSelection'>;

/** Checks that a run is given one place to start at most. */
export function checkStart({ initialTemplate, initialMatchSelection }: RunStart): void {
  if (initialTemplate !== undefined && initialMatchSelection !== undefined)
    throw ErrorFactory.create(
      InvalidArgumentError,
      'A run starts at an initialTemplate or with an initialMatchSelection, not both'
    );
}

/** The items templates are applied to, as a sequence; a lone item, which is not iterable, raises an error. */
export function selectionOf(items: Iterable<XdmItem>): XdmValue {
  if (typeof items?.[Symbol.iterator] !== 'function')
    return failArgument('The items to apply templates to must be iterable, such as an array', items);
  return XdmValue.from(items);
}
