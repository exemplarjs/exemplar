import { type XdmAtomicValue, type XdmNode, type XdmValue } from '@exemplarjs/xdm';
import { absoluteURI, trimWhitespace } from '@exemplarjs/xml/internal';
import { after, type Awaitable, type DynamicContext, type Expression, mapIndexes } from '@exemplarjs/xpath/internal';
import { evaluateIn } from '@/runtime/core';
import type { SourceDocumentReader } from '@/runtime/documents/documents';
import { type AttributeValue, derivedValueOf } from '@/runtime/expressions/attribute-values';
import { usesDefaultCollation } from '@/runtime/sorting/collations';
import type { SortKey } from '@/runtime/sorting/sorting';

/** The attributes of `xsl:merge-key` that say how keys compare, in the order a key's settings hold them. */
export const KEY_COMPARISON_ATTRIBUTES = ['lang', 'order', 'collation', 'case-order', 'data-type'] as const;

/** One `xsl:merge-key`: what gives an item's key, and how keys are ordered, as an `xsl:sort` key is. */
export interface MergeKey extends SortKey {
  /** What it says of how keys compare, as text, which every source must say alike (§15.4). */
  readonly comparisonSignature: AttributeValue<string>;
}

/**
 * What a key says of how keys compare, as text, from its `KEY_COMPARISON_ATTRIBUTES`: each trimmed, and a collation as
 * the absolute URI it resolves to. The default collation, where it is what orders the key, is not the same as that
 * collation named (§15.4).
 */
export function comparisonSignatureOf(
  comparisonAttributes: readonly (AttributeValue<string> | undefined)[],
  baseURI: string | undefined,
  defaultCollationURI: string
): AttributeValue<string> {
  return derivedValueOf(
    (...texts: (string | undefined)[]) => {
      const [lang, order, collation, caseOrder, dataType] = texts.map((text) => trimWhitespace(text));
      let effectiveCollation: string | undefined;
      if (collation !== undefined) effectiveCollation = absoluteURI(collation, baseURI) ?? collation;
      else if (usesDefaultCollation(lang, caseOrder)) effectiveCollation = `default ${defaultCollationURI}`;
      return [lang, order, effectiveCollation, caseOrder, dataType].join('|');
    },
    ...comparisonAttributes
  );
}

/** Whether the keys of every source say alike how they compare: known now when all they say is constant. */
export function createKeyOrderCheck(sources: readonly MergeSource[]): AttributeValue<boolean> {
  const signatures = sources.map(({ keys }) =>
    derivedValueOf((...texts: string[]) => texts.join(' '), ...keys.map((key) => key.comparisonSignature))
  );
  return derivedValueOf((...texts: string[]) => texts.every((text) => text === texts[0]), ...signatures);
}

/** What every kind of `xsl:merge-source` has. */
type MergeSourceConfig = Omit<MergeSource, 'inputs'>;

/** One `xsl:merge-source`: its name, its keys, and what gives its input sequences. */
export abstract class MergeSource {
  readonly name: string;
  readonly select: Expression;
  readonly keys: readonly MergeKey[];
  readonly sortsBeforeMerge: boolean;

  constructor({ name, select, keys, sortsBeforeMerge }: MergeSourceConfig) {
    this.name = name;
    this.select = select;
    this.keys = keys;
    this.sortsBeforeMerge = sortsBeforeMerge;
  }

  /** The input sequences: one, or one for each item or document the source iterates over, each waited for in turn. */
  abstract inputs(context: DynamicContext): Awaitable<XdmValue[]>;
}

/** A merge source of one input sequence, its `select`. */
export class SelectMergeSource extends MergeSource {
  inputs(context: DynamicContext): Awaitable<XdmValue[]> {
    return after(evaluateIn(this.select, context), (input) => [input]);
  }
}

/** A merge source with `for-each-item`: an input sequence for each item, `select` with the item as the focus. */
export class ForEachItemMergeSource extends MergeSource {
  readonly forEachItem: Expression;

  constructor(cfg: MergeSourceConfig, forEachItem: Expression) {
    super(cfg);
    this.forEachItem = forEachItem;
  }

  inputs(context: DynamicContext): Awaitable<XdmValue[]> {
    return after(evaluateIn(this.forEachItem, context), (items) =>
      mapIndexes(items.length, (index) => evaluateIn(this.select, context.focusOn(items, index)))
    );
  }
}

/** A merge source with `for-each-source`: an input sequence for each document its URIs give, `select` with it as the focus. */
export class ForEachSourceMergeSource extends MergeSource {
  /** What gives the URIs, as strings. */
  readonly forEachSource: Expression;
  readonly reader: SourceDocumentReader;

  constructor(cfg: MergeSourceConfig, forEachSource: Expression, reader: SourceDocumentReader) {
    super(cfg);
    this.forEachSource = forEachSource;
    this.reader = reader;
  }

  inputs(context: DynamicContext): Awaitable<XdmValue[]> {
    return after(evaluateIn(this.forEachSource, context), (uris) =>
      mapIndexes(uris.length, (index) => {
        const uri = (uris.at(index) as XdmAtomicValue).stringValue;
        return after(this.reader.read(uri, context), (document: XdmNode) =>
          evaluateIn(this.select, context.withFocus(document, index + 1, uris.length))
        );
      })
    );
  }
}
