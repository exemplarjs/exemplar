import { NO_NAME, type Tree, XdmNode, type XdmValue } from '@exemplarjs/xdm';
import type { Location, QName } from '@exemplarjs/xml';
import { isNcName, splitWhitespace, trimWhitespace, XML_NAMESPACE } from '@exemplarjs/xml/internal';
import { XPathException } from '@exemplarjs/xpath';
import {
  type Awaitable,
  buildExpression,
  codepointCollation,
  type Collation,
  CompilerState,
  type DecimalFormat,
  type ErrorLocator,
  EvaluationContext,
  expandedKey,
  type Expression,
  type ExpressionSyntax,
  FN_NAMESPACE,
  type FocusFreeFunction,
  type FunctionImplementation,
  FunctionLibrary,
  type ItemShape,
  type MissingCallCompiler,
  type ParameterValue,
  parseXPath,
  type ResolvedName,
  type ResourcePool,
  sequenceTypeFromText,
  type SequenceTypeMatcher,
  SequenceTypes,
  StaticContext,
  type StaticContextOptions,
  spanOf,
  type TextSpan,
  typeOfSequenceType,
} from '@exemplarjs/xpath/internal';
import {
  type AttributeExpression,
  createXsltException,
  describeAt,
  errorInAttribute,
  errorInExpression,
  TEXT_CONTENT,
  XsltException,
} from '@/errors';
import { EvaluateFunctionLibrary } from '@/functions/evaluate-function-library';
import { xsltLibrary } from '@/functions/xslt-functions';
import type { AttributeSet } from '@/instructions/nodes/attribute-sets-instruction';
import { computeIfAbsent } from '@/runtime/core';
import type { SpaceRule } from '@/runtime/documents/strip-space';
import {
  CurrentItemExpression,
  ConstantValue,
  GlobalVariableReference,
  LocatedExpression,
  RaisingExpression,
} from '@/runtime/expressions/expressions';
import type { Accumulator } from '@/runtime/indexes/accumulators';
import type { KeyDefinition } from '@/runtime/indexes/key-indexes';
import { type NameErrors, type NameTest, resolveName, STATIC_NAME_ERRORS } from '@/runtime/names';
import type { CharacterMap } from '@/runtime/output/output-format';
import { findCollation } from '@/runtime/sorting/collations';
import { Mode, UNNAMED_MODE } from '@/runtime/templates/modes';
import type { Template } from '@/runtime/templates/rules';
import type { GlobalVariable } from '@/runtime/transform/global-variables';
import type { LoadedModule } from '@/stylesheet/loader';
import {
  ORIGINAL_KEY,
  standardAttribute,
  standardAttributesInScope,
  XSLT_NAMESPACE,
  BOOLEAN_TOKENS,
} from '@/stylesheet/syntax';
import { TEMPLATES_NODE_KEY } from './async-analysis.ts';
import type { ContextItemDeclaration } from './declaration-checks.ts';
import { ElementContext } from './element-context.ts';
import { type CodeRegion, ExpressionHost, type Frame } from './frame.ts';
import { StaticFunctionLibrary } from './static-function-library.ts';
import { StylesheetRequirements } from './stylesheet-requirements.ts';
import type { Visibility } from './visibility.ts';

/** The precedence the template rules of the first `xsl:override` take, above any import precedence a package has. */
const OVERRIDE_PRECEDENCE = 1_000_000;

/** The latest XSLT version; a stylesheet that says a later one is read in forwards-compatible mode. */
const LATEST_VERSION = 3;
/** The version below which an element is processed with XSLT 1.0 behavior. */
const BACKWARDS_COMPATIBLE_BELOW = 2;

/** A call with XSLT 1.0 behavior of a missing function outside the standard namespace: XTDE1425 only when it is evaluated. */
const compileDeferredMissingCall: MissingCallCompiler = (namespaceURI, localName, arity) => {
  if (namespaceURI === FN_NAMESPACE) return;
  return new RaisingExpression('XTDE1425', `There is no function ${expandedKey({ namespaceURI, localName })}#${arity}`);
};

/** What a name test of any namespace starts with, and what one of any local name ends with. */
const ANY_NAMESPACE = '*:';
const ANY_LOCAL_NAME = '*';

/**
 * What compiling one stylesheet keeps: its functions, modes, named templates and global
 * variables as they are declared, and the helpers that read the stylesheet's attributes as
 * names, types, expressions and value templates, raising static errors with the element's location.
 */
