import { isNode, XdmAtomicValue, type XdmItem, type XdmNode } from '@exemplarjs/xdm';
import type { XPathCompiler } from '@/index';
import { atomic, type RuleItem } from './conversion-rules.ts';
import { awaited, BASE_URI, parse, SAME } from './fixtures.ts';
import { type Methods, resultOrCode } from './methods.ts';
import { itemText } from './regimes.ts';

const XML = '<r n="2"><!--2--><v>1</v><v>2</v><v>b</v><e/></r>';

/** The element the arguments are evaluated from. */
const ROOT = parse(XML, `${BASE_URI}arguments.xml`).children()[0] as XdmNode;

const VARIABLES = { same: SAME, two: 2n, text: 'b', untyped: XdmAtomicValue.untypedAtomic('2'), none: [] };

const integer = (text: string): RuleItem => atomic('xs:integer', text);
const double = (text: string): RuleItem => atomic('xs:double', text);
const string = (text: string): RuleItem => atomic('xs:string', text);
const untyped = (text: string): RuleItem => atomic('xs:untypedAtomic', text);
const boolean = (text: string): RuleItem => atomic('xs:boolean', text);

/** A node: its kind, the types it has besides `node()`, its string value, and its typed value when that is not untyped. */
const node = (kind: string, types: readonly string[], text: string, value = untyped(text)): RuleItem => ({
  label: `${kind} ${text}`.trim(),
  types: [...types, 'node()', 'item()'],
  text,
  atoms: [value],
});
const element = (name: string, text: string): RuleItem => node('element', [`element(${name})`, 'element()'], text);

/** A function, map or array: its label, its types, and what it atomizes to when it is an array. */
const callable = (label: string, types: readonly string[], atoms?: readonly RuleItem[]): RuleItem => ({
  label,
  types: [...types, 'function(*)', 'item()'],
  ...(atoms && { atoms }),
});

const FIRST_V = element('v', '1');
const THIRD_V = element('v', 'b');
const ELEMENT_V = [FIRST_V, element('v', '2'), THIRD_V];
const ATTRIBUTE = node('attribute', ['attribute()'], '2');

/**
 * Arguments, each with what it evaluates to from `ROOT`: values of every kind, written as what the compiler knows the
 * type of, as what it knows part of it of, and as what it knows nothing of.
 */
