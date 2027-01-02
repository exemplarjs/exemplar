import type { ElementStack } from './element-stack.ts';

/** An `xml:` attribute of an open element. */
interface XmlAttribute {
  readonly elementDepth: number;
  /** Its element's serial number, which is no longer open once the element has ended. */
  readonly serial: number;
  /** The qualified name. */
  readonly name: string;
  readonly value: string;
}

/**
 * The `xml:` attributes of the open elements, such as `xml:lang` and `xml:base`, which an element
 * canonicalized on its own takes on from its ancestors. Few elements have any, so the start tags
 * read add nothing here unless they have some, and an attribute stays until another takes its place.
 */
export class XmlAttributeScopes {
  readonly #elements: ElementStack;
  /** The `xml:` attributes recorded, their elements outermost first. */
  readonly #xmlAttributes: XmlAttribute[] = [];

  constructor(elements: ElementStack) {
    this.#elements = elements;
  }

  /** Records an `xml:` attribute of the element at `elementDepth`, in place of those of elements that have ended there or below. */
  recordXmlAttribute(elementDepth: number, name: string, value: string): void {
    const serial = this.#elements.serials[elementDepth] as number;
    const xmlAttributes = this.#xmlAttributes;
    let last = xmlAttributes.at(-1);
    while (last !== undefined && last.elementDepth >= elementDepth && last.serial !== serial) {
      xmlAttributes.pop();
      last = xmlAttributes.at(-1);
    }
    xmlAttributes.push({ elementDepth, serial, name, value });
  }

  /** The attributes of the open elements from `startDepth` to above `elementDepth`, outermost first, as qualified name and value. */
  ancestorAttributes(elementDepth: number, startDepth = 0): [string, string][] {
    const { serials } = this.#elements;
    return this.#xmlAttributes
      .filter(
        ({ elementDepth: depth, serial }) => depth >= startDepth && depth < elementDepth && serial === serials[depth]
      )
      .map(({ name, value }) => [name, value]);
  }
}
