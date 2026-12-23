import { describe, expect, it } from 'vitest';
import { NamespaceScope } from '@/runtime/output/namespace-scope';

/** A scope with one element open that binds each prefix of `bindings` to its namespace. */
function scopeWith(bindings: Readonly<Record<string, string>>): NamespaceScope {
  const scope = new NamespaceScope();
  scope.enterElement();
  for (const [prefix, uri] of Object.entries(bindings)) scope.bind(prefix, uri);
  return scope;
}

describe('a prefix for a namespace an attribute needs (XSLT §5.7.3)', () => {
  it('is a prefix in scope for the namespace, never the default namespace', () => {
    const scope = scopeWith({ '': 'urn:x', p: 'urn:x' });
    expect(scope.findOrDeclarePrefix('urn:x', '')).toBe('p');
    expect(scope.prefixes).toEqual(['', 'p']);
  });

  it('is not a prefix whose binding an inner element has replaced', () => {
    const scope = scopeWith({ p: 'urn:x' });
    scope.enterElement();
    scope.bind('p', 'urn:y');
    expect(scope.findOrDeclarePrefix('urn:x', '')).toBe('ns0');
  });

  it('is made from the one wanted, numbered past those taken, when none is in scope', () => {
    const scope = scopeWith({ p: 'urn:x', p_1: 'urn:z', ns0: 'urn:w' });
    expect(scope.findOrDeclarePrefix('urn:y', 'p')).toBe('p_2');
    expect(scope.findOrDeclarePrefix('urn:v', '')).toBe('ns1');
    expect(scope.lookup('p_2')).toBe('urn:y');
  });
});

describe('elements whose children do not inherit their namespaces (XSLT §11.1.3)', () => {
  it('are detached once however often detach is called, and attached again when the element ends', () => {
    const scope = scopeWith({ p: 'urn:p' });
    scope.detach();
    scope.detach();
    scope.leave();
    scope.enterElement();
    scope.bind('q', 'urn:q');
    scope.enterElement();
    expect([scope.hasDetachedElements, scope.isInherited('q')]).toEqual([false, true]);
  });

  it('keep their bindings from their children, across a document between them', () => {
    const scope = scopeWith({ p: 'urn:p' });
    scope.detach();
    scope.enterDocument();
    scope.enterElement();
    expect(scope.isInherited('p')).toBe(false);
    scope.undeclareDetached(scope.prefixes.length);
    expect(scope.lookup('p')).toBe('');
  });
});

describe('removing a binding the innermost element made', () => {
  it('removes its own binding and leaves an inherited one of the prefix in scope', () => {
    const scope = scopeWith({ p: 'urn:outer' });
    const mark = scope.enterElement();
    scope.bind('q', 'urn:q');
    scope.bind('p', 'urn:inner');
    scope.unbind('p', mark);
    expect([scope.prefixes, scope.uris]).toEqual([
      ['p', 'q'],
      ['urn:outer', 'urn:q'],
    ]);
    scope.unbind('p', mark);
    expect(scope.lookup('p')).toBe('urn:outer');
  });
});
