import type { XdmAtomicValue, XdmMap, XdmValue } from '@exemplarjs/xdm';
import { type Location, QName } from '@exemplarjs/xml';
import { ErrorFactory, LruCache } from '@exemplarjs/xml/internal';
import { XPathException } from '@exemplarjs/xpath';
import {
  after,
  type StaticContextOptions,
  type Awaitable,
  buildExpression,
  convertArgument,
  type DynamicContext,
  expandedKey,
  type Expression,
  parseXPath,
  type SequenceTypeMatcher,
  StaticContext,
  StaticTypes,
  type VariableScope,
} from '@exemplarjs/xpath/internal';
import { dynamicError, isStaticErrorCode } from '@/errors';
import { createFrame, evaluateIn } from '@/runtime/core';
import type { AttributeValue } from '@/runtime/expressions/attribute-values';
import { EMPTY_SEQUENCE_EXPRESSION } from '@/runtime/expressions/expressions';
import type { ValueTemplate } from '@/runtime/expressions/value-templates';
import { namespacesOf } from '@/runtime/names';
import type { Output } from '@/runtime/output/output';
import { callOf } from '@/runtime/templates/template-call';
import { singleNodeOf } from '../helpers.ts';
import { ValuesInstruction } from '../instruction.ts';

/** An expression `xsl:evaluate` has compiled, its parameters in slots in their order: the expression and the size of its frame. */
interface CompiledExpression {
  readonly expression: Expression;
  readonly frameSize: number;
}

/** How many expressions one `xsl:evaluate` keeps compiled, the least recently used dropped. */
const EVALUATE_CACHE_CAPACITY = 16;

/** Adds the `with-params` map's entries to the parameters by expanded key, the map converted to one keyed by QNames. */
function addMapParameters(values: Map<string, XdmValue>, withParams: XdmValue): void {
  for (const [key, value] of (withParams.at(0) as XdmMap).entries()) values.set(expandedKey(key.value as QName), value);
}

/** What `xsl:evaluate` reads: `xpath`, the optional attributes, and its parameters, by expanded key. */
export interface EvaluateInputs {
  readonly xpath: Expression;
  readonly namespaceContext: Expression | undefined;
  readonly withParams: Expression | undefined;
  readonly contextItem: Expression | undefined;
  readonly baseURI: ValueTemplate | undefined;
  readonly schemaAware: AttributeValue<boolean> | undefined;
  readonly parameters: readonly { readonly key: string; readonly value: Expression }[];
}

/**
 * `xsl:evaluate`: an expression given as a string, compiled when the instruction runs and evaluated with the context
 * item, parameters and namespaces it gives; one met before with the same namespaces is reused.
 */
export class EvaluateInstruction extends ValuesInstruction {
  readonly inputs: EvaluateInputs;
  readonly type: SequenceTypeMatcher | undefined;
  /** What its expressions are compiled with: the element's static context, with the functions they may call. */
  readonly contextOptions: StaticContextOptions;
  /** The element's namespaces as text, for the cache key. */
  readonly elementNamespacesKey: string;
  readonly #expressions = new LruCache<string, CompiledExpression>(EVALUATE_CACHE_CAPACITY);

  constructor(
    location: Location | undefined,
    inputs: EvaluateInputs,
    type: SequenceTypeMatcher | undefined,
    contextOptions: StaticContextOptions
  ) {
    // The expressions giving every input: an attribute not given gives nothing.
    super(location, [
      inputs.xpath,
      inputs.namespaceContext ?? EMPTY_SEQUENCE_EXPRESSION,
      inputs.withParams ?? EMPTY_SEQUENCE_EXPRESSION,
      inputs.contextItem ?? EMPTY_SEQUENCE_EXPRESSION,
      ...inputs.parameters.map((parameter) => parameter.value),
    ]);
    this.inputs = inputs;
    this.type = type;
    this.contextOptions = contextOptions;
    this.elementNamespacesKey = JSON.stringify([...this.contextOptions.evaluationContext.namespaces]);
  }

  /** Compiles the expression, or finds it compiled, and adds its value. */
  consumeAll(inputValues: readonly XdmValue[], context: DynamicContext, out: Output): Awaitable<void> {
    const { inputs } = this;
    const [xpathValue, namespaceValue, withParamsValue, contextValue, ...parameterValues] = inputValues;
    const text = ((xpathValue as XdmValue).at(0) as XdmAtomicValue).stringValue;
    const contextNode =
      inputs.namespaceContext === undefined
        ? undefined
        : singleNodeOf(namespaceValue as XdmValue, 'XTTE3170', 'namespace-context must be a single node');
    const { evaluationContext } = this.contextOptions;
    const namespaces = contextNode === undefined ? evaluationContext.namespaces : namespacesOf(contextNode);
    // The parameters, by expanded key: the xsl:with-param children, then those of the with-params map over them.
    const values = new Map<string, XdmValue>();
    for (const [index, parameter] of inputs.parameters.entries())
      values.set(parameter.key, parameterValues[index] as XdmValue);
    if (inputs.withParams !== undefined) addMapParameters(values, withParamsValue as XdmValue);
    const baseURI = inputs.baseURI?.evaluateAsString(context) ?? evaluationContext.baseURI;
    // Read only for the error of a value it cannot have.
    inputs.schemaAware?.valueOf(context);
    const namespacesKey = contextNode === undefined ? this.elementNamespacesKey : JSON.stringify([...namespaces]);
    const cacheKey = JSON.stringify([text, namespacesKey, [...values.keys()], baseURI]);
    let entry: CompiledExpression;
    try {
      entry = this.#expressions.computeIfAbsent(cacheKey, () => {
        // Each parameter in scope as the host's, in a slot of its own, of any type.
        let scope: VariableScope | undefined;
        for (const [slot, key] of [...values.keys()].entries())
          scope = { key, slot, type: StaticTypes.ANY_ITEMS, outer: scope };
        // A namespace context gives unprefixed element names its default namespace.
        const defaultNamespaceOptions =
          contextNode === undefined ? {} : { defaultElementNamespace: namespaces.get('') ?? '' };
        const staticContext = new StaticContext({
          ...this.contextOptions,
          text,
          evaluationContext: evaluationContext.with({ namespaces, baseURI, ...defaultNamespaceOptions }),
        });
        const built = buildExpression(parseXPath(text), staticContext, values.size, scope);
        return { expression: built.expression, frameSize: built.slotCount };
      });
    } catch (error) {
      // A full call stack, or any other error not of the expression, passes on as it is.
      const { code, description } = ErrorFactory.expect(error, XPathException);
      // A static error of the expression is a dynamic error of the instruction; type errors keep their codes (§10.4).
      return dynamicError(isStaticErrorCode(code) ? 'XTDE3160' : code, description, undefined, error);
    }
    const variables = createFrame(entry.frameSize);
    let slot = 0;
    for (const value of values.values()) variables[slot++] = value;
    const contextItems = contextValue as XdmValue;
    if (contextItems.length > 1) dynamicError('XTTE3210', 'context-item must be a single item');
    const result = evaluateIn(entry.expression, callOf(context).context(contextItems.at(0), 1, 1, variables));
    const { type } = this;
    return after(result, (value) =>
      out.append(type === undefined ? value : convertArgument(value, type, () => 'The result of xsl:evaluate'))
    );
  }
}