export class StylesheetCompiler {
  /** The functions every stylesheet has: XSLT's, with those that read this one's keys, accumulators and documents. */
  readonly builtInFunctions = new FunctionLibrary(undefined, xsltLibrary());
  /** The functions the package has, which `function-lookup` finds: the built-in ones, and those it declares or accepts. */
  readonly packageFunctions = new FunctionLibrary(undefined, this.builtInFunctions);
  /** The functions calls bind to: the package's, with its abstract ones and the overrides of a package that uses it. */
  readonly boundFunctions = new FunctionLibrary(undefined, this.packageFunctions);
  readonly compilerState = new CompilerState();
  readonly modes = new Map<string, Mode>();
  /** The mode a run starts in when it names none: the one the top module's `default-mode` names, made when compiling. */
  defaultModeKey = UNNAMED_MODE;
  readonly templates = new Map<string, Template>();
  readonly globals: GlobalVariable[] = [];
  readonly globalsByKey = new Map<string, GlobalVariable>();
  /** The values of static variables and parameters, by expanded key, as static processing finds them. */
  readonly staticValues = new Map<string, XdmValue>();
  /** The call graph keys of the functions, global variables and templates that may wait for a promise, as `analyzeAsync` gives them. */
  asyncKeys: ReadonlySet<string> = new Set();
  /** Whether a global variable or template may wait whatever `asyncKeys` says, as until it is known and where packages are used. */
  areGlobalsAndTemplatesAsync = true;
  /** The external functions the stylesheet declares, by expanded key: whether each has a body to fall back on. */
  readonly externals = new Map<string, { readonly hasBody: boolean }>();
  /** What the stylesheet's code, with that of the packages it uses, requires of a run; code adds to it through `requirementsOf`. */
  readonly requirements = new StylesheetRequirements();
  /** Whether `xsl:assert` is checked; an assertion is skipped otherwise. */
  checksAssertions = false;
  /** The serialization parameter documents `xsl:output` declarations name, read before they are declared, by `parameterDocumentKey`. */
  readonly parameterDocuments = new Map<string, XdmNode | undefined>();
  /**
   * Reads a parameter document relative to a base URI: through the run's resources when they supply it, else the
   * compiler's resolver; for a fragment identifier, the element it names as a document. Undefined when neither
   * supplies it or no element has the ID, and with `isAsync`, a promise while an answer waits.
   */
  readDocument:
    | ((
        href: string,
        base: string | undefined,
        isAsync: boolean,
        resources?: ResourcePool
      ) => Awaitable<XdmNode | undefined>)
    | undefined;
  /** The accumulators declared, by expanded key. */
  readonly accumulators = new Map<string, Accumulator>();
  /** The decimal formats declared, by expanded key, `''` for the unnamed one. */
  readonly decimalFormats = new Map<string, DecimalFormat>();
  /** The attribute sets declared, by expanded key: each declaration of a name, in ascending precedence. */
  readonly attributeSets = new Map<string, AttributeSet[]>();
  /** The character maps declared, by expanded key. */
  readonly characterMaps = new Map<string, CharacterMap>();
  /** The namespaces `xsl:namespace-alias` replaces in literal result elements, by stylesheet namespace URI. */
  readonly namespaceAliases = new Map<string, { readonly prefix: string; readonly uri: string }>();
  /** The stylesheet's `xsl:strip-space` and `xsl:preserve-space` name tests. */
  readonly spaceRules: SpaceRule[] = [];
  /** The declarations of each key, by its name's expanded key. */
  readonly keyDefinitions = new Map<string, KeyDefinition[]>();
  /** The parameters of each output definition, by its name's expanded key, `''` for the unnamed one. */
  readonly outputs = new Map<string, Map<string, ParameterValue>>();
  /** Each stylesheet module read for compiling, by its tree: where its elements start, and what reads it again to locate an error. */
  readonly #modules = new Map<Tree, LoadedModule>();
  /** The visibility of each component, by its id: `template Q{uri}local`, or `function Q{uri}local#arity`. */
  readonly visibilities = new Map<string, Visibility>();
  /** What a target expression of `xsl:evaluate` can call. */
  readonly #targetExpressionFunctions = new EvaluateFunctionLibrary(this.packageFunctions, this.visibilities);
  /** The functions static expressions can call and look up. */
  readonly #staticFunctions = new StaticFunctionLibrary(this.builtInFunctions);
  /** What `xsl:global-context-item` says of the global context item: whether a run needs one, and its type, if any. */
  globalContextItem: ContextItemDeclaration = { use: 'optional', type: undefined };
  /** The id of each template parameter's name, by expanded key. */
  readonly parameterIds = new Map<string, number>();
  /** The syntax trees of the expressions parsed so far, by text, while the stylesheet compiles; dropped once it has. */
  readonly #syntaxTrees = new Map<string, ExpressionSyntax>();
  /** What each element asked about gives its expressions, by tree and node index; dropped once the stylesheet has compiled. */
  readonly #elementContexts = new Map<Tree, (ElementContext | undefined)[]>();
  /** The precedence the next `xsl:override` gives its template rules, above every import precedence of the packages it overrides. */
  #overridePrecedence = OVERRIDE_PRECEDENCE;
  /** The compiler of the stylesheet or package that uses this one's package, if any, which makes this one a library. */
  readonly usingCompiler: StylesheetCompiler | undefined;

