import * as EventCode from '@/cursor/event-codes';
import type { DocumentValidator, ValidationContext } from '@/cursor/validation';
import type { DeclarationStore } from '@/dtd/store';

/** Whether an element declaration's content model gives element content: children, not EMPTY, ANY or Mixed (XML 1.0 [46]). */
export function hasElementContent(content: string): boolean {
  return content.startsWith('(') && !content.startsWith('(#PCDATA');
}

/** Does nothing, for the events a marker of element content passes over. */
function ignore(): void {}

/** Has whitespace in element content reported as SPACE, as the JDK's non-validating parsers do (§2.10); undefined when the DTD declares none. */
export function createElementContentMarker(
  store: DeclarationStore,
  context: ValidationContext
): DocumentValidator | undefined {
  const elementContentNames = new Set<string>();
  for (const { name, content } of store.elements.values())
    if (hasElementContent(content)) elementContentNames.add(name);
  if (elementContentNames.size === 0) return undefined;
  /** Whether each open element has element content, innermost last. */
  const elementContentStack: boolean[] = [];
  return {
    dtd: ignore,
    startElement() {
      elementContentStack.push(elementContentNames.has(context.reader.name()));
    },
    endElement() {
      elementContentStack.pop();
    },
    text(event) {
      // Whitespace written as character references is character data, not whitespace in element content.
      const mayBeSpace = event === EventCode.CHARACTERS && elementContentStack.at(-1) === true;
      return mayBeSpace && context.reader.isWhitespace() && !context.textHasReferences();
    },
    markup: ignore,
    entity: ignore,
    endDocument: ignore,
  };
}
