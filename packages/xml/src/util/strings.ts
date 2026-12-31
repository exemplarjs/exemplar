import { Char } from './chars.ts';

const BYTE_ORDER_MARK = String.fromCodePoint(Char.BYTE_ORDER_MARK);

/**
 * Copies a string so that it no longer holds the input chunk it was sliced from. A slice can be a view
 * of its parent, which keeps the parent's memory alive: V8 makes one of 13 characters or more,
 * JavaScriptCore of any length, so every string is copied.
 */
export function copyString(text: string): string {
  if (text === '') return text;
  // Joining gives a string that still refers to its parts, and JavaScriptCore slices straight through it.
  const padded = text + ' ';
  // Reading a character writes the joined string out apart from the input; the result is used, or an
  // optimizing compiler drops the read. The slice is then a view of that copy.
  return padded.charCodeAt(0) >= 0
    ? padded.slice(0, -1)
    : /* v8 ignore next -- a character code is never negative */ text;
}

/** Text without the byte order mark, U+FEFF, it may start with. */
export function withoutByteOrderMark(text: string): string {
  return text.startsWith(BYTE_ORDER_MARK) ? text.slice(1) : text;
}

/** The most strings `copyStringsInGroups` joins at once. */
const COPY_GROUP_SIZE = 4096;
/** The most characters it joins at once: a copy holds its whole group, so a kept short string holds little. */
const COPY_GROUP_LENGTH = 65_536;

/**
 * Replaces `strings[from]` up to `strings[to]` with copies that hold none of the text they were sliced from,
 * joining each group of them once and slicing the joined text back apart, which is cheaper than copying each.
 */
export function copyStringsInGroups(strings: string[], from = 0, to = strings.length): void {
  let groupStart = from;
  while (groupStart < to) {
    let end = groupStart;
    let length = 0;
    while (end < to && end - groupStart < COPY_GROUP_SIZE) {
      const next = length + (strings[end] as string).length;
      if (next > COPY_GROUP_LENGTH) break;
      length = next;
      end++;
    }
    // A string alone, or too long for a group, is copied by itself: joining one string gives it back as it is.
    if (end - groupStart <= 1) {
      strings[groupStart] = copyString(strings[groupStart] as string);
      groupStart++;
      continue;
    }
    const joined = strings.slice(groupStart, end).join('');
    let start = 0;
    for (let i = groupStart; i < end; i++) {
      const next = start + (strings[i] as string).length;
      strings[i] = joined.slice(start, next);
      start = next;
    }
    groupStart = end;
  }
}
