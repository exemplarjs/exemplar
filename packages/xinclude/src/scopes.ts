import {
  escapeAndResolveTargetURI,
  EXTERNAL_ENTITY,
  type ExternalEntity,
  namespacesInScope,
  type StreamReader,
  XML_NAMESPACE,
} from '@exemplarjs/xml/internal';

/** The namespace bindings in scope, by prefix. */
export type Namespaces = ReadonlyMap<string, string>;

/** An `xml:` attribute in scope, linked to the ones in scope before it. */
interface XmlAttribute {
  readonly name: string;
  readonly value: string;
  readonly outer: XmlAttribute | undefined;
}

/** The base URI of a document or element, resolved when first asked for, as few elements' are. */
export class BaseURI {
  /** The base URI around it; `''` when it is not known. */
  readonly enclosingURI: string;
  /** What is resolved against that, such as an `xml:base`; undefined for nothing. */
  readonly #reference: string | undefined;
  #uri: string | undefined;

  constructor(reference: string | undefined, enclosingURI: string) {
    this.#reference = reference;
    this.enclosingURI = enclosingURI;
  }

  /** The base URI itself; `''` when it is not known. */
  get uri(): string {
    this.#uri ??=
      this.#reference === undefined
        ? this.enclosingURI
        : escapeAndResolveTargetURI(this.#reference, this.enclosingURI || undefined);
    return this.#uri;
  }
}

/** What is in scope at an element, or at the top of a document. */
export interface Scope {
  /** Its base URI; below an element moved under another parent, the one it has there. */
  readonly base: BaseURI;
  /** Its base URI where it comes from, which an href on it resolves against. */
  readonly sourceBase: BaseURI;
  readonly lang: string | undefined;
  readonly namespaces: Namespaces;
  /** The last `xml:` attribute of the element and those around it; undefined when there is none. */
  readonly xmlAttributes: XmlAttribute | undefined;
  /** The innermost external entity the element is in; undefined in the document's own text. */
  readonly entity: ExternalEntity | undefined;
}

/** What the include parent is like, which included elements are fixed up against. */
export interface Parent extends Scope {
  /** Whether the xi:include stands for the document element, which only one element may replace. */
  readonly isRoot: boolean;
  /** For the document element, how many elements it has been replaced with so far. */
  rootElementCount: number;
}

/**
 * What is in scope at each open element of a document, and at depth 0 the document's. An included
 * element is fixed up by comparing what is in scope at it with what is in scope at the xi:include it
 * replaces, so both documents keep one of these.
 */
export class ScopeStack {
  /** The depth of the innermost open element, 0 outside the document element. */
  depth = 0;
  /** What is in scope at each depth; an element that changes nothing shares its parent's. */
  readonly #scopes: Scope[];

  constructor(base: BaseURI) {
    const namespaces: Namespaces = new Map();
    this.#scopes = [
      { base, sourceBase: base, lang: undefined, namespaces, xmlAttributes: undefined, entity: undefined },
    ];
  }

  /** Enters the element a start tag opens, recording what is in scope there; `defaultBase` stands for an xml:base it lacks. */
  enter(tag: StreamReader, defaultBase?: string): void {
    const outer = this.scopeAt(this.depth++);
    const xmlAttributes = xmlAttributesInScope(outer.xmlAttributes, tag);
    const namespaces = namespacesInScope(outer.namespaces, tag);
    const entity = tag[EXTERNAL_ENTITY];
    const isUnchanged =
      xmlAttributes === outer.xmlAttributes &&
      namespaces === outer.namespaces &&
      entity === outer.entity &&
      defaultBase === undefined;
    if (isUnchanged) {
      this.#scopes[this.depth] = outer;
      return;
    }
    const xmlBase = ownValue('xml:base', xmlAttributes, outer.xmlAttributes) ?? defaultBase;
    const entityBase = entityBaseIn(entity, outer);
    const base = elementBase(outer.base, entityBase, xmlBase);
    const sourceBase = outer.sourceBase === outer.base ? base : elementBase(outer.sourceBase, entityBase, xmlBase);
    const lang = ownValue('xml:lang', xmlAttributes, outer.xmlAttributes) ?? outer.lang;
    this.#scopes[this.depth] = { base, sourceBase, lang, namespaces, xmlAttributes, entity };
  }

