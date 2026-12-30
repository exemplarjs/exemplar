import { PREDEFINED_ENTITIES } from '@/util/references';
import { WHITESPACE_CLASS } from '@/util/whitespace';
import { CDATA_OPEN_LENGTH } from './syntax.ts';

const PREDEFINED_NAMES = [...PREDEFINED_ENTITIES.keys()].join('|');
/** The most letters a predefined entity's name has. */
const PREDEFINED_NAME_LENGTH = 'quot'.length;

/** What to look for in each part of a token, by what opens the part: its end, or the opening of a part inside it. */
const DELIMITERS: Readonly<Record<string, RegExp>> = {
  // Up to markup, or a reference to an entity that isn't predefined. A reference cut short waits for the rest.
  text: new RegExp(`<|&(?!#|(?:${PREDEFINED_NAMES});|[a-z]{0,${PREDEFINED_NAME_LENGTH}}$)`, 'g'),
  // The rest of that reference: up to its `;`, or to what shows that it is malformed.
  '&': new RegExp(`[;<&]|${WHITESPACE_CLASS}`, 'g'),
  // The start of a markup token, which tells what kind it is.
  markup: /<!--|<!\[CDATA\[|<!DOCTYPE|<[?/]|<(?=[^!])/g,
  // A start tag, or a declaration in the internal subset.
  '<': /[>"']/g,
  '</': />/g,
  '<!DOCTYPE': /[>"'[]/g,
  // The internal subset, where a `<!` that doesn't open a comment opens a declaration.
  '[': /\]|<!--|<\?|<(?=!-?[^-])/g,
  '"': /"/g,
  "'": /'/g,
  '<!--': /--/g,
  '<![CDATA[': /\]\]>/g,
  '<?': /\?>/g,
};

/** The most characters of a delimiter that can have arrived without its last. */
const PARTIAL_DELIMITER_LENGTH = CDATA_OPEN_LENGTH - 1;

/**
 * Tells whether an unfinished token may have ended, looking once at each piece of text that arrives.
 *
 * It remembers which parts of the token are open, as the `>` in `<a b=">">` ends the tag only outside the
 * value. It must open and close them where the scans do: missing an end would keep an event back.
 */
export class TokenEndDetector {
  /** The parts of the token that are open, by what opened them, the innermost last. */
  readonly #openParts: string[];
  /** The text not searched yet, after what may be the start of a delimiter. */
  #unsearched: string;

  /** Starts on a token, given the text of it that has arrived. */
  constructor(text: string) {
    this.#openParts = text.startsWith('<') ? [] : ['text'];
    this.#unsearched = text;
  }

  /** Adds the text that comes next. */
  append(chunk: string): void {
    this.#unsearched += chunk;
  }

  /** Searches the text added, and returns whether the token may have ended in it. */
  mayHaveEnded(): boolean {
    const text = this.#unsearched;
    const openParts = this.#openParts;
    let pos = 0;
    for (;;) {
      const part = openParts.at(-1) ?? 'markup';
      const pattern = DELIMITERS[part] as RegExp;
      pattern.lastIndex = pos;
      const delimiter = pattern.exec(text)?.[0];
      if (delimiter === undefined) break;
      // Text ends at markup, or with the reference it runs into.
      if (part === '&' || (part === 'text' && delimiter === '<')) return true;
      pos = pattern.lastIndex;
      if (delimiter !== part && delimiter in DELIMITERS) openParts.push(delimiter);
      else openParts.pop();
      if (openParts.length === 0) return true;
    }
    this.#unsearched = text.slice(Math.max(pos, text.length - PARTIAL_DELIMITER_LENGTH));
    return false;
  }
}
