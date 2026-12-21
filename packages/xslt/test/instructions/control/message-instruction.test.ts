import { describe, expect, it } from 'vitest';
import type { XsltMessage } from '@/index';
import {
  codeOf,
  createCollectingListener,
  rootTemplate,
  transform,
  transformWithPromises,
} from '../../helpers/transform.ts';

/** The messages a rule for the document sends while it runs over `source`, and the result or the error code. */
function messagesOf(body: string, source = '<doc/>'): { messages: XsltMessage[]; result: unknown } {
  const { listener, messages } = createCollectingListener();
  const result = codeOf(() => transform(rootTemplate(body), source, { listener })) ?? 'finished';
  return { messages, result };
}

/** The text of each message a rule for the document sends. */
function textsOf(body: string, source = '<doc/>'): string[] {
  return messagesOf(body, source).messages.map(({ text }) => text);
}

describe('the document xsl:message makes (XSLT §23.1)', () => {
  it('holds what select gives, then the content, with a space between adjacent atomic values', () => {
    const body = `<xsl:message select="1, 2"><xsl:sequence select="3"/>x<xsl:sequence select="4, 5"/></xsl:message>`;
    expect(textsOf(body)).toEqual(['1 2 3x4 5']);
  });

  it('copies nodes, and flattens arrays into their members', () => {
    const body = `<xsl:message select="doc, [1, [2, 3]]"><xsl:comment>not text</xsl:comment><e>t</e></xsl:message>`;
    expect(textsOf(body, '<doc>d</doc>')).toEqual(['d1 2 3t']);
  });

  it('holds what a document cannot hold as text: an attribute by its value, a map as the adaptive method writes it', () => {
    expect(textsOf(`<xsl:message select="doc/@a"/>`, '<doc a="v"/>')).toEqual(['v']);
    expect(textsOf(`<xsl:message select="map { 'k': 1 }"/>`)).toEqual(['map{"k":1}']);
  });

  it('gives the listener the content as items, and a message that does not terminate with the default code', () => {
    const [message] = messagesOf(`<xsl:message select="1, 'a'"/>`).messages;
    expect([message?.content.length, message?.terminate, message?.errorCode]).toEqual([2, false, 'XTMM9000']);
  });
});

describe('xsl:message with terminate (XSLT §23.1)', () => {
  it('raises its error code after it has given the listener the message', () => {
    const { messages, result } = messagesOf(
      `<xsl:message terminate="{'yes'}" error-code="f:Stop">stopped</xsl:message>`
    );
    expect([messages.map(({ terminate }) => terminate), result]).toEqual([[true], 'Q{urn:f}Stop']);
  });

  it('raises XTMM9000 with its own description for a message with no text, whether or not it is reported', () => {
    const body = `<xsl:try><xsl:message terminate="yes"/><xsl:catch select="string($err:code), $err:description != ''"/></xsl:try>`;
    expect(transform(rootTemplate(body), '<doc/>', { listener: {} })).toBe('err:XTMM9000 true');
    expect(messagesOf(body).result).toBe('finished');
  });

  it('does not terminate for terminate="no", and raises XTDE0030 for a computed value that is neither', () => {
    expect(messagesOf('<xsl:message terminate="no">go on</xsl:message>done').result).toBe('finished');
    expect(messagesOf(`<xsl:message terminate="{'maybe'}"/>`).result).toBe('XTDE0030');
  });

  it('sends nothing to a listener with no message handler, and runs on', () => {
    expect(transform(rootTemplate(`<xsl:message select="'unheard'"/>done`), '<doc/>', { listener: {} })).toBe('done');
  });

  it('awaits async content', async () => {
    const { listener, messages } = createCollectingListener();
    const body = `<xsl:message select="w:wait('first')"><xsl:value-of select="w:wait('!')"/></xsl:message>`;
    await transformWithPromises(rootTemplate(body), '<doc/>', { listener });
    expect(messages.map(({ text }) => text)).toEqual(['first!']);
  });
});
