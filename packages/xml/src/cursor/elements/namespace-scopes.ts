import { fail, isIndex, outOfRange } from '@/cursor/internal';
import { ErrorCode } from '@/errors/codes';
import { matchesAt } from '@/tokenizer/scanner';
import type { Tokenizer } from '@/tokenizer/tokenizer';
import { codePointAt } from '@/util/chars';
import { isNameStartChar } from '@/util/names/names';
import { reservedBindingProblem, UNDECLARING_PROBLEM, XML_NAMESPACE } from '@/util/names/namespaces';

/** The binding of the empty prefix to no namespace, which holds until a default namespace is declared. */
const NO_DEFAULT_NAMESPACE = 1;
/** The first binding a document declares, after those of `xml` and the empty prefix. */
const FIRST_DECLARED = 2;

/**
 * Checks that the name with a colon at buffer indexes `[start, end)` is a QName (Namespaces [7]): one
 * colon, with an NCName on each side. `colon` and `colonCount` are what the scanner recorded for it.
 */
export function checkQName(tokenizer: Tokenizer, start: number, end: number, colon: number, colonCount: number): void {
  const buffer = tokenizer.buffer;
  const startsLocalName = isNameStartChar(codePointAt(buffer, colon + 1));
  if (colonCount > 1 || colon === start || colon === end - 1 || !startsLocalName)
    fail(tokenizer, ErrorCode.NS_QNAME, `${buffer.slice(start, end)} is not a qualified name`, start);
}

/**
 * The namespace scope of each open element. An element's scope is the bindings in force inside it:
 * those of its parent, plus its own `xmlns` declarations, which end with it.
 *
 * The bindings are a stack, the innermost last, each found by its index: a declaration pushes one,
 * and leaving its element pops it again. For each open element the class remembers how many there
 * were before it, so the element's own declarations are those from there on.
 */
export class NamespaceScopes {
  /** Each binding's prefix, `''` for the default namespace. */
  readonly #prefixes: string[] = ['xml', ''];
  /** Each binding's URI, `''` for no namespace. */
  readonly #uris: string[] = [XML_NAMESPACE, ''];
  /** How many bindings are in scope. */
  #count = FIRST_DECLARED;
  /** The innermost binding of the empty prefix: the default namespace. */
  #defaultBinding = NO_DEFAULT_NAMESPACE;
  /** For each open element, by depth: how many bindings there were before it declared any. */
  readonly #scopeStarts: number[] = [];
  /** For each open element with a prefix, by depth: the binding its prefix resolved to. */
  readonly #elementBindings: number[] = [];
  /** How many bindings there were before the last element was left, for a call that then fails to put them back. */
  #previousCount = 0;

  /** Opens the scope of the element at depth `elementDepth`, which has declared nothing yet. */
  enter(elementDepth: number): void {
    this.#scopeStarts[elementDepth] = this.#count;
  }

  /** Applies a declaration of the element being read, checked against Namespaces §3; `errorIndex` is where to report it. */
  declare(tokenizer: Tokenizer, version11: boolean, prefix: string, uri: string, errorIndex: number): void {
    const problem = reservedBindingProblem(prefix, uri);
    if (problem !== undefined) fail(tokenizer, ErrorCode.NS_RESERVED, problem, errorIndex);
    if (prefix !== '' && uri === '' && !version11)
      fail(tokenizer, ErrorCode.NS_UNDECLARED_PREFIX, UNDECLARING_PROBLEM, errorIndex);
    if (prefix === '') this.#defaultBinding = this.#count;
    this.#prefixes[this.#count] = prefix;
    this.#uris[this.#count] = uri;
    this.#count++;
  }

