import { QName } from '@exemplarjs/xml';
import { parseCalendar, XMLGregorianCalendar } from '@/date-time/calendar';
import { Duration, parseDuration } from '@/date-time/duration';
import { Decimal } from '@/numeric/decimal';
import { doubleToString, parseDouble } from '@/numeric/double';
import { floatToString, parseFloat32 } from '@/numeric/float';
import { parseInteger } from '@/numeric/integer';
import { formatBase64, formatHex, parseBase64, parseHex } from '@/text/binary';
import { parseQName, type PrefixResolver } from '@/text/qname-value';
import { acceptsText } from '@/text/string-values';
import { type AtomicType, isCalendarType, isIntegerType, XS } from '@/types/built-in-types';
import type { AtomicContent } from './atomic-value.ts';

/** How the values of a primitive type, and of the types derived from it, are held and read; asked only of those types. */
interface PrimitiveContent {
  /** Whether content is what a type holds, as `AtomicContent` describes; a date, time or duration of the type itself. */
  accepts(content: unknown, type: AtomicType): boolean;
  /** The content text stands for, its whitespace already handled; undefined when it is not a value of the type. */
  parse(text: string, type: AtomicType, resolve: PrefixResolver): AtomicContent | undefined;
}

// Module constants, as a member of an imported object is read again on every use.
const { float: FLOAT, hexBinary: HEX_BINARY, string: STRING } = XS;

/** The boolean a lexical form of `xs:boolean` names. */
function parseBoolean(text: string): boolean | undefined {
  if (text === 'true' || text === '1') return true;
  if (text === 'false' || text === '0') return false;
  return undefined;
}

/** The string types, `xs:anyURI` and `xs:untypedAtomic`, which take any text their checks accept. */
const TEXT: PrimitiveContent = {
  accepts: (content) => typeof content === 'string',
  parse: (text, type) => (acceptsText(type, text) ? text : undefined),
};

/** The date and time types. */
const CALENDAR: PrimitiveContent = {
  accepts: (content, type) => content instanceof XMLGregorianCalendar && content.xmlSchemaType === type,
  parse: parseCalendar,
};

/** The other primitive types, by local name. */
const PRIMITIVES: Readonly<Record<string, PrimitiveContent>> = {
  boolean: { accepts: (content) => typeof content === 'boolean', parse: parseBoolean },
  decimal: {
    accepts: (content, type) => (isIntegerType(type) ? typeof content === 'bigint' : content instanceof Decimal),
    parse: (text, type) => (isIntegerType(type) ? parseInteger(text) : Decimal.parse(text)),
  },
  double: { accepts: (content) => typeof content === 'number', parse: parseDouble },
  float: {
    // A float holds only numbers single precision can represent.
    accepts: (content) => typeof content === 'number' && Object.is(Math.fround(content), content),
    parse: parseFloat32,
  },
  QName: { accepts: (content) => content instanceof QName, parse: (text, _type, resolve) => parseQName(text, resolve) },
  hexBinary: { accepts: (content) => content instanceof Uint8Array, parse: parseHex },
  base64Binary: { accepts: (content) => content instanceof Uint8Array, parse: parseBase64 },
  duration: {
    accepts: (content, type) => content instanceof Duration && content.xmlSchemaType === type,
    parse: parseDuration,
  },
};

/** How a type's values are held and read. */
export function primitiveContentOf(type: AtomicType): PrimitiveContent {
  if (type.primitive === STRING) return TEXT;
  return PRIMITIVES[type.primitive.name.localName] ?? (isCalendarType(type) ? CALENDAR : TEXT);
}

/** Content of a type as canonical text, as XPath casts it to `xs:string` (F&O §19.1.2.2). */
export function canonicalString(type: AtomicType, content: AtomicContent): string {
  if (typeof content === 'number') return type.primitive === FLOAT ? floatToString(content) : doubleToString(content);
  if (content instanceof Uint8Array) return type.primitive === HEX_BINARY ? formatHex(content) : formatBase64(content);
  // Text is itself, and every other content writes itself canonically.
  return String(content);
}
