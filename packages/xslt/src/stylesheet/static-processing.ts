import {
  AttributeFlag,
  EMPTY_SEQUENCE,
  isAtomicValue,
  isNode,
  type NameTable,
  NodeKind,
  type Tree,
  TreeBuilder,
  type XdmItem,
  XdmNode,
  type XdmValue,
} from '@exemplarjs/xdm';
import {
  copyDeclarations,
  copyInScopeNamespaces,
  copyNodeStart,
  copyTreeWithout,
  itemsOf,
  ROOT_NODE,
  TreeWalker,
} from '@exemplarjs/xdm/internal';
import type { Location } from '@exemplarjs/xml';
import type { Converters } from '@exemplarjs/xpath';
import {
  ASYNC,
  type DynamicContext,
  effectiveBooleanValue,
  after,
  type Awaitable,
  type ResourcePool,
  type SequenceTypeMatcher,
  stringResult,
  strictlyEqual,
} from '@exemplarjs/xpath/internal';
import type { TransformListener } from '@/api/transform-listener';
import { ElementCompiler } from '@/compile/element-compiler';
import { compileValueTemplate } from '@/compile/expressions';
import { Frame, STATIC_EXPRESSION } from '@/compile/frame';
import type { StylesheetCompiler } from '@/compile/stylesheet-compiler';
import { convertToType, displayName, errorAtLocation, parameterFromJS, parameterRole } from '@/errors';
import { createFrame, evaluateIn, FINISHED, forEachIndex } from '@/runtime/core';
import { UNNAMED_MODE } from '@/runtime/templates/modes';
import { Transform } from '@/runtime/transform/transform';
import { insignificantWhitespace } from './content.ts';
import { type LoadedModule, locationsByNode } from './loader.ts';
import { isModuleReference, isYes, XSLT_NAMESPACE } from './syntax.ts';
import { findElementEntry } from './vocabulary.ts';

// Module-level constants, so V8 can inline them; an imported binding is read again on every use.
const { DOCUMENT, ELEMENT } = NodeKind;

/** What the name of a shadow attribute starts with. */
const SHADOW_PREFIX = '_';

/** The shadow attribute that gives `use-when` its value. */
const SHADOW_USE_WHEN = `${SHADOW_PREFIX}use-when`;

/** Passed as `isUsed` for an element left out of the copy. */
const EXCLUDED = false;

/** A shadow attribute of an element: its name code and its value template. */
type ShadowAttribute = readonly [nameCode: number, value: string];

/** An element's attributes, and, on an XSLT element, its shadow attributes apart, still to be resolved: `_use-when` and the others. */
class ElementAttributes {
  readonly valuesByNameCode = new Map<number, string>();
  readonly useWhenShadows: ShadowAttribute[] = [];
  readonly otherShadows: ShadowAttribute[] = [];
  readonly #names: NameTable;

  constructor({ tree, index }: XdmNode, isXslt: boolean) {
    this.#names = tree.names;
    const limit = tree.attributeLimit(index);
    for (let attribute = tree.firstAttribute(index); attribute < limit; attribute++) {
      const nameCode = tree.attributeNames[attribute] as number;
      const value = tree.attributeValues[attribute] as string;
      const { namespaceURI, localName } = tree.names.qName(nameCode);
      if (!isXslt || namespaceURI !== '' || !localName.startsWith(SHADOW_PREFIX))
        this.valuesByNameCode.set(nameCode, value);
      else (localName === SHADOW_USE_WHEN ? this.useWhenShadows : this.otherShadows).push([nameCode, value]);
    }
  }

