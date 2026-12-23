import { type Decimal, type XdmAtomicValue, XS } from '@exemplarjs/xdm';
import type {
  ArgumentSyntax,
  AxisStepSyntax,
  ExpressionSyntax,
  ItemTypeSyntax,
  LookupKeySyntax,
  MapEntrySyntax,
  NodeTestSyntax,
  SequenceTypeSyntax,
  SingleTypeSyntax,
  UnresolvedName,
} from '@/internal';
import { printName } from '@/static/type-resolution';

/** The kinds that print as one unit, needing no parentheses as an operand. */
const ATOMS = new Set<string>([
  'literal',
  'variable-reference',
  'context-item',
  'sequence',
  'function-call',
  'named-function-reference',
  'inline-function',
  'map-constructor',
  'square-array-constructor',
  'curly-array-constructor',
  'lookup',
  'filter',
  'dynamic-call',
  'axis-step',
]);

/** A literal, written so that it parses back to the same type and value. */
function printLiteral(value: XdmAtomicValue): string {
  if (value.type === XS.string) return `"${(value.value as string).replaceAll('"', '""')}"`;
  if (value.type === XS.integer) return String(value.value);
  if (value.type === XS.decimal) {
    const text = (value.value as Decimal).toString();
    return text.includes('.') ? text : `${text}.0`;
  }
  const double = value.value as number;
  return Number.isFinite(double) ? double.toExponential() : '1e999';
}

/** An expression as an operand: in parentheses unless it prints as one unit. */
function operand(expression: ExpressionSyntax): string {
  return ATOMS.has(expression.kind) ? printXPath(expression) : `(${printXPath(expression)})`;
}

/** The base of a predicate, call or lookup: in parentheses when it is a step, whose predicates would otherwise take it. */
function postfixBase(expression: ExpressionSyntax): string {
  return expression.kind === 'axis-step' ? `(${printXPath(expression)})` : operand(expression);
}

/** Arguments in parentheses, with `?` for placeholders. */
function printArguments(argumentList: readonly ArgumentSyntax[]): string {
  const printed = argumentList.map((argument) => (argument.kind === 'argument-placeholder' ? '?' : operand(argument)));
  return `(${printed.join(', ')})`;
}

/** A lookup key: `*`, or an expression in parentheses. */
function printKey(key: LookupKeySyntax): string {
  return key === '*' ? '*' : `(${printXPath(key)})`;
}

/** The item types that take nothing in their parentheses but `*`, as they are written. */
const CONSTANT_TYPE_TEXTS: Readonly<Record<string, string>> = {
  'any-item-test': 'item()',
  'any-kind-test': 'node()',
  'comment-test': 'comment()',
  'text-test': 'text()',
  'namespace-node-test': 'namespace-node()',
  'any-function-test': 'function(*)',
  'any-map-test': 'map(*)',
  'any-array-test': 'array(*)',
};

/** An item type; function tests go in parentheses, so that an occurrence indicator after them is theirs. */
function printItemType(itemType: ItemTypeSyntax): string {
  switch (itemType.kind) {
    case 'atomic-or-union-type': {
      return printName(itemType.name);
    }
    case 'document-test': {
      return `document-node(${itemType.elementTest === undefined ? '' : printItemType(itemType.elementTest)})`;
    }
    case 'element-test':
    case 'attribute-test': {
      const keyword = itemType.kind === 'element-test' ? 'element' : 'attribute';
      const name = itemType.name === undefined ? '' : printName(itemType.name);
      if (itemType.typeName === undefined) return `${keyword}(${name})`;
      const nillable = itemType.kind === 'element-test' && itemType.nillable ? '?' : '';
      return `${keyword}(${name === '' ? '*' : name}, ${printName(itemType.typeName)}${nillable})`;
    }
    case 'schema-element-test': {
      return `schema-element(${printName(itemType.name)})`;
    }
    case 'schema-attribute-test': {
      return `schema-attribute(${printName(itemType.name)})`;
    }
    case 'processing-instruction-test': {
      return `processing-instruction(${itemType.target ?? ''})`;
    }
    case 'typed-function-test': {
      const parameters = itemType.parameterTypes.map((type) => printSequenceType(type)).join(', ');
      return `(function(${parameters}) as ${printSequenceType(itemType.returnType)})`;
    }
    case 'typed-map-test': {
      return `map(${printName(itemType.keyType.name)}, ${printSequenceType(itemType.valueType)})`;
    }
    case 'typed-array-test': {
      return `array(${printSequenceType(itemType.memberType)})`;
    }
    default: {
      return CONSTANT_TYPE_TEXTS[itemType.kind] as string;
    }
  }
}

/** A sequence type. */
function printSequenceType(type: SequenceTypeSyntax): string {
  return type.kind === 'empty-sequence-type' ? 'empty-sequence()' : `${printItemType(type.itemType)}${type.occurrence}`;
}

/** A node test. */
function printNodeTest(nodeTest: NodeTestSyntax): string {
  switch (nodeTest.kind) {
    case 'name-test': {
      return printName(nodeTest.name);
    }
    case 'any-name-test': {
      return '*';
    }
    case 'namespace-test': {
      return nodeTest.namespaceURI === undefined ? `${nodeTest.prefix}:*` : `Q{${nodeTest.namespaceURI}}*`;
    }
    case 'local-name-test': {
      return `*:${nodeTest.localName}`;
    }
    default: {
      return printItemType(nodeTest);
    }
  }
}

