import { grown } from '@exemplarjs/xml/internal';
import type { NameTable } from './name-table.ts';

/** What a wildcard keeps for each name code: not asked yet, the name matches, or it does not. */
const UNKNOWN = 0;
const MATCH = 1;
const NO_MATCH = 2;

/** A namespace URI and local name, as a QName and an XdmNode both give them. */
export interface ExpandedName {
  readonly namespaceURI: string;
  readonly localName: string;
}

/**
 * A wildcard name, as XPath writes `*:title` and `p:*`: any name with one local name, or any name
 * in one namespace. A NodeTest that carries one keeps the nodes whose names match it.
 *
 * ```ts
 * const titles = NameWildcard.withLocalName('title');
 * axisIterator(tree, 0, Axis.DESCENDANT, { kind: NodeKind.ELEMENT, name: ANY_NAME, wildcard: titles });
 * ```
 *
 * Names are tested by their codes in a name table. Each code is asked the first time a node with
 * it is met and the answer kept for that table, so no table is read through to test a name.
 */
export class NameWildcard {
  /** The local name every matching name has; undefined for a wildcard of a namespace. */
  readonly localName: string | undefined;
  /** The namespace URI every matching name has; undefined for a wildcard of a local name. */
  readonly namespaceURI: string | undefined;
  /** The table the answers in hand are for, and the answers kept for other tables, as source and built trees alternate. */
  #answerNames: NameTable | undefined;
  #answers: Uint8Array = new Uint8Array(0);
  #answersByTable: WeakMap<NameTable, Uint8Array> | undefined;

  private constructor(localName: string | undefined, namespaceURI: string | undefined) {
    this.localName = localName;
    this.namespaceURI = namespaceURI;
  }

  /** `*:local`: any name with a local name, in any namespace or none. */
  static withLocalName(localName: string): NameWildcard {
    return new NameWildcard(localName, undefined);
  }

  /** `p:*`: any name in a namespace, `''` for no namespace. */
  static inNamespace(namespaceURI: string): NameWildcard {
    return new NameWildcard(undefined, namespaceURI);
  }

  /** Whether a name matches. */
  matchesName(name: ExpandedName): boolean {
    return this.localName === undefined ? name.namespaceURI === this.namespaceURI : name.localName === this.localName;
  }

  /** Whether the name a code of a table stands for matches; the answer is kept for the table. */
  matches(names: NameTable, code: number): boolean {
    if (names !== this.#answerNames) this.#switchTo(names);
    if (code >= this.#answers.length) this.#answers = grown(this.#answers, names.size);
    const answers = this.#answers;
    let answer = answers[code];
    if (answer === UNKNOWN) answers[code] = answer = this.matchesName(names.qName(code)) ? MATCH : NO_MATCH;
    return answer === MATCH;
  }

  /** Puts away the answers for the table in hand and takes up those for another, made empty when it has none yet. */
  #switchTo(names: NameTable): void {
    this.#answersByTable ??= new WeakMap();
    const byTable = this.#answersByTable;
    if (this.#answerNames !== undefined) byTable.set(this.#answerNames, this.#answers);
    this.#answerNames = names;
    this.#answers = byTable.get(names) ?? new Uint8Array(names.size);
  }

  /** Whether any name a table holds matches, found without reading through the table. */
  anyNameMatches(names: NameTable): boolean {
    const { localName } = this;
    return localName === undefined
      ? names.containsNamespace(this.namespaceURI as string)
      : names.containsLocalName(localName);
  }
}
