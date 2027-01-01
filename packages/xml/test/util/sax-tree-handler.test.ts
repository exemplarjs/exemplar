import { expect, it } from 'vitest';
import type { SAXEntityScope } from '@/util/sax-entity-scope';
import { SAXTreeHandler } from '@/util/sax-tree-handler';
import type { SAXAttributes, SAXLocator } from '@/util/structure-check';

class Handler extends SAXTreeHandler {
  get scope(): SAXEntityScope {
    return this.entityScope;
  }
}

/** A locator in a file. */
const locatorIn = (systemId: string): SAXLocator => ({ lineNumber: 1, columnNumber: 1, systemId, xmlVersion: '1.0' });
const locator = locatorIn('file:///d.xml');
const attributes = { length: 0 } as SAXAttributes;

it('notes the locator and the entities its tree is told of', () => {
  const handler = new Handler();
  handler.setDocumentLocator(locator);
  expect(handler.scope.locator).toBe(locator);
  handler.scope.startDocument();
  handler.scope.declareExternal('e');
  handler.startEntity('e');
  handler.scope.locator = locatorIn('file:///e.xml');
  expect(handler.scope.enter(attributes)).toBe('file:///e.xml');
  handler.scope.leave();
  handler.endEntity();
  expect(handler.scope.enter(attributes)).toBeUndefined();
});

it('takes the parser’s locator only for a handler that builds a tree itself', () => {
  const handler = new Handler();
  handler.setDocumentLocator(locator);
  for (const other of [{}, new Proxy(handler, {})]) SAXTreeHandler.setParserLocator(other, {} as SAXLocator);
  SAXTreeHandler.setParserLocator(handler, locator);
  expect([handler.scope.locator, handler.scope.parserLocator]).toEqual([locator, undefined]);
});