/** An axis step, its axis written out. */
function printStep(step: AxisStepSyntax): string {
  const predicates = step.predicates.map((predicate) => `[${printXPath(predicate)}]`).join('');
  return `${step.axis}::${printNodeTest(step.nodeTest)}${predicates}`;
}

/** A single type. */
function printSingleType(type: SingleTypeSyntax): string {
  return `${printName(type.name)}${type.allowsEmpty ? '?' : ''}`;
}

/** One step of a path: an axis step as it is, a leading root as nothing before the first `/`, anything else as an operand. */
function printPathStep(step: ExpressionSyntax, index: number): string {
  if (index === 0 && step.kind === 'root') return '';
  return step.kind === 'axis-step' ? printStep(step) : operand(step);
}

/** A path's steps joined by `/`. */
function printPath(steps: readonly ExpressionSyntax[]): string {
  return steps.map((step, index) => printPathStep(step, index)).join('/');
}

/** ` as type` for a declared type, or nothing. */
function printDeclaredType(type: SequenceTypeSyntax | undefined): string {
  return type === undefined ? '' : ' as ' + printSequenceType(type);
}

/** A map constructor's entry, `key : value`. */
function printEntry(entry: MapEntrySyntax): string {
  return `${operand(entry.key)} : ${operand(entry.value)}`;
}

/** Bindings of a `for`, `some` or `every` (`in`), or of a `let` (`:=`). */
function printBindings(
  bindings: readonly { name: UnresolvedName; expression: ExpressionSyntax }[],
  separator: string
): string {
  return bindings
    .map((binding) => `$${printName(binding.name)} ${separator} ${operand(binding.expression)}`)
    .join(', ');
}

/**
 * Writes a syntax tree as XPath with everything explicit: every axis written out, every compound
 * operand in parentheses. Parsing the text gives the same tree, spans aside.
 */
export function printXPath(expression: ExpressionSyntax): string {
  switch (expression.kind) {
    case 'literal': {
      return printLiteral(expression.value);
    }
    case 'variable-reference': {
      return `$${printName(expression.name)}`;
    }
    case 'context-item': {
      return '.';
    }
    case 'root': {
      return '/';
    }
    case 'sequence': {
      return `(${expression.items.map((item) => operand(item)).join(', ')})`;
    }
    case 'function-call': {
      return `${printName(expression.name)}${printArguments(expression.arguments)}`;
    }
    case 'named-function-reference': {
      return `${printName(expression.name)}#${expression.arity}`;
    }
    case 'inline-function': {
      const parameters = expression.parameters.map(
        (parameter) => `$${printName(parameter.name)}${printDeclaredType(parameter.type)}`
      );
      const returnType = printDeclaredType(expression.returnType);
      return `function(${parameters.join(', ')})${returnType} { ${printXPath(expression.body)} }`;
    }
    case 'map-constructor': {
      return `map { ${expression.entries.map((entry) => printEntry(entry)).join(', ')} }`;
    }
    case 'square-array-constructor': {
      return `[${expression.members.map((member) => operand(member)).join(', ')}]`;
    }
    case 'curly-array-constructor': {
      return `array { ${printXPath(expression.content)} }`;
    }
    case 'lookup': {
      return `${postfixBase(expression.base)}?${printKey(expression.key)}`;
    }
    case 'filter': {
      return `${postfixBase(expression.base)}[${printXPath(expression.predicate)}]`;
    }
    case 'dynamic-call': {
      return `${postfixBase(expression.function)}${printArguments(expression.arguments)}`;
    }
    case 'path': {
      return printPath(expression.steps);
    }
    case 'axis-step': {
      return printStep(expression);
    }
    case 'logical':
    case 'comparison':
    case 'arithmetic':
    case 'set-operation':
    case 'string-concatenation':
    case 'range':
    case 'simple-map': {
      return `${operand(expression.left)} ${expression.operator} ${operand(expression.right)}`;
    }
    case 'unary': {
      return `${expression.operator}${operand(expression.operand)}`;
    }
    case 'instance-of': {
      return `${operand(expression.operand)} instance of ${printSequenceType(expression.type)}`;
    }
    case 'treat-as': {
      return `${operand(expression.operand)} treat as ${printSequenceType(expression.type)}`;
    }
    case 'castable-as': {
      return `${operand(expression.operand)} castable as ${printSingleType(expression.type)}`;
    }
    case 'cast-as': {
      return `${operand(expression.operand)} cast as ${printSingleType(expression.type)}`;
    }
    case 'for': {
      return `for ${printBindings(expression.bindings, 'in')} return ${operand(expression.body)}`;
    }
    case 'let': {
      return `let ${printBindings(expression.bindings, ':=')} return ${operand(expression.body)}`;
    }
    case 'some':
    case 'every': {
      return `${expression.kind} ${printBindings(expression.bindings, 'in')} satisfies ${operand(expression.body)}`;
    }
    default: {
      const { condition, thenExpression, elseExpression } = expression;
      return `if (${printXPath(condition)}) then ${operand(thenExpression)} else ${operand(elseExpression)}`;
    }
  }
}
