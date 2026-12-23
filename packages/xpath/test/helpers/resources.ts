import type { ResolvedSource, URIResolver } from '@exemplarjs/xml';
import type { EvaluationOptions } from '@/index';

/** A resource a test resolver supplies: text, or a resolved source as it is. */
type Resource = string | ResolvedSource;

/** A URI resolver over resources by absolute URI, answering at once, or with a promise when `isAsync`; it records each URI asked for. */
export function resolverOf(
  resources: Readonly<Record<string, Resource>>,
  isAsync = false
): URIResolver & { readonly asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    resolve(href) {
      asked.push(href);
      const resource = resources[href];
      const source = typeof resource === 'string' ? { text: resource } : resource;
      return isAsync ? Promise.resolve(source) : source;
    },
  };
}

/** Evaluation options that read resources through a resolver. */
export function createEvaluationOptions(uriResolver: URIResolver): EvaluationOptions {
  return { resources: { uriResolver } };
}

/** The documents the outcome tests read through a URI resolver, by absolute URI. */
export const DOCUMENTS_BY_URI: Readonly<Record<string, string>> = {
  'u:a.xml': '<a><n>1</n><n>2</n></a>',
  'u:b.xml': '<b>3</b>',
  'u:1.xml': '<x>1</x>',
  'u:2.xml': '<x>2</x>',
  'u:c.xml': '<c k="1"><d k="2"/></c>',
};