  /** An attribute's value, as written or as its shadow attribute gave it; undefined when there is none of the name. */
  get(localName: string, namespaceURI = ''): string | undefined {
    const expected = this.#names.lookup(namespaceURI, localName);
    for (const [nameCode, value] of this.valuesByNameCode)
      if (this.#names.expandedName(nameCode) === expected) return value;
    return undefined;
  }
}

/** The local names of the attributes that make a module need static processing, besides shadow attributes. */
const STATIC_ATTRIBUTES = new Set(['use-when', 'static']);

/** Whether a module has anything for static processing to do: `use-when`, `static`, or an attribute whose name starts with `_`. */
function needsStaticProcessing(tree: Tree): boolean {
  return [...new Set(tree.attributeNames.slice(0, tree.attributeCount))].some((nameCode) => {
    const { localName } = tree.names.qName(nameCode);
    return STATIC_ATTRIBUTES.has(localName) || localName.startsWith(SHADOW_PREFIX);
  });
}

/** A module without its insignificant whitespace: itself when it has none, otherwise a copy. */
function stripModule(module: LoadedModule): LoadedModule {
  const { tree } = module.document;
  const textNodes = insignificantWhitespace(tree);
  if (textNodes.length === 0) return module;
  const copy = copyTreeWithout(tree, textNodes);
  // Only text nodes are left out, so the copy has the same elements in the same order.
  const starts = module.locations.filter((location) => location !== undefined);
  return { ...module, document: XdmNode.of(copy, ROOT_NODE), locations: locationsByNode(copy, starts) };
}

/**
 * Reads the module an `xsl:import` or `xsl:include` names when static processing meets it, so its static
 * variables are known after; given the declaration's place in the copy, the declaration and its `href`.
 */
export type ReferenceReader = (copied: number, reference: XdmNode, href: string | undefined) => Awaitable<void>;

/**
 * The modules that share an import precedence: a module and those it includes. `parent` is the
 * scope of the module that imports them, whose precedence is higher.
 */
export interface ImportScope {
  readonly parent: ImportScope | undefined;
}

/** Whether a scope is one that another imports, directly or through others. */
function isImportedBy(scope: ImportScope, importer: ImportScope): boolean {
  for (let outer = scope.parent; outer !== undefined; outer = outer.parent) if (outer === importer) return true;
  return false;
}

/** A variable's value when it has neither a `select` nor a type. */
const DEFAULT_VARIABLE_VALUE: XdmValue = stringResult('');

/** A module being copied: the builder and locations of the copy, its import scope, and what reads the modules it names. */
interface ModuleCopy {
  readonly module: LoadedModule;
  readonly tree: Tree;
  readonly builder: TreeBuilder;
  readonly copyLocations: (Location | undefined)[];
  readonly scope: ImportScope;
  readonly readReferencedModule: ReferenceReader | undefined;
  /** The walk of the module: its document, or the element it is embedded as. */
  readonly walker: TreeWalker;
  /** The whitespace the stylesheet strips; text beside an element left out is stripped, or not, as if that element were there. */
  readonly insignificantWhitespace: ReadonlySet<number>;
}

/** The copy of a module before any of its nodes is copied. */
function startCopy(module: LoadedModule, scope: ImportScope, readReferencedModule?: ReferenceReader): ModuleCopy {
  const { tree } = module.document;
  return {
    module,
    tree,
    builder: new TreeBuilder({ names: tree.names, expectedNodes: tree.size }),
    copyLocations: [],
    scope,
    readReferencedModule,
    walker: new TreeWalker(tree, module.embeddedElement?.index),
    insignificantWhitespace: new Set(insignificantWhitespace(tree)),
  };
}

/** Whether a node is a module's outermost element: the one it is embedded as, or a child of its document. */
function isTopElement({ tree, module }: ModuleCopy, node: number): boolean {
  return node === module.embeddedElement?.index || tree.kinds[tree.parents[node] as number] === DOCUMENT;
}

/** Whether two values of a static variable are identical (F&O §1.7): the same nodes, or atomic values of one type and equal by `eq`. */
function areIdentical(first: XdmValue, second: XdmValue): boolean {
  return (
    first.length === second.length &&
    itemsOf(first).every((item, index) => {
      const other = second.at(index) as XdmItem;
      if (isNode(item)) return isNode(other) && item.isSameNode(other);
      // A function item, a map or an array included, is identical to nothing here.
      return isAtomicValue(item) && isAtomicValue(other) && item.type === other.type && strictlyEqual(item, other, {});
    })
  );
}

/**
 * The static processing of stylesheet modules, done before they are compiled: elements whose
 * `use-when` is false are left out, shadow attributes such as `_select` give the attributes they
 * stand for, and static variables and parameters get their values, in document order, for the
 * static expressions after them.
 */
export class StaticProcessor {
  /** Where each static variable was declared, and whether as a parameter, by expanded key. */
  readonly #staticDeclarations = new Map<string, { readonly scope: ImportScope; readonly isParameter: boolean }>();
  readonly #compiler: StylesheetCompiler;
  /** The values given for static parameters, by expanded key. */
  readonly #staticParameters: ReadonlyMap<string, unknown>;
  /** The documents static expressions read, waiting for those that arrive later when `compileAsync` lets them. */
  readonly #resources: ResourcePool;
  /** Hears what `fn:trace` is called with in static expressions. */
  readonly #listener: TransformListener;
  /** How the values of static parameters cross from JavaScript. */
  readonly #converters: Converters;
  #transform: Transform | undefined;

