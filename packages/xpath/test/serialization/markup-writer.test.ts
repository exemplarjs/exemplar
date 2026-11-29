import { describe, expect, it } from 'vitest';
import { MarkupWriter } from '@/serialization/markup-writer';
import { type ParameterValue, applyParameterDefaults } from '@/serialization/serialization-parameters';

/** A writer for a method, with the markers that turn escaping off and on honoured, and more parameters by name. */
function writerFor(method: 'html' | 'xhtml', more: Record<string, ParameterValue> = {}): MarkupWriter {
  const values = new Map(Object.entries({ method, ...more }));
  return new MarkupWriter({ ...applyParameterDefaults(values), honoursEscapingMarkers: true }, method);
}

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