  /**
   * A compiler for a stylesheet, or for a package: its modules as the compiler `packageCompiler` read them, and
   * for one use of it, the run-wide tables of the compiler `usingCompiler` that uses it.
   */
  constructor(use?: { readonly packageCompiler: StylesheetCompiler; readonly usingCompiler?: StylesheetCompiler }) {
    if (use === undefined) return;
    const { packageCompiler, usingCompiler } = use;
    if (usingCompiler !== undefined) {
      this.globals = usingCompiler.globals;
      this.externals = usingCompiler.externals;
      this.requirements = usingCompiler.requirements;
      this.parameterIds = usingCompiler.parameterIds;
      this.usingCompiler = usingCompiler;
    }
    this.#modules = packageCompiler.#modules;
    this.staticValues = packageCompiler.staticValues;
    this.parameterDocuments = packageCompiler.parameterDocuments;
    this.readDocument = packageCompiler.readDocument;
    this.checksAssertions = packageCompiler.checksAssertions;
  }

  /** The precedence of the template rules of an `xsl:override`, each higher than those given before. */
  nextOverridePrecedence(): number {
    return this.usingCompiler?.nextOverridePrecedence() ?? this.#overridePrecedence++;
  }

  /** Raises a static error at an element, and in one of its attributes when one is named. */
  fail(code: string, message: string, element?: XdmNode, attribute?: string, cause?: unknown): never {
    const location = element === undefined ? undefined : this.locationOf(element);
    throw createXsltException(code, message, location, attribute, cause);
  }

  /** Where an element of the stylesheet starts. */
  locationOf(element: XdmNode): Location | undefined {
    return this.#modules.get(element.tree)?.locations[element.index];
  }

  /** Where an expression written on an element is: its attribute, and its text from `textStart` in the attribute's value. */
  #attributeExpression(element: XdmNode, attribute: string, text: string, textStart: number): AttributeExpression {
    const location = this.locationOf(element);
    const attributeValue = element.attribute(attribute);
    return { location, attribute, attributeValue, reader: this.#modules.get(element.tree)?.reader, text, textStart };
  }

  /** Records a module read for compiling: where its elements start, and how to read it again to locate an error. */
  addModule(module: LoadedModule): void {
    this.#modules.set(module.document.tree, module);
  }

  /** The id of a parameter name, the same for every template that declares or passes it, in any package of the run. */
  parameterId(key: string): number {
    return computeIfAbsent(this.parameterIds, key, () => this.parameterIds.size);
  }

  /** The mode of a name, made when first named. */
  findOrCreateMode(key: string): Mode {
    return computeIfAbsent(this.modes, key, () => new Mode(key));
  }

  /** Checks each `default-collation` of a module: XTSE0125 for one that names no collation it can use. */
  checkDefaultCollations(top: XdmNode): void {
    const { tree } = top;
    for (let attribute = 0; attribute < tree.attributeCount; attribute++) {
      if (tree.attributeName(attribute).localName !== 'default-collation') continue;
      // A static error, though no expression may be in its scope.
      this.evaluationContextOf(XdmNode.of(tree, tree.attributeOwners[attribute] as number));
    }
  }

  /** Whether an element is read in forwards-compatible mode: the nearest `version` on it or outside it is later than this processor's. */
  isForwardsCompatible(element: XdmNode): boolean {
    return this.#elementContext(element).version > LATEST_VERSION;
  }