  constructor(
    compiler: StylesheetCompiler,
    parameters: ReadonlyMap<string, unknown>,
    resources: ResourcePool,
    listener: TransformListener,
    converters: Converters
  ) {
    this.#compiler = compiler;
    this.#staticParameters = parameters;
    this.#resources = resources;
    this.#listener = listener;
    this.#converters = converters;
  }

  /**
   * A module as it is compiled, without the whitespace its stylesheet strips: when it has nothing static,
   * only that; otherwise a copy with the static processing done, each module it imports or includes read by
   * `readReferencedModule` as its declaration is met. A promise of it while a static expression or a module it names
   * waits.
   */
  process(module: LoadedModule, scope: ImportScope, readReferencedModule?: ReferenceReader): Awaitable<LoadedModule> {
    const { document, embeddedElement } = module;
    const { tree } = document;
    if (embeddedElement === undefined && !needsStaticProcessing(tree)) return stripModule(module);
    // The original's locations serve the static expressions, which are compiled where they were written.
    this.#compiler.addModule(module);
    const copy = startCopy(module, scope, readReferencedModule);
    const { builder } = copy;
    // An embedded module is copied as the one element of a document of its own.
    if (embeddedElement !== undefined) builder.startDocument(tree.documentURI);
    return after(this.#copyAll(copy), () => {
      if (embeddedElement !== undefined) builder.endDocument();
      const document = XdmNode.of(builder.finish(), ROOT_NODE);
      return { document, locations: copy.copyLocations, reader: module.reader, embeddedElement: undefined };
    });
  }

