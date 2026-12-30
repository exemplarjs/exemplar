import type { XdmNode } from '@exemplarjs/xdm';
import {
  asynchronous,
  expandedKey,
  fitsDeclaredType,
  type FunctionDefinition,
  type FunctionImplementation,
  typeOfSequenceType,
} from '@exemplarjs/xpath/internal';
import { createExternalCall, FunctionBody, memoize, synchronousImplementation } from '@/functions/function-bodies';
import { ConvertedValue, EMPTY_SEQUENCE_EXPRESSION } from '@/runtime/expressions/expressions';
import { componentId } from '@/runtime/names';
import { EXEMPLAR_NAMESPACE, isXslt, isYes, tokenAttribute, BOOLEAN_TOKENS } from '@/stylesheet/syntax';
import type { Declaration, Deferred } from './declarations.ts';
import { ElementCompiler } from './element-compiler.ts';
import { Frame } from './frame.ts';
import { compileValue } from './sequence-constructors.ts';
import type { StylesheetCompiler } from './stylesheet-compiler.ts';
import { abstractImplementation, isAbstract } from './visibility.ts';

/** The value of a function's `new-each-time`: whether each call must give new nodes; undefined for `maybe`, the default. */
export function parseNewEachTime(element: XdmNode): boolean | undefined {
  return BOOLEAN_TOKENS.get(tokenAttribute(element, 'new-each-time') ?? '');
}

/** Whether a function says that calls with the same arguments give the same result: `new-each-time="no"`, or `cache="yes"`. */
function isDeterministic(element: XdmNode): boolean {
  return parseNewEachTime(element) === false || isYes(element.attribute('cache'));
}

/** What gives every call the same implementation; made here, so that it does not retain the compiler. */
function constantImplementation(implementation: FunctionImplementation): () => FunctionImplementation {
  return () => implementation;
}

/** `xsl:function`: a function expressions call by name, its parameters in the first slots of its frame; external when `exemplar:external` says so. */
export function declareFunction({ element, original }: Declaration, compiler: StylesheetCompiler): Deferred {
  const name = compiler.name(element, compiler.requiredAttribute(element, 'name'), 'name');
  if (name.namespaceURI === '') compiler.fail('XTSE0740', 'A function name must be in a namespace', element, 'name');
  const children = element.children();
  const parameters = children.filter((child) => isXslt(child, 'param'));
  const as = element.attribute('as');
  const returnType = compiler.declaredType(element);
  const parameterTypes = parameters.map((parameter) => compiler.declaredType(parameter));
  const arity = parameters.length;
  const key = expandedKey(name);
  // Only a function that may meet a promise is called as one that waits; the body of any other gives its value at once.
  const isAsync = compiler.asyncKeys.has(`${key}#${arity}`);
  const body = new FunctionBody(arity, isAsync);
  const bodyImplementation = isDeterministic(element) ? memoize(body.run) : body.run;
  const isExternal = compiler.booleanAttribute(element, 'external', 'no', EXEMPLAR_NAMESPACE);
  if (isExternal) compiler.externals.set(key, { hasBody: children.length > arity });
  const concreteImplementation = isExternal
    ? createExternalCall(key, name.localName, parameterTypes, returnType, body.run)
    : bodyImplementation;
  const declaredImplementation = isAbstract(element)
    ? abstractImplementation(componentId('function', key, arity))
    : concreteImplementation;
  // An abstract function's body is another's, which may wait, so its value is checked here.
  const runsDeclaredBody = declaredImplementation === bodyImplementation;
  const implementation =
    isAsync || runsDeclaredBody ? declaredImplementation : synchronousImplementation(declaredImplementation);
  // An external function may have side effects, and one with `new-each-time="yes"` gives new nodes at each call.
  const preventsCaching = isExternal || parseNewEachTime(element) === true;
  const definition: FunctionDefinition = {
    namespaceURI: name.namespaceURI,
    localName: name.localName,
    parameterTypes,
    returnType,
    variadic: false,
    preventsCaching,
    implementationForCall: constantImplementation(implementation),
    // A call asks the body itself for the form it needs, where the call does nothing but run it.
    ...(declaredImplementation === body.run && { body }),
  };
  // An abstract function is only a placeholder for a call to bind to, so `function-lookup` does not find it.
  const library = isAbstract(element) ? compiler.boundFunctions : compiler.packageFunctions;
  library.add(isAsync ? asynchronous(definition) : definition);
  return () => {
    const frame = new Frame(isAsync, { original });
    for (const [index, parameter] of parameters.entries())
      frame.declare(compiler.declaredKey(parameter), typeOfSequenceType(parameterTypes[index]));
    const elementCompiler = new ElementCompiler(element, compiler, frame);
    const value = compileValue(elementCompiler, children.slice(arity)) ?? EMPTY_SEQUENCE_EXPRESSION;
    // A body whose static type is sure to fit the declared type needs no check and no conversion.
    const needsNoCheck = as === undefined || fitsDeclaredType(value.type, returnType);
    const role = `The result of ${name.localName}()`;
    const location = compiler.locationOf(element);
    body.finish(needsNoCheck ? value : new ConvertedValue(value, returnType, role, 'XTTE0780', location), frame.size);
  };
}