  /** Whether an element's effective version is earlier than this processor's. */
  isEarlierVersion(element: XdmNode): boolean {
    return this.#elementContext(element).version < LATEST_VERSION;
  }

  /** An attribute an element must have; XTSE0010 without it. */
  requiredAttribute(element: XdmNode, name: string): string {
    return element.attribute(name) ?? this.failMissingAttribute(element, name);
  }

  /** Raises XTSE0010 for an element without an attribute it must have. */
  failMissingAttribute(element: XdmNode, name: string): never {
    return this.fail('XTSE0010', `${(element.nodeName as QName).toString()} needs a ${name} attribute`, element);
  }

  /** Raises `code` for a value an attribute cannot have. */
  failInvalidValue(element: XdmNode, attribute: string, value: string, code = 'XTSE0020'): never {
    return this.fail(code, `${attribute} cannot be "${value}"`, element, attribute);
  }

  /** A yes-or-no attribute's value, or the default when the element has none. */
  booleanAttribute(element: XdmNode, name: string, defaultValue: 'yes' | 'no' = 'no', namespaceURI = ''): boolean {
    const attributeText = element.attribute(name, namespaceURI);
    if (attributeText === undefined) return defaultValue === 'yes';
    const value = trimWhitespace(attributeText);
    return (
      BOOLEAN_TOKENS.get(value) ?? this.fail('XTSE0020', `${name} must be yes or no, not "${value}"`, element, name)
    );
  }

  /** The namespaces in scope for an element, by prefix; the default namespace, when there is one, under `''`. */
  namespaces(element: XdmNode): ReadonlyMap<string, string> {
    return this.#elementContext(element).namespaces;
  }

  /** What an element gives the expressions written on it, made once. */
  #elementContext(element: XdmNode): ElementContext {
    return ElementContext.of(
      element,
      computeIfAbsent(this.#elementContexts, element.tree, () => [])
    );
  }

  /**
   * A name an attribute gives, as a prefixed QName or `Q{uri}local`, unprefixed in `defaultNamespace`; `codes`
   * are the errors for a name that is not one and for an undeclared prefix.
   */
  name(
    element: XdmNode,
    text: string,
    attribute: string,
    defaultNamespace = '',
    codes: NameErrors = STATIC_NAME_ERRORS
  ): ResolvedName {
    const namespaces = this.namespaces(element);
    return resolveName(text, namespaces, defaultNamespace, codes, this.locationOf(element), attribute);
  }

  /**
   * A name test as written: `*`, `*:local`, `prefix:*`, `Q{uri}*`, or a name, unprefixed in `defaultNamespace`;
   * `codes` are the errors for a name that is not one and for an undeclared prefix.
   */
  nameTest(
    token: string,
    element: XdmNode,
    attribute: string,
    defaultNamespace = '',
    codes: NameErrors = STATIC_NAME_ERRORS
  ): NameTest {
    if (token === ANY_LOCAL_NAME) return { namespaceURI: undefined, localName: undefined };
    if (token.startsWith(ANY_NAMESPACE)) {
      const localName = token.slice(ANY_NAMESPACE.length);
      if (!isNcName(localName)) this.fail(codes.invalid, `"${token}" is not a name test`, element, attribute);
      return { namespaceURI: undefined, localName };
    }
    // A namespace wildcard resolves its prefix as a name in the namespace would.
    const isAnyName = token.endsWith(`:${ANY_LOCAL_NAME}`) || token.endsWith(`}${ANY_LOCAL_NAME}`);
    const lexicalName = isAnyName ? `${token.slice(0, -ANY_LOCAL_NAME.length)}any` : token;
    const { namespaceURI, localName } = this.name(element, lexicalName, attribute, defaultNamespace, codes);
    return { namespaceURI, localName: isAnyName ? undefined : localName };
  }

  /** The expanded key of a name an attribute gives, such as a variable's or a mode's; `codes` are the errors for a name computed as the stylesheet runs. */
  key(element: XdmNode, text: string, attribute: string, codes?: NameErrors): string {
    return expandedKey(this.name(element, text, attribute, '', codes));
  }

  /** The expanded key of a declaration's name, or `unnamedKey` when it has none; XTSE0010 for none without it. */
  declaredKey(element: XdmNode, unnamedKey?: string): string {
    if (unnamedKey !== undefined && element.attribute('name') === undefined) return unnamedKey;
    return this.key(element, this.requiredAttribute(element, 'name'), 'name');
  }

