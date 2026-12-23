import { describe, expect, it } from 'vitest';
import { MarkupWriter } from '@/serialization/markup-writer';
import { type ParameterValue, applyParameterDefaults } from '@/serialization/serialization-parameters';
import { codeOf } from '../helpers/evaluate.ts';

/** A writer for a method, with the markers that turn escaping off and on honored, and more parameters by name. */
function writerFor(method: 'html' | 'xhtml', parameters: Record<string, ParameterValue> = {}): MarkupWriter {
  const values = new Map(Object.entries({ method, ...parameters }));
  return new MarkupWriter({ ...applyParameterDefaults(values), usesEscapingMarkers: true }, method);
}

/** A construct text is written in, as an error names it, and what writes text in it inside an element. */
type Construct = readonly [context: string, write: (writer: MarkupWriter, text: string) => void];

/** The constructs outside names that cannot hold a character reference. */
const MARKUP_CONSTRUCTS: readonly Construct[] = [
  ['a comment', (writer, text) => writer.comment(text)],
  ['a processing instruction', (writer, text) => writer.processingInstruction('t', text)],
];

describe('MarkupWriter', () => {
  it('leaves out a content type meta element in head, with everything inside it', () => {
    const writer = writerFor('html');
    writer.startElement('', 'html', '');
    writer.startElement('', 'head', '');
    writer.startElement('', 'meta', '');
    writer.attribute('', 'name', '', 'x');
    writer.endElement();
    writer.startElement('', 'meta', '');
    writer.attribute('', 'lang', '', 'en');
    writer.attribute('', 'HTTP-EQUIV', '', 'Content-Type');
    writer.startElement('', 'b', '');
    writer.namespace('q', 'urn:q');
    writer.attribute('', 'c', '', 'd');
    writer.text('t');
    writer.comment('c');
    writer.processingInstruction('p', 'd');
    writer.setEscapingDisabled(true);
    writer.endElement();
    writer.endElement();
    writer.endElement();
    writer.endElement();
    expect(writer.finish()).toBe(
      '<!DOCTYPE html><html><head><meta http-equiv="Content-Type" content="text/html; charset=UTF-8"><meta name="x"></head></html>'
    );
  });

  it('writes a long result whole, gathered in chunks', () => {
    const writer = writerFor('html');
    const items = 5000;
    writer.startElement('', 'ul', '');
    for (let item = 0; item < items; item++) {
      writer.startElement('', 'li', '');
      writer.text(String(item));
      writer.endElement();
    }
    writer.endElement();
    const expected = Array.from({ length: items }, (_, item) => `<li>${item}</li>`).join('');
    expect(writer.finish()).toBe(`<ul>${expected}</ul>`);
  });

  it('writes adjacent text as one text node', () => {
    const writer = writerFor('html');
    writer.startElement('', 'p', '');
    writer.text('a<');
    writer.text('b');
    writer.endElement();
    expect(writer.finish()).toBe('<p>a&lt;b</p>');
  });

  it('keeps the first of two declarations of a prefix on one element', () => {
    const writer = writerFor('html');
    writer.startElement('a', 'e', 'urn:one');
    writer.namespace('a', 'urn:one');
    writer.namespace('a', 'urn:two');
    writer.endElement();
    expect(writer.finish()).toBe('<a:e xmlns:a="urn:one"></a:e>');
  });

  it('keeps an XHTML prefix in HTML5 only where an attribute uses it', () => {
    const writer = writerFor('html');
    writer.startElement('', 'div', '');
    writer.namespace('h', 'http://www.w3.org/1999/xhtml');
    writer.startElement('', 'span', '');
    writer.attribute('x', 'a', 'urn:x', '1');
    writer.endElement();
    writer.startElement('', 'span', '');
    writer.attribute('h', 'a', 'http://www.w3.org/1999/xhtml', '1');
    writer.endElement();
    writer.endElement();
    expect(writer.finish()).toBe(
      '<div><span x:a="1"></span><span xmlns:h="http://www.w3.org/1999/xhtml" h:a="1"></span></div>'
    );
  });

  it('works out the namespaces of an element with a prefixed attribute in HTML5 afresh', () => {
    const writer = writerFor('html');
    writer.startElement('', 'p', '');
    writer.startElement('', 'span', '');
    writer.attribute('x', 'a', 'urn:x', '1');
    writer.endElement();
    writer.endElement();
    expect(writer.finish()).toBe('<p><span x:a="1"></span></p>');
  });

  it('writes XHTML quotes in attributes as numbers, and characters CDATA cannot hold between sections', () => {
    const writer = writerFor('xhtml', {
      encoding: 'us-ascii',
      'cdata-section-elements': ['{}s'],
      'omit-xml-declaration': true,
    });
    writer.startElement('', 's', '');
    writer.attribute('', 'q', '', 'say "hi"');
    writer.text('a]]>ébé');
    writer.endElement();
    expect(writer.finish()).toBe('<s q="say &#34;hi&#34;"><![CDATA[a]]]]><![CDATA[>]]>&#233;<![CDATA[b]]>&#233;</s>');
  });
});

