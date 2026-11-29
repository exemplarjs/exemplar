import { type AsyncReaderLike, EVENT_TYPES, type EventLike, type ReaderLike } from './events.ts';

const { START_ELEMENT, END_ELEMENT, PROCESSING_INSTRUCTION, CHARACTERS, SPACE, CDATA, END_DOCUMENT, NEED_INPUT } =
  EVENT_TYPES;

const ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  '\t': '&#9;',
  '\n': '&#10;',
  '\r': '&#13;',
};

/** Escapes character data and attribute values as the suite's canonical form does. */
export function escapeCanonical(text: string): string {
  return text.replaceAll(/[&<>"\t\n\r]/g, (c) => ESCAPES[c] ?? c);
}

/** Writes a start tag from a name and its attributes, sorted by name. */
export function canonicalTag(name: string, attributes: readonly (readonly [string, string])[]): string {
  const written = attributes
    .toSorted(([a], [b]) => (a < b ? -1 : Number(a > b)))
    .map(([attribute, value]) => ` ${attribute}="${escapeCanonical(value)}"`);
  return `<${name}${written.join('')}>`;
}

/** Writes the start tag a reader is at, with its attributes sorted by name. */
function startTag(reader: ReaderLike): string {
  const attributes = Array.from(
    { length: reader.attributeCount() },
    (_, i) => [reader.attributeName(i), reader.attributeValue(i)] as const
  );
  return canonicalTag(reader.name(), attributes);
}

/** Writes one event in the first canonical form; comments, the DOCTYPE and skipped entities write nothing. */
export function write(reader: ReaderLike, event: number): string {
  switch (event) {
    case START_ELEMENT: {
      return startTag(reader);
    }
    case END_ELEMENT: {
      return `</${reader.name()}>`;
    }
    case CHARACTERS:
    case SPACE:
    case CDATA: {
      return escapeCanonical(reader.text());
    }
    case PROCESSING_INSTRUCTION: {
      return `<?${reader.piTarget()} ${reader.piData()}?>`;
    }
    default: {
      return '';
    }
  }
}

/** Reads a document to its end and returns it in the suite's first canonical form. */
export function canonicalOf(reader: ReaderLike): string {
  let out = '';
  for (let event = reader.next(); event !== END_DOCUMENT; event = reader.next()) out += write(reader, event);
  return out;
}

/** Reads a document with an asynchronous reader, awaiting `fill()` whenever it needs input. */
export async function canonicalOfAsync(reader: AsyncReaderLike): Promise<string> {
  let out = '';
  for (let event = reader.next(); event !== END_DOCUMENT; event = reader.next()) {
    // eslint-disable-next-line no-await-in-loop -- input arrives in order, each chunk before the next
    if (event === NEED_INPUT) await reader.fill();
    else out += write(reader, event);
  }
  return out;
}

/** Writes one event object in the first canonical form. */
export function writeEvent(event: EventLike): string {
  switch (event.type) {
    case START_ELEMENT: {
      const attributes = (event.attributes ?? []).map((a) => [a.toString(), a.value] as const);
      return canonicalTag(String(event.name), attributes);
    }
    case END_ELEMENT: {
      return `</${String(event.name)}>`;
    }
    case CHARACTERS:
    case SPACE:
    case CDATA: {
      return escapeCanonical(event.text ?? '');
    }
    case PROCESSING_INSTRUCTION: {
      return `<?${event.target ?? ''} ${event.data ?? ''}?>`;
    }
    default: {
      return '';
    }
  }
}
