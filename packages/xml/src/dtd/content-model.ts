import { ErrorCode } from '@/errors/codes';
import { Char } from '@/util/chars';
import type { DtdInput, Frame } from './input.ts';

/** Reads a mixed or children content model (§3.2.1, §3.2.2), returned without whitespace. */
export function readContentModel(input: DtdInput): string {
  const startFrame = input.currentFrame();
  input.expect(Char.LEFT_PAREN, ErrorCode.WF_DECLARATION, 'Expected EMPTY, ANY or (');
  input.acceptWhitespace();
  return input.accept('#PCDATA') ? readMixedContent(input, startFrame) : readGroup(input, startFrame);
}

/** `(#PCDATA | a | b)*` or `(#PCDATA)`, after its `(#PCDATA`. */
function readMixedContent(input: DtdInput, startFrame: Frame): string {
  let choices = '';
  input.acceptWhitespace();
  while (input.accept('|')) {
    input.acceptWhitespace();
    choices += `|${input.readQName('an element name')}`;
    input.acceptWhitespace();
  }
  const message = 'Expected ) to end the mixed content model';
  input.expectInSameEntity(Char.RIGHT_PAREN, ErrorCode.WF_DECLARATION, message, startFrame, 'A group');
  const star = input.accept('*') ? '*' : '';
  if (choices !== '' && star === '')
    input.fail(ErrorCode.WF_DECLARATION, 'Mixed content with element names must end in )*');
  return `(#PCDATA${choices})${star}`;
}

/** A choice or sequence after its opening parenthesis, with its repetition (§3.2.1 [49], [50]). */
function readGroup(input: DtdInput, startFrame: Frame): string {
  const particles = [readParticle(input)];
  let separator: string | undefined;
  input.acceptWhitespace();
  while (input.currentChar() !== Char.RIGHT_PAREN) {
    // The first separator, `|` or `,`, decides which the group takes.
    separator ??= input.startsWith('|') ? '|' : ',';
    if (!input.accept(separator)) input.fail(ErrorCode.WF_DECLARATION, 'Expected |, , or ) in the content model');
    input.acceptWhitespace();
    particles.push(readParticle(input));
    input.acceptWhitespace();
  }
  input.checkSameEntity(startFrame, 'A group');
  input.advance();
  return `(${particles.join(separator)})${readRepetition(input)}`;
}

/** One content particle: a name or a nested group, with its repetition (§3.2.1 [48]). */
function readParticle(input: DtdInput): string {
  const startFrame = input.currentFrame();
  if (!input.accept('(')) return `${input.readQName('an element name or (')}${readRepetition(input)}`;
  input.acceptWhitespace();
  if (input.startsWith('#PCDATA')) input.fail(ErrorCode.WF_DECLARATION, '#PCDATA may only start the outer group');
  return readGroup(input, startFrame);
}

/** An optional `?`, `*` or `+`. */
function readRepetition(input: DtdInput): string {
  // eslint-disable-next-line prefer-code-point -- a code unit, or -1 at the end, which is no sign
  const sign = String.fromCharCode(input.currentChar());
  return '?*+'.includes(sign) && input.accept(sign) ? sign : '';
}