  /** The expanded keys of the values given for static parameters that no module processed declares a parameter by. */
  undeclaredParameters(): string[] {
    return [...this.#staticParameters.keys()].filter((key) => this.#staticDeclarations.get(key)?.isParameter !== true);
  }

  /** The run static expressions are evaluated in, which has no source, parameters or templates. */
  #staticTransform(): Transform {
    this.#transform ??= new Transform({
      globals: [],
      parameters: new Map(),
      converters: this.#converters,
      baseOutputURI: undefined,
      tracksOutputState: false,
      spaceRules: [],
      globalContextItem: undefined,
      mode: this.#compiler.findOrCreateMode(UNNAMED_MODE),
      unnamedMode: this.#compiler.findOrCreateMode(UNNAMED_MODE),
      resources: this.#resources,
      externalFunctions: new Map(),
      isAsync: this.#resources.isAsync,
      yieldInterval: 0,
      listener: this.#listener,
      temporal: undefined,
    });
    return this.#transform;
  }

  /** The dynamic context a static expression on an element is evaluated in, with the variables its frame holds. */
  #createContext(frame: Frame): DynamicContext {
    return this.#staticTransform().functionCall.context(undefined, 0, 0, createFrame(frame.size));
  }

  /** The value of a static expression written on an element, or a promise of it while a resource it reads waits. */
  #evaluate(element: XdmNode, text: string, attribute: string): Awaitable<XdmValue> {
    const frame = new Frame(ASYNC, STATIC_EXPRESSION);
    const expression = this.#compiler.compileExpression(element, text, attribute, frame);
    return evaluateIn(expression, this.#createContext(frame));
  }

  /** Whether an element is an XSLT declaration this version does not define, which forwards-compatible mode ignores (§3.10). */
  #isIgnoredDeclaration(copy: ModuleCopy, element: XdmNode): boolean {
    return (
      findElementEntry(element.localName) === undefined &&
      isTopElement(copy, copy.tree.parents[element.index] as number) &&
      this.#compiler.isForwardsCompatible(element)
    );
  }

  /** The text a shadow attribute's value template gives, or a promise of it. */
  #evaluateShadowAttribute(element: XdmNode, text: string, attribute: string): Awaitable<string> {
    const frame = new Frame(ASYNC, STATIC_EXPRESSION);
    const template = compileValueTemplate(new ElementCompiler(element, this.#compiler, frame), text, attribute);
    return template.evaluateAsStringAsync(this.#createContext(frame));
  }

  /** Copies what is left of a module's walk, with the static processing done, each node copied before the next. */
  #copyAll(copy: ModuleCopy): Awaitable<void> {
    const { walker } = copy;
    while (walker.next()) {
      const pending = this.#copyNode(copy);
      if (pending !== undefined) return pending.then(() => this.#copyAll(copy));
    }
    return FINISHED;
  }

  /** Copies the node a module's walk is at, unless it is stripped: an end ends what was started. */
  #copyNode(copy: ModuleCopy): Awaitable<void> {
    const { tree, builder, walker } = copy;
    const { node } = walker;
    if (walker.isEnd) builder.endElement();
    else if (tree.kinds[node] === ELEMENT) return this.#copyElement(copy, node);
    else if (!copy.insignificantWhitespace.has(node)) copyNodeStart(tree, node, builder);
    return FINISHED;
  }

  /** Resolves some shadow attributes of an element, each by the attribute it gives a value to. */
  #resolveShadowAttributes(
    element: XdmNode,
    shadows: readonly ShadowAttribute[],
    attributes: ElementAttributes
  ): Awaitable<void> {
    const names = element.tree.names;
    return forEachIndex(shadows.length, (index) => {
      const [nameCode, value] = shadows[index] as ShadowAttribute;
      const { localName } = names.qName(nameCode);
      const targetNameCode = names.code(localName.slice(SHADOW_PREFIX.length), '');
      return after(this.#evaluateShadowAttribute(element, value, localName), (text) => {
        attributes.valuesByNameCode.set(targetNameCode, text);
      });
    });
  }

  /** Gives a top-level static variable or parameter its value: the one supplied for a parameter, or what its `select` gives. */
  #declareStaticVariable(element: XdmNode, scope: ImportScope, attributes: ElementAttributes): Awaitable<void> {
    const isParameter = element.localName === 'param';
    if (!isParameter && element.localName !== 'variable') return FINISHED;
    if (!isYes(attributes.get('static'))) return FINISHED;
    const compiler = this.#compiler;
    const name = attributes.get('name') ?? compiler.failMissingAttribute(element, 'name');
    const key = compiler.key(element, name, 'name');
    const parameterValue = isParameter ? this.#staticParameters.get(key) : undefined;
    const as = attributes.get('as');
    const type = as === undefined ? undefined : compiler.parseSequenceType(element, as);
    const select = attributes.get('select');
    const isRequired = isParameter && isYes(attributes.get('required'));
    if (isRequired && select !== undefined)
      compiler.fail('XTSE0010', 'A required parameter has no select attribute', element);
    if (parameterValue === undefined && isRequired) this.#failMissingParameter(element, key);
    const previousDeclaration = this.#staticDeclarations.get(key);
    // A declaration in a module that the earlier one's module imports has the lower precedence, and is passed over.
    if (previousDeclaration !== undefined && isImportedBy(scope, previousDeclaration.scope)) return FINISHED;
    return after(this.#evaluateStaticVariable(element, key, parameterValue, select, type), (value) => {
      // One of higher precedence than an earlier one must agree with it: both variables or both parameters, of one value.
      const previousValue = compiler.staticValues.get(key);
      const conflicts =
        previousDeclaration !== undefined &&
        previousDeclaration.scope !== scope &&
        (previousDeclaration.isParameter !== isParameter ||
          previousValue === undefined ||
          !areIdentical(previousValue, value));
      if (conflicts)
        compiler.fail('XTSE3450', `The static variable $${displayName(key)} is declared again differently`, element);
      this.#staticDeclarations.set(key, { scope, isParameter });
      compiler.staticValues.set(key, value);
    });
  }

  /** Raises XTDE0050 for a mandatory static parameter that was given no value. */
  #failMissingParameter(element: XdmNode, key: string): never {
    return this.#compiler.fail('XTDE0050', `The static parameter $${displayName(key)} needs a value`, element);
  }

  /** The value of a static variable or parameter: the one supplied, or what its `select` gives, converted to its type. */
  #evaluateStaticVariable(
    element: XdmNode,
    key: string,
    parameterValue: unknown,
    select: string | undefined,
    type: SequenceTypeMatcher | undefined
  ): Awaitable<XdmValue> {
    if (parameterValue !== undefined) {
      try {
        return parameterFromJS(parameterValue, type, () => parameterRole(key), this.#converters);
      } catch (error) {
        throw errorAtLocation(error, this.#compiler.locationOf(element));
      }
    }
    if (select === undefined) {
      if (type === undefined) return DEFAULT_VARIABLE_VALUE;
      // With a type that does not take the empty sequence there is no default.
      if (!type.matches(EMPTY_SEQUENCE)) this.#failMissingParameter(element, key);
      return EMPTY_SEQUENCE;
    }
    // A parameter's default is its supplied value when it is given none (XSLT §9.2.1).
    const code = element.localName === 'param' ? 'XTTE0590' : 'XTTE0570';
    return after(this.#evaluate(element, select, 'select'), (value) => {
      if (type === undefined) return value;
      try {
        return convertToType(value, type, () => `The value of $${displayName(key)}`, code);
      } catch (error) {
        throw errorAtLocation(error, this.#compiler.locationOf(element), 'as');
      }
    });
  }

  /** Copies an element unless its `use-when` is false, its shadow attributes resolved; a static variable at the top level gets its value. */
  #copyElement(copy: ModuleCopy, node: number): Awaitable<void> {
    const element = XdmNode.of(copy.tree, node);
    const isXslt = element.namespaceURI === XSLT_NAMESPACE;
    const attributes = new ElementAttributes(element, isXslt);
    // An ignored declaration is left out with its content before any of its attributes is read.
    const isIgnored = isXslt && this.#isIgnoredDeclaration(copy, element);
    return after(isIgnored ? EXCLUDED : this.#resolveAttributes(element, isXslt, attributes), (isIncluded) =>
      this.#copyIfIncluded(copy, element, attributes, isIncluded)
    );
  }

  /** Resolves an element's shadow attributes, and says whether its `use-when` keeps it. */
  #resolveAttributes(element: XdmNode, isXslt: boolean, attributes: ElementAttributes): Awaitable<boolean> {
    // A shadow use-when is resolved first, and the others only for an element it keeps (XSLT §3.14.1).
    // Most elements wait for nothing, so they are copied without making a step to run later.
    return after(this.#resolveShadowAttributes(element, attributes.useWhenShadows, attributes), () => {
      const useWhen = attributes.get('use-when', isXslt ? '' : XSLT_NAMESPACE);
      // An error in it keeps its code (§9.7).
      const useWhenResult =
        useWhen === undefined || after(this.#evaluate(element, useWhen, 'use-when'), effectiveBooleanValue);
      return after(useWhenResult, (isIncluded) =>
        isIncluded
          ? after(this.#resolveShadowAttributes(element, attributes.otherShadows, attributes), () => isIncluded)
          : isIncluded
      );
    });
  }

  /**
   * Copies an element unless `use-when` leaves it out, after giving a static variable at the top level its value and
   * loading the module an import or include names: its base URI, namespaces, attributes and content.
   */
  #copyIfIncluded(
    copy: ModuleCopy,
    element: XdmNode,
    attributes: ElementAttributes,
    isIncluded: boolean
  ): Awaitable<void> {
    const { tree, builder } = copy;
    const node = element.index;
    const isOutermost = isTopElement(copy, node);
    // A module's outermost element stays, with what it says of the module, and loses its content.
    if (!isIncluded && !isOutermost) {
      copy.walker.skip();
      return FINISHED;
    }
    const isDeclaration = !isOutermost && isTopElement(copy, tree.parents[node] as number);
    const isXsltDeclaration = isDeclaration && element.namespaceURI === XSLT_NAMESPACE;
    const href = attributes.get('href');
    return after(isXsltDeclaration ? this.#declareStaticVariable(element, copy.scope, attributes) : FINISHED, () => {
      const copied = builder.startElement(tree.nameCodes[node] as number);
      const referenced =
        isXsltDeclaration && isModuleReference(element) ? copy.readReferencedModule?.(copied, element, href) : FINISHED;
      return after(referenced, () => {
        copy.copyLocations[copied] = copy.module.locations[node];
        // The outermost element of an embedded module has the base URI and namespaces it has in its document.
        const isEmbedded = isOutermost && copy.module.embeddedElement !== undefined;
        const base = isEmbedded ? (element.baseURI ?? undefined) : tree.baseURIs.get(node);
        if (base !== undefined) builder.setBaseURI(copied, base);
        if (isEmbedded) copyInScopeNamespaces(tree, node, builder);
        else copyDeclarations(tree, node, builder);
        for (const [nameCode, value] of attributes.valuesByNameCode)
          builder.attribute(nameCode, value, AttributeFlag.NONE);
        if (!isIncluded) {
          copy.walker.skip();
          builder.endElement();
        }
        return FINISHED;
      });
    });
  }
}