describe('characters the encoding lacks (Serialization 3.1 §5.1.3, §7.4.2)', () => {
  /** The constructs that cannot hold a character reference, as errors name them, and what writes text in each. */
  const LITERAL_CONSTRUCTS: readonly Construct[] = [
    ['an element name', (writer, text) => writer.startElement('', text, '')],
    ['an attribute name', (writer, text) => writer.attribute('', text, '', '1')],
    ['a namespace prefix', (writer, text) => writer.namespace(text, 'urn:x')],
    ['a processing instruction target', (writer, text) => writer.processingInstruction(text, 'd')],
    ...MARKUP_CONSTRUCTS,
  ];

  /** Matches the error for a character the encoding lacks. */
  const UNENCODABLE = expect.objectContaining({ code: 'SERE0008' });

  describe.each(['html', 'xhtml'] as const)('by the %s method', (method) => {
    /** A `p` element holding what `write` writes of `café`, in an encoding. */
    function written(encoding: string, write: (writer: MarkupWriter, text: string) => void): string {
      const writer = writerFor(method, { encoding });
      writer.startElement('', 'p', '');
      write(writer, 'caf\u00E9');
      return writer.finish();
    }

    it.each(LITERAL_CONSTRUCTS)('raises SERE0008 for one in %s', (context, write) => {
      const message = `U+00E9 cannot be written in ${context} in this encoding`;
      expect(() => written('us-ascii', write)).toThrow(
        expect.objectContaining({ code: 'SERE0008', description: message })
      );
    });

    it.each(LITERAL_CONSTRUCTS)('writes one the encoding has in %s', (_, write) => {
      expect(written('iso-8859-1', write)).toContain('caf\u00E9');
    });

    it('raises SERE0008 for one in the DOCTYPE', () => {
      const writer = writerFor(method, { encoding: 'us-ascii', 'doctype-system': 'caf\u00E9.dtd' });
      writer.startElement('', 'p', '');
      expect(() => writer.finish()).toThrow(UNENCODABLE);
    });

    it('raises SERE0008 for one a character map writes', () => {
      const writer = writerFor(method, { encoding: 'us-ascii', 'use-character-maps': new Map([['a', '\u00E9']]) });
      writer.text('abc');
      expect(() => writer.finish()).toThrow(UNENCODABLE);
    });

    it('writes one in the media type as a reference', () => {
      const writer = writerFor(method, { encoding: 'us-ascii', 'media-type': 'text/\u00E9' });
      writer.startElement('', 'head', '');
      writer.endElement();
      expect(writer.finish()).toContain('content="text/&#233;; charset=us-ascii"');
    });
  });

  it('passes over one in a content type meta element it leaves out', () => {
    const writer = writerFor('html', { encoding: 'us-ascii' });
    writer.startElement('', 'head', '');
    writer.startElement('', 'meta', '');
    writer.attribute('', 'http-equiv', '', 'Content-Type');
    writer.comment('\u00E9');
    writer.endElement();
    writer.endElement();
    expect(writer.finish()).toBe('<head><meta http-equiv="Content-Type" content="text/html; charset=us-ascii"></head>');
  });
});

describe('characters the output refuses (Serialization 3.1 §5.1.1, §6, §7.3)', () => {
  /** A writer inside a `p` element, with the parameters given. */
  const writerInParagraph = (
    method: 'html' | 'xhtml',
    parameters: Record<string, ParameterValue> = {}
  ): MarkupWriter => {
    const writer = writerFor(method, { 'omit-xml-declaration': true, ...parameters });
    writer.startElement('', 'p', '');
    return writer;
  };
  /** Writes text in a `p` element and returns the output. */
  const writtenParagraph = (
    method: 'html' | 'xhtml',
    text: string,
    parameters: Record<string, ParameterValue> = {}
  ): string => {
    const writer = writerInParagraph(method, parameters);
    writer.text(text);
    writer.endElement();
    return writer.finish();
  };
  /** The codes of the errors writing a bell character raises in each markup construct that cannot hold a reference. */
  const markupErrorCodesOf = (method: 'html' | 'xhtml', parameters: Record<string, ParameterValue> = {}) =>
    MARKUP_CONSTRUCTS.map(([, write]) => codeOf(() => write(writerInParagraph(method, parameters), 'a\u0007')));

  it('writes XHTML controls, CR and LS as references, and raises SERE0006 for those XML 1.0 does not allow', () => {
    expect(writtenParagraph('xhtml', '\u007F\r\u2028')).toBe('<p>&#127;&#13;&#8232;</p>');
    expect(codeOf(() => writtenParagraph('xhtml', 'a\u0007'))).toBe('SERE0006');
    expect(codeOf(() => writtenParagraph('xhtml', '\uD800'))).toBe('SERE0006');
    expect(writtenParagraph('xhtml', '\u{1F600}')).toBe('<p>\u{1F600}</p>');
    expect(markupErrorCodesOf('xhtml')).toEqual(['SERE0006', 'SERE0006']);
  });

  it('writes the controls of XHTML in XML 1.1 as references, but refuses them where no reference can stand', () => {
    expect(writtenParagraph('xhtml', 'a\u0007', { version: '1.1' })).toBe('<p>a&#7;</p>');
    expect(markupErrorCodesOf('xhtml', { version: '1.1' })).toEqual(['SERE0006', 'SERE0006']);
  });

  it('raises SERE0014 for a control character in HTML 4, and writes it as it is in HTML5, in text and attributes', () => {
    expect(codeOf(() => writtenParagraph('html', 'a\u0007', { 'html-version': '4.0' }))).toBe('SERE0014');
    expect(markupErrorCodesOf('html', { 'html-version': '4.0' })).toEqual(['SERE0014', 'SERE0014']);
    expect(writtenParagraph('html', 'a\u0007')).toBe('<p>a\u0007</p>');
    const writer = writerInParagraph('html');
    writer.namespace('x', 'urn:x');
    writer.attribute('x', 'a', 'urn:x', '\u0007');
    writer.endElement();
    expect(writer.finish()).toBe('<p xmlns:x="urn:x" x:a="\u0007"></p>');
  });

  it('refuses no character a character map replaces', () => {
    const map = { 'use-character-maps': new Map([['\u0007', '[bell]']]) };
    expect(writtenParagraph('xhtml', '\u0007', map)).toBe('<p>[bell]</p>');
  });
});
