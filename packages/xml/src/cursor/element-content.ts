import type { DeclarationStore } from '@/dtd/store';
import { EventType } from './event-type.ts';
import type { DocumentValidator, ValidationContext } from './validation.ts';

const { CHARACTERS } = EventType;

/** Whether an element declaration's content model gives element content: children, not EMPTY, ANY or Mixed (XML 1.0 [46]). */
export function hasElementContent(content: string): boolean {
  return content.startsWith('(') && !content.startsWith('(#PCDATA');
}

/**
 * Reports whitespace in element content as SPACE without validating, as the JDK's non-validating
 * SAX and DOM parsers do once they have read the DTD (XML §2.10); it checks nothing else.
 */
class ElementContentMarker implements DocumentValidator {
  readonly #context: ValidationContext;
  /** The names of the elements the DTD gives element content. */
  readonly #elementContentNames: ReadonlySet<string>;
  /** Whether each open element has element content, innermost last. */
  readonly #openElementContent: boolean[] = [];

  constructor(context: ValidationContext, elementContentNames: ReadonlySet<string>) {
    this.#context = context;
    this.#elementContentNames = elementContentNames;
  }

  dtd(): void {}

  startElement(): void {
    this.#openElementContent.push(this.#elementContentNames.has(this.#context.reader.name()));
  }

  endElement(): void {
    this.#openElementContent.pop();
  }

  text(event: EventType): boolean {
    // Whitespace written as character references is character data, not whitespace in element content.
    if (event !== CHARACTERS || this.#openElementContent.at(-1) !== true) return false;
    return this.#context.reader.isWhitespace() && !this.#context.textHasReferences();
  }

  markup(): void {}

  entity(): void {}

  endDocument(): void {}
}

/** A marker of whitespace in element content for a document whose DTD declares an element that has it; undefined for any other. */
export function createElementContentMarker(
  store: DeclarationStore,
  context: ValidationContext
): DocumentValidator | undefined {
  const elementContentNames = new Set<string>();
  for (const { name, content } of store.elements.values())
    if (hasElementContent(content)) elementContentNames.add(name);
  return elementContentNames.size === 0 ? undefined : new ElementContentMarker(context, elementContentNames);
}