  /** The key of the mode in force at an element when it names none: what the nearest `default-mode` says, or the unnamed mode. */
  defaultModeKeyOf(element: XdmNode): string {
    const [nearest] = standardAttributesInScope(element, 'default-mode');
    if (nearest === undefined) return UNNAMED_MODE;
    const value = trimWhitespace(nearest.value);
    return value === '#unnamed' ? UNNAMED_MODE : this.key(nearest.element, value, 'default-mode');
  }

  /** The default namespace of element names and types in an element's expressions, as `xpath-default-namespace` sets it. */
  defaultElementNamespace(element: XdmNode): string {
    return this.#elementContext(element).defaultElementNamespace;
  }

  /** The collation a URI names where an element is written; undefined for one the processor does not have. */
  findCollation(uri: string, element: XdmNode): Collation | undefined {
    return findCollation(this.compilerState, uri, element.baseURI ?? undefined);
  }

  /**
   * What the functions prepared on an element read as they run, shared by all its expressions. Its default collation is
   * the first known one the nearest `default-collation` lists, XTSE0125 when none is known, else the codepoint collation.
   */
  evaluationContextOf(element: XdmNode): EvaluationContext {
    const context = this.#elementContext(element);
    context.evaluationContext ??= this.#createEvaluationContext(context);
    return context.evaluationContext;
  }

