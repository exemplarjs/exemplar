import type { XdmValue } from '@exemplarjs/xdm';
import type { TranslatedRegex } from '@exemplarjs/xml/internal';
import type { FunctionDefinition } from '@/functions/function-library';
import { ResultTreeWriter } from '@/functions/result-tree-writer';
import { defineWithFlags, segments } from './compiled-regex.ts';

/** A group that took part in a match: its number and the span it matched. */
interface MatchedGroup {
  readonly number: number;
  readonly start: number;
  readonly end: number;
  readonly children: MatchedGroup[];
}

/**
 * The groups of a match nested as the pattern nests them. Groups that matched nothing are left
 * out; a group that matched sits in groups that all matched too.
 */
function nestedGroups(match: RegExpExecArray, parents: readonly number[]): MatchedGroup[] {
  const top: MatchedGroup[] = [];
  const made = new Map<number, MatchedGroup>();
  for (let number = 1; number < parents.length; number++) {
    const span = match.indices?.[number];
    if (span === undefined) continue;
    const parent = parents[number] as number;
    const group: MatchedGroup = { number, start: span[0], end: span[1], children: [] };
    (made.get(parent)?.children ?? top).push(group);
    made.set(number, group);
  }
  return top;
}

/** Writes the result of `analyze-string`. */
class AnalysisWriter extends ResultTreeWriter {
  /**
   * `fn:analyze-string` (F&O §5.6.6): the input split into `fn:match` and `fn:non-match` elements,
   * the groups of each match as nested `fn:group` elements numbered by `nr`, all under one
   * `fn:analyze-string-result` element with no parent.
   */
  write(input: string, translated: TranslatedRegex): XdmValue {
    this.startRootElement('analyze-string-result');
    for (const { from, match } of segments(translated.withIndices, input)) {
      const end = match?.index ?? input.length;
      if (from < end) {
        this.startElement('non-match');
        this.builder.text(input.slice(from, end));
        this.builder.endElement();
      }
      if (match === undefined) break;
      this.startElement('match');
      this.#writeContent(input, end, end + match[0].length, nestedGroups(match, translated.groupParents));
      this.builder.endElement();
    }
    this.builder.endElement();
    return this.finish();
  }

  /** A stretch of the input, with the groups within it as `fn:group` elements. */
  #writeContent(input: string, start: number, end: number, groups: readonly MatchedGroup[]): void {
    let from = start;
    for (const group of groups) {
      this.builder.text(input.slice(from, group.start));
      this.startElement('group');
      this.attribute('nr', String(group.number));
      this.#writeContent(input, group.start, group.end, group.children);
      this.builder.endElement();
      from = group.end;
    }
    this.builder.text(input.slice(from, end));
  }
}

/** `fn:analyze-string`. */
export const ANALYZE_STRING_FUNCTIONS: readonly FunctionDefinition[] = [
  defineWithFlags(
    'fn:analyze-string($input as xs:string?, $pattern as xs:string, $flags? as xs:string) as element(fn:analyze-string-result)',
    'refused',
    ([input], regex) => new AnalysisWriter().write(input, regex)
  ),
];
