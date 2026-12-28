import { outcomeOf, RuleError } from './rule-outcome.ts';

/** An item as the rules of XPath §3.1.5.2 read it. */
export interface RuleItem {
  /** The item as a test reads it, such as `xs:integer 1`, or `element text` for a node by its kind and string value. */
  readonly label: string;
  /** The item types of the tests it is an instance of. */
  readonly types: readonly string[];
  /** Its string value; undefined for a function, which has none. */
  readonly text?: string;
  /** What it atomizes to; undefined for a function, which cannot be. */
  readonly atoms?: readonly RuleItem[];
}

/** How many items a sequence type allows, as its occurrence indicator says. */
export type Indicator = '' | '?' | '*' | '+';

/** The type each atomic type of the tests derives from, `xs:numeric` standing where its members do. */
const BASES: Readonly<Record<string, string>> = {
  'xs:anyAtomicType': 'item()',
  'xs:short': 'xs:integer',
  'xs:integer': 'xs:decimal',
  'xs:decimal': 'xs:numeric',
  'xs:float': 'xs:numeric',
  'xs:double': 'xs:numeric',
  'xs:numeric': 'xs:anyAtomicType',
  'xs:token': 'xs:string',
  'xs:string': 'xs:anyAtomicType',
  'xs:anyURI': 'xs:anyAtomicType',
  'xs:boolean': 'xs:anyAtomicType',
  'xs:date': 'xs:anyAtomicType',
  'xs:QName': 'xs:anyAtomicType',
  'xs:untypedAtomic': 'xs:anyAtomicType',
};

/** A type and every type it derives from. */
function typeAndBases(type: string): string[] {
  const base = BASES[type];
  return base === undefined ? [type] : [type, ...typeAndBases(base)];
}

/** An atomic value of a type, from its canonical text. */
export function atomic(type: string, text: string): RuleItem {
  const item = { label: `${type} ${text}`.trim(), types: typeAndBases(type), text };
  return { ...item, atoms: [item] };
}

/** The atomic values of an item; FOTY0013 for a function. */
function atomized({ atoms }: RuleItem): readonly RuleItem[] {
  if (atoms === undefined) throw new RuleError('FOTY0013');
  return atoms;
}

/** Untyped text that is a number, and what text that is a boolean gives. */
const NUMBER = /^\d+$/u;
const BOOLEANS: Readonly<Record<string, string>> = { '0': 'false', '1': 'true', false: 'false', true: 'true' };

/** Untyped text cast to a type; FORG0001 when it is not of the type, and XPTY0117 for a QName. */
function castText(untyped: string, type: string): RuleItem {
  if (type === 'xs:QName') throw new RuleError('XPTY0117');
  // Only a string keeps the spaces around it.
  const text = type === 'xs:string' ? untyped : untyped.trim();
  const target = type === 'xs:numeric' ? 'xs:double' : type;
  if (typeAndBases(target).includes('xs:numeric') && NUMBER.test(text)) return atomic(target, text);
  if (type === 'xs:boolean' && BOOLEANS[text] !== undefined) return atomic(type, BOOLEANS[text]);
  if (['xs:string', 'xs:token', 'xs:anyURI'].includes(type)) return atomic(type, text);
  throw new RuleError('FORG0001');
}

/** An atomic value converted to a type: untyped cast to it, a number or a URI promoted, any other as it is. */
function convertedAtom(atom: RuleItem, type: string): RuleItem {
  const text = atom.text as string;
  if (atom.types.includes(type)) return atom;
  if (atom.types.includes('xs:untypedAtomic')) return castText(text, type);
  const isPromoted =
    (type === 'xs:double' && atom.types.includes('xs:numeric')) ||
    (type === 'xs:float' && atom.types.includes('xs:decimal')) ||
    (type === 'xs:string' && atom.types.includes('xs:anyURI'));
  return isPromoted ? atomic(type, text) : atom;
}

/** What `fn:string` gives of a value of at most one item. */
function stringOf([item]: readonly RuleItem[]): RuleItem {
  if (item !== undefined && item.text === undefined) throw new RuleError('FOTY0014');
  return atomic('xs:string', item?.text ?? '');
}

/** What `fn:number` gives of a value of at most one item, which atomizes to at most one value. */
function numberOf(value: readonly RuleItem[]): RuleItem {
  const [atom] = value.flatMap((item) => atomized(item));
  const { text = '', types = [] } = atom ?? {};
  if (types.includes('xs:boolean')) return atomic('xs:double', text === 'true' ? '1' : '0');
  const isText = types.includes('xs:string') || types.includes('xs:untypedAtomic');
  if (types.includes('xs:numeric') || (isText && NUMBER.test(text.trim()))) return atomic('xs:double', text.trim());
  return atomic('xs:double', 'NaN');
}

/** Whether a number of items is one an occurrence indicator allows. */
function countFits(count: number, indicator: Indicator): boolean {
  if (count === 0) return indicator === '?' || indicator === '*';
  return count === 1 || indicator === '*' || indicator === '+';
}

/** Whether a value has a sequence type. */
function hasType(value: readonly RuleItem[], type: string, indicator: Indicator): boolean {
  return countFits(value.length, indicator) && value.every((item) => item.types.includes(type));
}

/**
 * What XPath 1.0 compatibility mode makes of a value for a parameter of at most one item. Any number is asked for as
 * XPath 1.0 asks for one, with `fn:number`, which gives NaN for nothing.
 */
function convertedCompatibly(value: readonly RuleItem[], type: string, indicator: Indicator): readonly RuleItem[] {
  if (indicator === '*' || indicator === '+') return value;
  const first = value.slice(0, 1);
  if (type === 'xs:double' || type === 'xs:numeric') return [numberOf(first)];
  return type === 'xs:string' && !hasType(value, type, indicator) ? [stringOf(first)] : first;
}

/**
 * What the function conversion rules (XPath §3.1.5.2) may make of a value given for a sequence type: the labels of
 * its items, or the code of an error, each error where there are several, as any of them may be the one raised.
 * `isCompatible` is for an argument of a static call in XPath 1.0 compatibility mode.
 */
export function conversionOutcomes(
  given: readonly RuleItem[],
  type: string,
  indicator: Indicator,
  isCompatible: boolean
): string[] {
  const value = outcomeOf(() => (isCompatible ? convertedCompatibly(given, type, indicator) : given));
  if (typeof value === 'string') return [value];
  const items =
    BASES[type] === undefined
      ? value
      : value.flatMap((item) => {
          const atoms = outcomeOf(() => atomized(item));
          return typeof atoms === 'string' ? [atoms] : atoms.map((atom) => outcomeOf(() => convertedAtom(atom, type)));
        });
  const errors = items.filter((item) => typeof item === 'string');
  const converted = items.filter((item) => typeof item !== 'string');
  if (!countFits(items.length, indicator) || !converted.every((item) => item.types.includes(type)))
    errors.push('XPTY0004');
  return errors.length > 0 ? errors : [converted.map((item) => item.label).join(', ')];
}
