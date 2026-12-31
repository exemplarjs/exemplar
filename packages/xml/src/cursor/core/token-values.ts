import type { Doctype } from '@/cursor/stream-reader';
import type { DeclarationStore } from '@/dtd/store';
import * as ScanFlag from '@/tokenizer/scan-flags';
import * as Token from '@/tokenizer/token';
import { type Tokenizer } from '@/tokenizer/tokenizer';
import { decodeReferences, normalizeLineEnds } from '@/util/normalize';
import { omitUndefined } from '@/util/objects';

/** The flags of line ends to normalize. */
const LINE_END_FLAGS = ScanFlag.CR | ScanFlag.NEL_OR_LS;

/** The text of `tokenizer`'s current token, normalized: character data, CDATA or a comment; a DOCTYPE's whole declaration; or `''` for any other token. */
export function tokenText(tokenizer: Tokenizer): string {
  const { kind } = tokenizer;
  if (kind === Token.DOCTYPE) {
    const declaration = tokenizer.buffer.slice(tokenizer.tokenStart, tokenizer.nextTokenStart);
    return normalizeLineEnds(declaration, tokenizer.version11);
  }
  if (kind !== Token.TEXT && kind !== Token.CDATA && kind !== Token.COMMENT) return '';
  const text = normalizedValue(tokenizer);
  return (tokenizer.valueFlags & ScanFlag.REFERENCE) === 0 ? text : decodeReferences(text);
}

/** The content of `tokenizer`'s current token, such as a PI's data, with its line ends normalized. */
export function normalizedValue(tokenizer: Tokenizer): string {
  const value = tokenizer.rawValue();
  return (tokenizer.valueFlags & LINE_END_FLAGS) === 0 ? value : normalizeLineEnds(value, tokenizer.version11);
}

/** The DOCTYPE `tokenizer` holds: its name, identifiers and internal subset, with the entities and notations `store` declares. */
export function doctypeOf(tokenizer: Tokenizer, store: DeclarationStore): Doctype {
  const { buffer, version11 } = tokenizer;
  const { publicId, systemId, subsetStart, subsetEnd } = tokenizer.doctype;
  const internalSubset =
    subsetStart < 0 ? undefined : normalizeLineEnds(buffer.slice(subsetStart, subsetEnd), version11);
  return {
    name: tokenizer.rawName(),
    ...omitUndefined({ publicId, systemId, internalSubset }),
    entities: [...store.generalEntities.values()],
    notations: [...store.notations.values()],
    processingInstructions: store.items.flatMap((item) =>
      item.kind === 'pi' ? [{ target: item.target, data: item.data }] : []
    ),
  };
}