  /** Leaves the innermost open element; returns the depth it was at. */
  leave(): number {
    return this.depth--;
  }

  /** What is in scope at an open element, or at depth 0 the document's. */
  scopeAt(depth: number): Scope {
    return this.#scopes[depth] as Scope;
  }

  /** The base URI around the innermost open element; `''` when it is not known. */
  get enclosingBaseURI(): string {
    const { base } = this.scopeAt(this.depth);
    // An element with nothing to change it has its parent's own.
    return this.depth > 0 && base === this.scopeAt(this.depth - 1).base ? base.uri : base.enclosingURI;
  }

  /** Puts the innermost open element under another parent, with the attributes `tag` gives it in the result; it keeps its language. */
  reparent(parent: Scope, tag: StreamReader): void {
    const { depth } = this;
    const xmlAttributes = xmlAttributesInScope(parent.xmlAttributes, tag);
    const xmlBase = ownValue('xml:base', xmlAttributes, parent.xmlAttributes);
    const base = new BaseURI(xmlBase, entityBaseIn(tag[EXTERNAL_ENTITY], parent) ?? parent.base.uri);
    const namespaces = namespacesInScope(parent.namespaces, tag);
    this.#scopes[depth - 1] = { ...this.scopeAt(depth - 1), xmlAttributes: parent.xmlAttributes };
    this.#scopes[depth] = { ...this.scopeAt(depth), base, namespaces, xmlAttributes };
  }

  /** Puts what is in scope above a part of a document at depth 0, for elements read from it. */
  setOrigin(origin: Scope): void {
    this.#scopes[0] = origin;
  }
}

/** An element's base URI: the one around it, unless it starts an external entity or has an xml:base. */
function elementBase(outer: BaseURI, entityBase: string | undefined, xmlBase: string | undefined): BaseURI {
  return entityBase === undefined && xmlBase === undefined ? outer : new BaseURI(xmlBase, entityBase ?? outer.uri);
}

/** The base URI an element in an external entity has from it; undefined when the one around it is in the same one (XML Base §4.2). */
function entityBaseIn(entity: ExternalEntity | undefined, outer: Scope): string | undefined {
  return entity === outer.entity ? undefined : entity?.uri;
}

/** The `xml:` attributes in scope at a start tag: those around it, then its own, which few elements have. */
function xmlAttributesInScope(outer: XmlAttribute | undefined, tag: StreamReader): XmlAttribute | undefined {
  let attributes = outer;
  for (let i = 0, count = tag.attributeCount(); i < count; i++) {
    if (tag.attributeNamespace(i) !== XML_NAMESPACE) continue;
    attributes = { name: tag.attributeName(i), value: tag.attributeValue(i), outer: attributes };
  }
  return attributes;
}

/** The value of an element's own `xml:` attribute, one in scope at it but not in `outer`; undefined when it lacks it. */
function ownValue(
  name: string,
  inScope: XmlAttribute | undefined,
  outer: XmlAttribute | undefined
): string | undefined {
  let attribute = inScope;
  while (attribute !== outer && attribute?.name !== name) attribute = attribute?.outer;
  return attribute === outer ? undefined : attribute?.value;
}

/** The `xml:` attributes in scope, outermost first, as qualified name and value. */
export function xmlAttributeList(innermost: XmlAttribute | undefined): [string, string][] {
  const list: [string, string][] = [];
  for (let attribute = innermost; attribute !== undefined; attribute = attribute.outer)
    list.push([attribute.name, attribute.value]);
  return list.toReversed();
}