export const ARGUMENTS: Readonly<Record<string, readonly RuleItem[]>> = {
  '()': [],
  $none: [],
  none: [],
  '@none': [],
  // Strings.
  "'b'": [string('b')],
  "''": [string('')],
  $text: [string('b')],
  "('a', 'b')": [string('a'), string('b')],
  'string(@n)': [string('2')],
  'string(())': [string('')],
  "substring-after('ab', 'a')": [string('b')],
  "tokenize('a b')": [string('a'), string('b')],
  "tokenize('')": [],
  'distinct-values(v/name())': [string('v')],
  "xs:token('b')": [atomic('xs:token', 'b')],
  "xs:anyURI('b')": [atomic('xs:anyURI', 'b')],
  "xs:anyURI('2')": [atomic('xs:anyURI', '2')],
  // Numbers.
  '2': [integer('2')],
  $two: [integer('2')],
  '(1, 2)': [integer('1'), integer('2')],
  '1 to 3': [integer('1'), integer('2'), integer('3')],
  'count(v)': [integer('3')],
  "string-length('')": [integer('0')],
  "compare('b', 'a')": [integer('1')],
  "compare('a', ())": [],
  'sum((1, 2))': [integer('3')],
  'xs:short(2)': [atomic('xs:short', '2')],
  '1.5': [atomic('xs:decimal', '1.5')],
  'xs:float(2)': [atomic('xs:float', '2')],
  '2e0': [double('2')],
  'number(v[3])': [double('NaN')],
  'math:sqrt(4)': [double('2')],
  'math:sqrt(0)': [double('0')],
  'xs:double(())': [],
  // Other atomic values.
  'true()': [boolean('true')],
  "contains('ab', 'c')": [boolean('false')],
  "codepoint-equal((), 'a')": [],
  '2 eq 2': [boolean('true')],
  '$none eq 2': [],
  "xs:date('2020-01-01')": [atomic('xs:date', '2020-01-01')],
  "xs:QName('v')": [atomic('xs:QName', 'v')],
  "xs:untypedAtomic('b')": [untyped('b')],
  "xs:untypedAtomic(' 2 ')": [untyped(' 2 ')],
  $untyped: [untyped('2')],
  'data(@n)': [untyped('2')],
  'data(v)': [untyped('1'), untyped('2'), untyped('b')],
  // Nodes.
  '.': [element('r', '12b')],
  '/': [node('document', ['document-node()', 'document-node(element(r))'], '12b')],
  '@n': [ATTRIBUTE],
  v: ELEMENT_V,
  'v[1]': [FIRST_V],
  'head(v)': [FIRST_V],
  'v[3]': [THIRD_V],
  e: [element('e', '')],
  'v[1]/text()': [node('text', ['text()'], '1')],
  'comment()': [node('comment', ['comment()'], '2', string('2'))],
  // Values of items of several types, and of one of two types.
  "(1, 'b')": [integer('1'), string('b')],
  '(v[1], 5)': [FIRST_V, integer('5')],
  "if (v) then 'b' else 1": [string('b')],
  'if (v) then 2 else ()': [integer('2')],
  "if (e) then compare('a', ()) else string-length('')": [],
  'if (v) then v[1] else @n': [FIRST_V],
  'if (none) then v[1] else @n': [ATTRIBUTE],
  'if (none) then 1 else @n': [ATTRIBUTE],
  'if (v) then v[1] else v[3]': [FIRST_V],
  'if (v) then v else @n': ELEMENT_V,
  'if (v) then (1, 2) else 2': [integer('1'), integer('2')],
  // Functions, maps and arrays.
  'upper-case#1': [callable('function fn:upper-case#1', [])],
  'map{}': [callable('map{}', ['map(*)', 'map(xs:string, xs:integer)'])],
  "map{'k': 1}": [callable('map{xs:string k: xs:integer 1}', ['map(*)', 'map(xs:string, xs:integer)'])],
  "map{1: 'b'}": [callable('map{xs:integer 1: xs:string b}', ['map(*)'])],
  '[]': [callable('[]', ['array(*)', 'array(xs:integer)'], [])],
  '[1]': [callable('[xs:integer 1]', ['array(*)', 'array(xs:integer)'], [integer('1')])],
  '[v[1]]': [callable('[element v]', ['array(*)'], [untyped('1')])],
  // Values of a type an expression declares, and values that wait for a resource.
  'v treat as element()+': ELEMENT_V,
  "('b' treat as xs:string?)": [string('b')],
  'function() as xs:integer? { 2 }()': [integer('2')],
  'let $value := @n return $value': [ATTRIBUTE],
  [awaited('v')]: ELEMENT_V,
  [awaited("'b'")]: [string('b')],
  [awaited('2')]: [integer('2')],
};

/** Arguments for XPath 3.1 alone: arithmetic, which gives doubles in XPath 1.0 compatibility mode, and an array of several values. */
export const XPATH_31_ARGUMENTS: typeof ARGUMENTS = {
  '1 + 1': [integer('2')],
  '0.5 + 1': [atomic('xs:decimal', '1.5')],
  '1 div 2': [atomic('xs:decimal', '0.5')],
  '[(1, 2)]': [callable('[(xs:integer 1, xs:integer 2)]', ['array(*)'], [integer('1'), integer('2')])],
};

/** An item as the rules label it: a node by its kind and string value, any other as `itemText` gives it. */
const labelOf = (item: XdmItem): string =>
  (isNode(item) ? `${item.kindName} ${item.stringValue}` : itemText(item)).trim();

/** The labels of what an expression of the arguments gives from `ROOT`, or the code of the error it raises. */
export async function resultOf(methods: Methods, compiler: XPathCompiler, expression: string): Promise<string> {
  const evaluation = { compiler, contextItem: ROOT, variables: VARIABLES };
  const result = await resultOrCode(methods, 'evaluate', evaluation, expression);
  if (typeof result === 'string') return result;
  const labels = result.toArray().map((item) => labelOf(item));
  return labels.join(', ');
}
