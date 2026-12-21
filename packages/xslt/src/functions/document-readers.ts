import { EMPTY_SEQUENCE, inDocumentOrder, isNode, type XdmItem, type XdmNode, type XdmValue } from '@exemplarjs/xdm';
import { sequenceOf, SingletonSequence } from '@exemplarjs/xdm/internal';
import { fragmentId, hasScheme, isNcName, splitFragment } from '@exemplarjs/xml/internal';
import {
  after,
  type CallContext,
  definePreparedFunction,
  FN_NAMESPACE,
  type FocusFreeFunction,
  type FunctionDefinition,
  type FunctionImplementation,
  functionLibrary,
  asynchronous,
  type EvaluationContext,
  stringValueOf,
} from '@exemplarjs/xpath/internal';
import { dynamicError } from '@/errors';
import { forEachIndex } from '@/runtime/core';
import { readDocument } from '@/runtime/documents/documents';
import type { SpaceRule } from '@/runtime/documents/strip-space';
import { useAccumulators } from '@/runtime/indexes/accumulators';
import { transformOf } from '@/runtime/transform/transform';

/** The base URI a base node gives a URI, if there is such a node; XTDE1162 for a relative URI and a node with no base URI. */
function baseURIOf(baseNode: XdmNode | undefined, relative: string): string | undefined {
  const baseURI = baseNode?.baseURI;
  if (baseURI === null && !hasScheme(relative))
    dynamicError('XTDE1162', 'The node a relative URI is resolved against has no base URI');
  return baseURI ?? undefined;
}

/** The ID of the element a fragment identifier names, an NCName once its escapes are decoded (§20.1); XTDE1160 for any other. */
function idOf(fragment: string): string {
  const id = fragmentId(fragment);
  return id !== undefined && isNcName(id)
    ? id
    : dynamicError('XTDE1160', `#${fragment} is not a fragment identifier XML allows`);
}

/** Makes a run's cache of the documents a stylesheet's calls of `fn:document` have read, by base URIs and URI. */
const createDocumentCache = (): Map<string, XdmNode> => new Map();

/** `fn:document`: the documents its URIs name, each resolved against the node that gives it, the base node, or the stylesheet. */
function documentFunction(strippedDoc: FocusFreeFunction): FunctionDefinition {
  const signature = 'fn:document($uris as item()*, $base? as node()) as node()*';
  const definition = definePreparedFunction(signature, (evaluationContext) => {
    const doc = strippedDoc.implementationForCall(evaluationContext, undefined);
    return ([uris = EMPTY_SEQUENCE, base], context) => {
      const transform = transformOf(context);
      const cache = transform.computeIfAbsent(strippedDoc, createDocumentCache);
      const documents: XdmNode[] = [];
      /** Adds the document read for a URI, or the element of the ID its fragment names. */
      const addDocument = (document: XdmNode, id: string | undefined): void => {
        const found = id === undefined ? document : document.elementById(id);
        // A document read again is the same node, so a run of URIs naming it adds it once.
        if (found !== null && found !== documents.at(-1)) documents.push(found);
      };
      // The URIs are read in turn, each waited for when it must be, then the documents given in order.
      const documentsRead = forEachIndex(uris.length, (index) => {
        const item = uris.at(index) as XdmItem;
        // The base node is the one given, else the node the URI comes from.
        const baseNode = (base?.at(0) as XdmNode | undefined) ?? (isNode(item) ? item : undefined);
        const relative = isNode(item) ? item.stringValue : stringValueOf(item);
        const [uriWithoutFragment, fragment] = splitFragment(relative);
        const id = fragment === undefined || fragment === '' ? undefined : idOf(fragment);
        const baseURI = baseURIOf(baseNode, relative) ?? evaluationContext.baseURI;
        // A base URI that is itself relative is resolved against that of the call.
        const cacheKey = `${evaluationContext.baseURI ?? ''}\n${baseURI ?? ''}\n${uriWithoutFragment}`;
        const cached = cache.get(cacheKey);
        if (cached !== undefined) {
          // Every accumulator applies, as when `fn:doc` reads the document.
          useAccumulators(transform, new SingletonSequence(cached));
          return addDocument(cached, id);
        }
        return after(readDocument(doc, uriWithoutFragment, baseURI, context), (document) => {
          cache.set(cacheKey, document);
          addDocument(document, id);
        });
      });
      // Each document or element once, however many URIs name it.
      return after(documentsRead, () => sequenceOf(inDocumentOrder(documents)));
    };
  });
  return asynchronous(definition);
}

/** Items with each node among them in its document's copy stripped of the whitespace text the stylesheet strips. */
function strippedDocuments(items: XdmValue, context: CallContext, rules: readonly SpaceRule[]): XdmValue {
  const transform = transformOf(context);
  const stripped = transform.strippedSelection(items, rules);
  // Every accumulator applies to a document these functions read, whatever an `xsl:source-document` of it listed.
  useAccumulators(transform, stripped);
  return stripped;
}

/** A function that reads documents, as XSLT has it: each document it gives is without the whitespace text the rules strip. */
function withStripping(original: FocusFreeFunction, rules: readonly SpaceRule[]): FocusFreeFunction {
  const implementationForCall = (evaluationContext: EvaluationContext, host: unknown): FunctionImplementation => {
    const readOriginal = original.implementationForCall(evaluationContext, host);
    return (args, context) => {
      return after(readOriginal(args, context), (items) => strippedDocuments(items, context, rules));
    };
  };
  return { ...original, implementationForCall };
}

/**
 * The functions that read documents, `doc`, `collection` and `document`, each document they give
 * without the whitespace text the rules strip, those of the package that calls them.
 */
export function documentReaders(rules: readonly SpaceRule[]): FunctionDefinition[] {
  const xpath = functionLibrary();
  const readers = ['doc', 'collection'].map((name) =>
    withStripping(xpath.find(FN_NAMESPACE, name, 1) as FocusFreeFunction, rules)
  );
  // fn:document reads through the first of them, fn:doc, stripping what it reads as XSLT's does.
  return [...readers, documentFunction(readers[0] as FocusFreeFunction)];
}
