import type { ResolvedSource } from '@exemplarjs/xml';
import {
  canonicalEncoding,
  decoderNameForText,
  type DecoderRegistry,
  detectEncoding,
  ErrorFactory,
  containsNonChar,
  startsWithBytes,
  withoutByteOrderMark,
} from '@exemplarjs/xml/internal';

/** Why a text inclusion failed: a resource error, which a fallback may replace, or a fatal one. */
export class TextInclusionError extends Error {
  readonly isFatal: boolean;

  constructor(message: string, kind: 'resource' | 'fatal') {
    super(message);
    this.name = 'TextInclusionError';
    this.isFatal = kind === 'fatal';
  }
}

const ENCODER = new TextEncoder();

/** An XML declaration's start, `<?xml`, in the encodings where a `<` alone may not show that text is XML. */
const XML_DECLARATION_STARTS = {
  ascii: ENCODER.encode('<?xml'),
  'utf-16be': ENCODER.encode('\0<\0?\0x\0m\0l'),
  'utf-16le': ENCODER.encode('<\0?\0x\0m\0l\0'),
};

/** The encoding XML's rules give text that begins as an XML document does, without a BOM; undefined for other text. */
function encodingByXmlRules(bytes: Uint8Array, attribute: string | undefined): string | undefined {
  const { byteOrderMark, decoderName, family } = detectEncoding(bytes, true);
  if (byteOrderMark !== undefined) return undefined;
  const isUtf16 = family === 'utf-16be' || family === 'utf-16le';
  // UTF-16's `<` is U+3C00 in the other byte order, so it does not outweigh an attribute that names the order.
  const needsDeclaration = family === 'ascii' || (isUtf16 && namesByteOrder(attribute));
  if (needsDeclaration && !startsWithBytes(bytes, XML_DECLARATION_STARTS[family])) return undefined;
  return decoderName;
}

/** Whether an encoding is named, and by its byte order too, so a leading U+FEFF is a character rather than a BOM. */
function namesByteOrder(name: string | undefined): boolean {
  return name !== undefined && /^(utf-16|utf-32)(le|be)$/.test(canonicalEncoding(name));
}

/** Reads a resource as text for `parse="text"` (XInclude §4.3): decoded, its BOM dropped, its characters checked. */
export function includedText(
  source: ResolvedSource,
  encoding: string | undefined,
  version11: boolean,
  registry: DecoderRegistry
): string {
  let text = source.text;
  let preservesByteOrderMark = false;
  if (text === undefined) {
    const bytes = source.bytes;
    if (bytes === undefined)
      throw ErrorFactory.create(TextInclusionError, 'The resource cannot be read as text here', 'resource');
    preservesByteOrderMark = namesByteOrder(source.encoding ?? encoding);
    const name = decoderNameForText(bytes, source.encoding ?? encodingByXmlRules(bytes, encoding) ?? encoding);
    const factory = registry.get(name);
    if (factory === undefined)
      throw ErrorFactory.create(TextInclusionError, `The encoding ${name} is not supported`, 'resource');
    try {
      text = factory().decode(bytes);
    } catch {
      throw ErrorFactory.create(TextInclusionError, `The resource holds bytes that are not ${name}`, 'fatal');
    }
  }
  if (!preservesByteOrderMark) text = withoutByteOrderMark(text);
  if (containsNonChar(text, version11)) {
    throw ErrorFactory.create(TextInclusionError, 'The included text holds a character XML does not allow', 'fatal');
  }
  return text;
}
