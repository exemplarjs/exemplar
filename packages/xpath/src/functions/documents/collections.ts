import { isNode, XdmAtomicValue, type XdmItem, XS } from '@exemplarjs/xdm';
import { sequenceOf } from '@exemplarjs/xdm/internal';
import { absoluteURI } from '@exemplarjs/xml/internal';
import type { CollectionMember } from '@/api/evaluation-options';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import { optionalString } from '@/functions/core/values';
import { type FunctionDefinition, type FunctionImplementation, asynchronous } from '@/functions/function-library';
import { definePreparedFunction } from '@/functions/signatures';
import { after, type Awaitable } from '@/runtime/awaitable';
import type { CallContext } from '@/runtime/dynamic-context';
import type { EvaluationContext } from '@/static/static-context';
import { documentAt, readingAs, resourceURI } from './documents.ts';

/** The members of a collection, its URIs made absolute against its own, or the static base URI's for the default; FODC0002 when no resolver knows it. */
function membersOf(
  href: string | undefined,
  context: CallContext,
  baseURI: string | undefined
): Awaitable<CollectionMember[]> {
  const uri = href === undefined ? undefined : resourceURI(href, baseURI, XPathErrorCode.INVALID_COLLECTION_URI);
  const named = uri ?? 'the default collection';
  const resources = context.environment.resources;
  const members = readingAs(XPathErrorCode.RESOURCE_NOT_READ, `${named} cannot be read`, () =>
    resources.collection(uri)
  );
  return after(members, (found) => {
    if (found === undefined)
      return dynamicError(XPathErrorCode.RESOURCE_NOT_READ, `No collection resolver supplies ${named}`);
    const base = uri ?? baseURI;
    return found.map((member) => {
      if (typeof member !== 'string') return member;
      return absoluteURI(member, base) ?? member;
    });
  });
}

/** The URI a member gives `uri-collection`: its own, or a document's URI; undefined for an item without one. */
function memberURI(member: CollectionMember): string | undefined {
  if (typeof member === 'string') return member;
  if (!isNode(member)) return undefined;
  return member.documentURI ?? undefined;
}

/** `fn:collection` and `fn:uri-collection` (F&O §14.6): the default collection without a URI. */
export const COLLECTION_FUNCTIONS: readonly FunctionDefinition[] = [
  asynchronous(definePreparedFunction('fn:collection($arg? as xs:string?) as item()*', collectionImplementation)),
  asynchronous(
    definePreparedFunction('fn:uri-collection($arg? as xs:string?) as xs:anyURI*', uriCollectionImplementation)
  ),
];

/** `fn:collection` at one call site: each URI member read as `fn:doc` reads it, each item member as it is. */
function collectionImplementation(evaluationContext: EvaluationContext): FunctionImplementation {
  return ([href], context) =>
    after(membersOf(optionalString(href), context, evaluationContext.baseURI), (members) => {
      const items = members.map((member) =>
        typeof member === 'string' ? documentAt(member, context, evaluationContext) : member
      );
      // The documents are asked for together, so that they arrive together.
      if (!items.some((item) => item instanceof Promise)) return sequenceOf(items as XdmItem[]);
      return Promise.all(items.map(async (item) => item)).then(sequenceOf);
    });
}

/** `fn:uri-collection` at one call site: a collection's URIs, members without one left out. */
function uriCollectionImplementation({ baseURI }: EvaluationContext): FunctionImplementation {
  return ([href], context) =>
    after(membersOf(optionalString(href), context, baseURI), (members) => {
      const uris = members.map((member) => memberURI(member)).filter((uri) => uri !== undefined);
      return sequenceOf(uris.map((uri) => new XdmAtomicValue(XS.anyURI, uri)));
    });
}