  /** The innermost binding of the prefix at `[start, end)` in a text, or -1 if it isn't bound. */
  #findBinding(text: string, start: number, end: number): number {
    for (let binding = this.#count - 1; binding >= 0; binding--) {
      const prefix = this.#prefixes[binding] as string;
      if (prefix.length === end - start && matchesAt(text, start, prefix)) return binding;
    }
    return -1;
  }

  /** The binding of the prefix at `[start, end)` in a text; throws NS_UNBOUND_PREFIX at buffer index `errorIndex` if it isn't bound. */
  resolvePrefix(tokenizer: Tokenizer, text: string, start: number, end: number, errorIndex: number): number {
    const binding = this.#findBinding(text, start, end);
    if (binding < 0 || this.#uris[binding] === '')
      fail(tokenizer, ErrorCode.NS_UNBOUND_PREFIX, `The prefix ${text.slice(start, end)} is not bound`, errorIndex);
    return binding;
  }

  /** Checks the start tag's prefixed name as a QName, and resolves its prefix for the element at `elementDepth`. */
  bindElement(tokenizer: Tokenizer, elementDepth: number): void {
    const { buffer, nameStart, nameFirstColon } = tokenizer;
    checkQName(tokenizer, nameStart, tokenizer.nameEnd, nameFirstColon, tokenizer.nameColonCount);
    if (nameFirstColon - nameStart === 'xmlns'.length && matchesAt(buffer, nameStart, 'xmlns'))
      fail(tokenizer, ErrorCode.NS_RESERVED, 'An element must not have the prefix xmlns', nameStart);
    this.#elementBindings[elementDepth] = this.resolvePrefix(tokenizer, buffer, nameStart, nameFirstColon, nameStart);
  }

  /** The namespace URI of a binding; `''` when there is none, as after a prefix that isn't bound. */
  uri(binding: number): string {
    return this.#uris[binding] ?? '';
  }

  /** The bindings the open elements declare, prefix to URI, the innermost of each prefix winning; `''` is the default namespace. */
  inScope(): Map<string, string> {
    const scope = new Map<string, string>();
    for (let binding = FIRST_DECLARED; binding < this.#count; binding++)
      scope.set(this.#prefixes[binding] as string, this.uri(binding));
    return scope;
  }

  /** How many namespaces the innermost open element, at depth `elementDepth`, declares; 0 for -1, no element. */
  declaredCount(elementDepth: number): number {
    return elementDepth < 0 ? 0 : this.#count - (this.#scopeStarts[elementDepth] as number);
  }

  /** The prefix the element at depth `elementDepth` binds in its declaration `declarationIndex`; `''` for the default namespace. */
  declaredPrefix(elementDepth: number, declarationIndex: number): string {
    return this.#prefixes[this.#bindingOfDeclaration(elementDepth, declarationIndex)] as string;
  }

  /** The namespace URI the element at depth `elementDepth` binds in its declaration `declarationIndex`. */
  declaredURI(elementDepth: number, declarationIndex: number): string {
    return this.uri(this.#bindingOfDeclaration(elementDepth, declarationIndex));
  }

  /** The binding of an element's declaration `declarationIndex`; throws a RangeError unless that is below its declaration count. */
  #bindingOfDeclaration(elementDepth: number, declarationIndex: number): number {
    if (!isIndex(declarationIndex) || declarationIndex >= this.declaredCount(elementDepth)) {
      return outOfRange('Namespace', declarationIndex);
    }
    return (this.#scopeStarts[elementDepth] as number) + declarationIndex;
  }

  /** The namespace URI of the open element at depth `elementDepth`: its prefix's binding, or the default namespace. */
  elementURI(elementDepth: number, prefixed: boolean): string {
    // An unprefixed element's binding is the default namespace, unchanged until it ends.
    return this.uri(prefixed ? (this.#elementBindings[elementDepth] as number) : this.#defaultBinding);
  }

  /** Closes the scope of the element at depth `elementDepth`, which has ended. */
  leave(elementDepth: number): void {
    this.#previousCount = this.#count;
    this.#count = this.#scopeStarts[elementDepth] as number;
    if (this.#defaultBinding >= this.#count) this.#defaultBinding = this.#findBinding('', 0, 0);
  }

  /** Puts back the scope of the element last left, for a call that then failed. */
  reenter(): void {
    this.#count = this.#previousCount;
    this.#defaultBinding = this.#findBinding('', 0, 0);
  }
}