  /** An evaluation context for an element's context, or its parent's when the element changes nothing in it. */
  #createEvaluationContext({
    element,
    parent,
    namespaces,
    defaultElementNamespace,
  }: ElementContext): EvaluationContext {
    const defaultCollations = standardAttribute(element, 'default-collation');
    // An element with a default collation of its own reads none from outside it.
    const inherited =
      parent === undefined || defaultCollations !== undefined ? undefined : this.evaluationContextOf(parent.element);
    const isUnchanged =
      namespaces === inherited?.namespaces &&
      defaultElementNamespace === inherited.defaultElementNamespace &&
      !setsBaseURI(element);
    if (isUnchanged) return inherited;
    return new EvaluationContext({
      namespaces,
      defaultElementNamespace,
      baseURI: element.baseURI ?? undefined,
      defaultCollation:
        defaultCollations === undefined
          ? (inherited?.defaultCollation ?? codepointCollation)
          : this.#findDefaultCollation(element, defaultCollations),
      decimalFormats: this.decimalFormats,
      compilerState: this.compilerState,
      functionLookupLibrary: this.packageFunctions,
    });
  }

  /** The first collation a `default-collation` lists that the processor has; XTSE0125 when it has none. */
  #findDefaultCollation(element: XdmNode, defaultCollations: string): Collation {
    for (const uri of splitWhitespace(defaultCollations)) {
      const collation = this.findCollation(uri, element);
      if (collation !== undefined) return collation;
    }
    return this.fail('XTSE0125', 'None of the default collations is supported', element, 'default-collation');
  }

  /** The stylesheet's `fn:doc` as a call written on an element would make it, for an instruction that reads documents. */
  documentReader(element: XdmNode): FunctionImplementation {
    const doc = this.boundFunctions.find(FN_NAMESPACE, 'doc', 1) as FocusFreeFunction;
    return doc.implementationForCall(this.evaluationContextOf(element), undefined);
  }

  /**
   * Whether an element, or the attribute named, is processed with XSLT 1.0 behavior (§3.9.1): its effective version, the
   * nearest `[xsl:]version`, is below 2.0. A text value template never is, as XSLT 1.0 had none.
   */
  isBackwardsCompatible(element: XdmNode, attribute?: string): boolean {
    return attribute !== TEXT_CONTENT && this.#elementContext(element).version < BACKWARDS_COMPATIBLE_BELOW;
  }

  /**
   * A static context for an expression written in an element's attribute, with the stylesheet's functions and global
   * variables, and its own text, host and error locator; in XPath 1.0 compatibility mode where it has XSLT 1.0 behavior.
   */
  staticContextOf(
    element: XdmNode,
    text: string,
    attribute: string,
    host?: ExpressionHost,
    functionErrorLocator?: ErrorLocator
  ): StaticContext {
    const region = host?.region;
    let evaluationContext = this.evaluationContextOf(element);
    let functions = region?.original?.functions ?? this.boundFunctions;
    let xpath10Compatible = this.isBackwardsCompatible(element, attribute);
    // A static expression has the functions, default collation and compatibility mode §9.7 gives it.
    if (region?.isStatic === true) {
      functions = this.#staticFunctions;
      evaluationContext = evaluationContext.with({
        functionLookupLibrary: functions,
        defaultCollation: codepointCollation,
      });
      xpath10Compatible = false;
    }
    return new StaticContext({
      text,
      evaluationContext,
      functions,
      findOuterVariable: (key) => this.#findOuterVariable(key, region),
      xpath10Compatible,
      host,
      compileMissingCall: xpath10Compatible ? compileDeferredMissingCall : undefined,
      functionErrorLocator,
    });
  }

  /** Reads a global variable by its expanded key from code in `region`, or undefined when none has it, as none does within its own declaration. */
  #findOuterVariable(key: string, region: CodeRegion | undefined): Expression | undefined {
    if (key === region?.globalKey) return;
    const global = key === ORIGINAL_KEY ? region?.original?.global : this.globalsByKey.get(key);
    const staticValue = this.staticValues.get(key);
    // A static variable gives way to a global one of the name that is not static, which has the higher precedence.
    if (staticValue !== undefined && global?.isStatic !== false) return new ConstantValue(staticValue);
    if (global === undefined) return;
    const index = global.index;
    const isSynchronous = region?.isSynchronous === true;
    if (isSynchronous) this.requirementsOf(region).globalIndexesReadSynchronously.add(index);
    // Code that never waits reads a global fetched before the run starts.
    const isAsync = !isSynchronous && this.isGlobalAsync(key);
    return new GlobalVariableReference(index, isAsync, typeOfSequenceType(global.type));
  }

  /**
   * Runs a step of compiling an expression that starts at `start` in an attribute's value, turning an XPath static error
   * into one located in the stylesheet, which quotes the text near it.
   */
  compileInAttribute<Result>(element: XdmNode, attribute: string, step: () => Result, start = 0): Result {
    try {
      return step();
    } catch (error) {
      if (!(error instanceof XPathException) || error instanceof XsltException) throw error;
      const { code, description, cause } = error;
      // XPath raises a static error with its location and text; compiling defers every other error to the run.
      const span = spanOf(error) as TextSpan;
      const text = error.text as string;
      const message = describeAt(description, text, span.end);
      const attributeExpression = this.#attributeExpression(element, attribute, text, start);
      throw errorInAttribute(code, message, attributeExpression, span.start, undefined, cause);
    }
  }

  /** A sequence type an attribute gives, such as `as="xs:string*"`; XTSE1660 for one only typed nodes match. */
  parseSequenceType(element: XdmNode, text: string, attribute = 'as'): SequenceTypeMatcher {
    const namespaces = this.namespaces(element);
    const type = this.compileInAttribute(element, attribute, () =>
      sequenceTypeFromText(text, (prefix) => namespaces.get(prefix), this.defaultElementNamespace(element))
    );
    if (type !== SequenceTypes.EMPTY && passesOnlyTypedNodes(type.itemType.shape))
      this.fail('XTSE1660', `${attribute}="${text}" needs a schema-aware processor`, element, attribute);
    return type;
  }

  /** The sequence type an element's `as` attribute gives, or undefined when it has none. */
  asType(element: XdmNode): SequenceTypeMatcher | undefined {
    const as = element.attribute('as');
    return as === undefined ? undefined : this.parseSequenceType(element, as);
  }

  /** The type a declaration's `as` attribute gives; `item()*` when it has none. */
  declaredType(element: XdmNode): SequenceTypeMatcher {
    return this.asType(element) ?? SequenceTypes.ANY_ITEMS;
  }

  /**
   * Compiles an expression written on an element, with the frame's variables in scope. Its context
   * item is what `current()` gives; `start` is where the text starts in the attribute's value.
   */
  compileExpression(element: XdmNode, text: string, attribute: string, frame: Frame, start = 0): Expression {
    const syntax = this.compileInAttribute(element, attribute, () => this.parse(text), start);
    const host = new ExpressionHost(frame.region);
    return this.compileSyntax(element, syntax, text, attribute, frame, host, start);
  }

  /**
   * `compileExpression` for an expression already parsed, such as a part of a pattern; `text` is the text it was
   * parsed from, `host` what XSLT's functions in it see. A pattern's expressions share its host.
   */
  compileSyntax(
    element: XdmNode,
    syntax: ExpressionSyntax,
    text: string,
    attribute: string,
    frame: Frame,
    host: ExpressionHost,
    start = 0
  ): Expression {
    const build = (): Expression => {
      const attributeExpression = this.#attributeExpression(element, attribute, text, start);
      const context = this.staticContextOf(element, text, attribute, host, locatorAt(attributeExpression));
      const built = buildExpression(syntax, context, frame.slotCount, frame.scope);
      frame.ensureSize(built.slotCount);
      if (host.region.isSynchronous === true) {
        const { resourcesReadSynchronously } = this.requirementsOf(host.region);
        for (const uri of built.resourceURIs) resourcesReadSynchronously.add(uri);
      }
      const { expression } = built;
      const { currentSlot } = host;
      // A pattern's current() gives the item being matched, which no slot of the expression holds.
      if (currentSlot.isInPattern || !currentSlot.isUsed) return new LocatedExpression(expression, attributeExpression);
      // current() reads a slot above every one the expression uses, written as it starts.
      currentSlot.slot = built.slotCount;
      frame.ensureSize(built.slotCount + 1);
      return new LocatedExpression(new CurrentItemExpression(expression, built.slotCount), attributeExpression);
    };
    return this.compileInAttribute(element, attribute, build, start);
  }

  /** An expression's syntax tree, parsed once however often the stylesheet writes it; XPST0003 for one that does not parse. */
  parse(text: string): ExpressionSyntax {
    return computeIfAbsent(this.#syntaxTrees, text, () => parseXPath(text));
  }

  /** Drops what only compiling needs, once the stylesheet has compiled. */
  finish(): void {
    this.#syntaxTrees.clear();
    this.#uncheckedFallbacks.clear();
    this.#elementContexts.clear();
    for (const { reader } of this.#modules.values()) reader?.release();
  }

  /** Whether a global's value may be async, as what it reads may be. */
  isGlobalAsync(key: string): boolean {
    return this.areGlobalsAndTemplatesAsync || this.asyncKeys.has(key);
  }

  /** Whether a template rule, named template or attribute set may be async. */
  get areTemplatesAsync(): boolean {
    return this.areGlobalsAndTemplatesAsync || this.asyncKeys.has(TEMPLATES_NODE_KEY);
  }

  /** The `xsl:fallback` elements of each stylesheet tree yet to be checked for static errors, by index. */
  readonly #uncheckedFallbacks = new Map<Tree, Set<number>>();

  /** The requirements that code in `region` adds to: spare ones where the code is unreachable. */
  requirementsOf(region: CodeRegion | undefined): StylesheetRequirements {
    return region?.isUnreachable === true ? new StylesheetRequirements() : this.requirements;
  }

  /** The `xsl:fallback` elements of a stylesheet tree yet to be checked for static errors, found in its index of names. */
  uncheckedFallbacks(tree: Tree): Set<number> {
    return computeIfAbsent(this.#uncheckedFallbacks, tree, () => {
      const name = tree.names.lookup(XSLT_NAMESPACE, 'fallback');
      return new Set(name === NO_NAME ? [] : tree.findElementsByName(name));
    });
  }

  /**
   * The static context options of the target expressions `xsl:evaluate` compiles on an element: the element's, with the
   * stylesheet's functions it may call and no global variables; `text` and the namespaces are replaced as it runs.
   */
  targetExpressionOptions(element: XdmNode): StaticContextOptions {
    const functions = this.#targetExpressionFunctions;
    const evaluationContext = this.evaluationContextOf(element).with({ functionLookupLibrary: functions });
    return { text: '', evaluationContext, functions };
  }
}

/** Whether only nodes a schema has typed pass an item test, such as `element(*, xs:integer)`, also as a document's element. */
function passesOnlyTypedNodes(shape: ItemShape | undefined): boolean {
  if (shape?.kind === 'node') return passesOnlyTypedNodes(shape.element?.shape);
  return shape?.kind === 'nothing' && !shape.atomic;
}

/** What locates errors at an expression where it is written; made here, so that it keeps nothing of the compiler. */
function locatorAt(attributeExpression: AttributeExpression): ErrorLocator {
  return (error) => errorInExpression(error, attributeExpression);
}

/** Whether an element sets a base URI of its own, by `xml:base` or as the top of an external entity. */
function setsBaseURI(element: XdmNode): boolean {
  return element.attribute('base', XML_NAMESPACE) !== undefined || element.tree.baseURIs.has(element.index);
}
