import { XML_NAMESPACE } from '@exemplarjs/xml/internal';

/** The prefix of the names fixup makes for a namespace with no prefix of its own to use. */
const GENERATED_PREFIX = 'ns';

/** What marks a document among the open elements, where an element has the count of bindings made outside it. */
const DOCUMENT_MARK = -1;

/**
 * The namespace bindings in scope while content is constructed, for namespace fixup. Each binding is a
 * prefix and a URI, innermost last; each open element or document has a mark saying where its own
 * bindings begin, and says whether its children inherit them (`inherit-namespaces="no"` says not).
 *
 * ```ts
 * const mark = scope.enterElement();
 * scope.bind('p', 'urn:p'); // declared on the element, from `mark` on
 * scope.lookup('p'); // 'urn:p'
 * scope.leave(); // the binding goes with the element
 * ```
 */
export class NamespaceScope {
  /** The prefix and the URI of each binding, innermost last. */
  readonly prefixes: string[] = [];
  readonly uris: string[] = [];
  /** For each open element, how many bindings there were when it started; `DOCUMENT_MARK` for a document. */
  readonly #marks: number[] = [];
  /** The levels, outermost first, of the open elements whose children do not inherit their bindings. */
  readonly #detachedLevels: number[] = [];

  /** How many elements and documents are open. */
  get depth(): number {
    return this.#marks.length;
  }

  /** Whether what is being written is the content of a document, or of no node, and of no element. */
  get isAtDocument(): boolean {
    const marks = this.#marks;
    return marks.length === 0 || marks.at(-1) === DOCUMENT_MARK;
  }

  /** Whether some open element keeps its bindings from its children. */
  get hasDetachedElements(): boolean {
    return this.#detachedLevels.length > 0;
  }

  /** Opens a document, which makes no bindings of its own. */
  enterDocument(): void {
    this.#marks.push(DOCUMENT_MARK);
  }

  /** Opens an element; gives the mark where its own bindings begin. */
  enterElement(): number {
    const mark = this.prefixes.length;
    this.#marks.push(mark);
    return mark;
  }

  /** Closes the innermost element or document, and an element's bindings go out of scope. */
  leave(): void {
    const marks = this.#marks;
    const detachedLevels = this.#detachedLevels;
    if (detachedLevels.at(-1) === marks.length - 1) detachedLevels.pop();
    const mark = marks.pop() as number;
    if (mark === DOCUMENT_MARK || this.prefixes.length === mark) return;
    this.prefixes.length = mark;
    this.uris.length = mark;
  }

  /** Says that the children of the innermost open element do not inherit its bindings. */
  detach(): void {
    const level = this.#marks.length - 1;
    if (this.#detachedLevels.at(-1) !== level) this.#detachedLevels.push(level);
  }

  /** The namespace a prefix is bound to: `''` for no default namespace, undefined for an unbound prefix. */
  lookup(prefix: string): string | undefined {
    const prefixes = this.prefixes;
    for (let index = prefixes.length - 1; index >= 0; index--) {
      if (prefixes[index] === prefix) return this.uris[index];
    }
    if (prefix === '') return '';
    return prefix === 'xml' ? XML_NAMESPACE : undefined;
  }

  /** Binds a prefix on the innermost open element; gives where the binding is. */
  bind(prefix: string, namespaceURI: string): number {
    this.uris.push(namespaceURI);
    return this.prefixes.push(prefix) - 1;
  }

  /** Removes the binding of a prefix that the innermost element, whose bindings begin at `mark`, made itself. */
  unbind(prefix: string, mark: number): void {
    const bindingIndex = this.prefixes.indexOf(prefix, mark);
    if (bindingIndex === -1) return;
    this.prefixes.splice(bindingIndex, 1);
    this.uris.splice(bindingIndex, 1);
  }

  /** Rebinds the binding at an index to another namespace, and the namespace it had to a new prefix made from its own; gives that prefix. */
  reassign(bindingIndex: number, namespaceURI: string): string {
    const prefix = this.prefixes[bindingIndex] as string;
    const displaced = this.uris[bindingIndex] as string;
    this.uris[bindingIndex] = namespaceURI;
    const renamed = this.findUnboundPrefix(`${prefix === '' ? GENERATED_PREFIX : prefix}_`, 0);
    this.bind(renamed, displaced);
    return renamed;
  }

  /** Binds a prefix on the innermost open element unless that binding already reaches it. */
  namespace(prefix: string, namespaceURI: string): void {
    if (this.lookup(prefix) !== namespaceURI || !this.isInherited(prefix)) this.bind(prefix, namespaceURI);
  }

  /** Whether the binding of a prefix reaches the innermost open element: one made by an element whose children do not inherit does not. */
  isInherited(prefix: string): boolean {
    if (!this.hasDetachedElements) return true;
    const bindingIndex = this.prefixes.lastIndexOf(prefix);
    const marks = this.#marks;
    for (let level = marks.length - 1; level >= 0; level--) {
      const mark = marks[level] as number;
      if (mark !== DOCUMENT_MARK && mark <= bindingIndex)
        return level === marks.length - 1 || !this.#detachedLevels.includes(level);
    }
    return true;
  }

  /** The first prefix made of a stem and a number, counting from `first`, that is not bound. */
  findUnboundPrefix(stem: string, first: number): string {
    let number = first;
    while (this.lookup(`${stem}${number}`) !== undefined) number++;
    return `${stem}${number}`;
  }

  /** A prefix bound to a namespace: one in scope, or a new one bound on the innermost element, made from the one wanted when it is taken. */
  findOrDeclarePrefix(namespaceURI: string, preferredPrefix: string): string {
    const prefixes = this.prefixes;
    for (let index = prefixes.length - 1; index >= 0; index--) {
      const prefix = prefixes[index] as string;
      if (this.uris[index] === namespaceURI && prefix !== '' && this.lookup(prefix) === namespaceURI) {
        this.namespace(prefix, namespaceURI);
        return prefix;
      }
    }
    const prefix =
      preferredPrefix === ''
        ? this.findUnboundPrefix(GENERATED_PREFIX, 0)
        : this.findUnboundPrefix(`${preferredPrefix}_`, 1);
    this.bind(prefix, namespaceURI);
    return prefix;
  }

  /** Undeclares, on the innermost element, whose bindings begin at `mark`, each binding in scope that does not reach it. */
  undeclareDetached(mark: number): void {
    const prefixes = this.prefixes;
    for (let index = mark - 1; index >= 0; index--) {
      const prefix = prefixes[index] as string;
      // Only the innermost binding of a prefix counts, and one the element makes itself stands.
      const isInnermost = !prefixes.includes(prefix, index + 1);
      if (isInnermost && this.uris[index] !== '' && !this.isInherited(prefix)) this.bind(prefix, '');
    }
  }
}
