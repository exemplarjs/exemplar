import { describe, expect, it } from 'vitest';
import { NodeKind, XdmAtomicValue, type XdmNode } from '@exemplarjs/xdm';
import { ANY_ITEM_MATCHER } from '@/runtime/patterns/matchers';
import { ANY_ITEM_KIND, type KeyCondition, type Matcher, NO_KEY_CONDITIONS } from '@/runtime/patterns/patterns';
import type { Template, TemplateRule } from '@/runtime/templates/rules';
import { TemplateRouter } from '@/runtime/templates/template-router';
import { FunctionMatcher, TRANSFORM } from '../../helpers/patterns.ts';
import { documentElement } from '../../helpers/transform.ts';

/** A matcher that fails the test if it is called. */
const THROWING_MATCHER = new FunctionMatcher(() => {
  throw new Error('A known match was asked again');
});

/** A template of its own, told apart by identity. */
function createTemplate(): Template {
  return {} as Template;
}

/** What makes a rule of the router for elements: its rank, and what else it differs in from the default. */
interface RuleOptions {
  readonly precedence?: number;
  readonly lowestImportedPrecedence?: number;
  readonly priority?: number;
  readonly order: number;
  readonly matcher?: Matcher;
  readonly template?: Template;
  readonly hasExplicitPriority?: boolean;
  readonly kind?: number;
  readonly keyConditions?: readonly KeyCondition[];
}

/** A rule for elements that matches any of them unless a matcher is given. */
function rule(options: RuleOptions): TemplateRule {
  const precedence = options.precedence ?? 1;
  return {
    template: options.template ?? createTemplate(),
    matcher: options.matcher ?? ANY_ITEM_MATCHER,
    kind: options.kind ?? NodeKind.ELEMENT,
    name: undefined,
    keyConditions: options.keyConditions ?? NO_KEY_CONDITIONS,
    precedence,
    lowestImportedPrecedence: options.lowestImportedPrecedence ?? precedence,
    priority: options.priority ?? 0,
    hasExplicitPriority: options.hasExplicitPriority ?? true,
    order: options.order,
  };
}

/** A router holding some rules, added in the order given. */
function routerOf(...rules: TemplateRule[]): TemplateRouter {
  const router = new TemplateRouter();
  for (const each of rules) router.add(each);
  return router;
}

/** An element `a` with a `class` attribute. */
const ELEMENT = documentElement('<a class="x"/>');

describe('TemplateRouter (XSLT §6.4)', () => {
  it('has rules once one is added', () => {
    const router = new TemplateRouter();
    expect(router.hasRules).toBe(false);
    router.add(rule({ order: 1 }));
    expect(router.hasRules).toBe(true);
  });

  it('chooses by import precedence, then priority, then the later declaration', () => {
    const imported = rule({ precedence: 1, priority: 9, order: 4 });
    const low = rule({ precedence: 2, priority: 0, order: 1 });
    const early = rule({ precedence: 2, priority: 1, order: 2 });
    const late = rule({ precedence: 2, priority: 1, order: 3 });
    const router = routerOf(imported, low, early, late);
    expect(router.findRule(ELEMENT, TRANSFORM)).toBe(late);
    expect(router.findRule(ELEMENT, TRANSFORM, late)).toBe(early);
    expect(router.findRule(ELEMENT, TRANSFORM, early)).toBe(low);
    expect(router.findRule(ELEMENT, TRANSFORM, low)).toBe(imported);
    expect(router.findRule(ELEMENT, TRANSFORM, imported)).toBeUndefined();
  });

  it('continues from one alternative of a pattern to another, unless its template gives its priority (§6.5)', () => {
    const template = createTemplate();
    const first = rule({ order: 2, template, hasExplicitPriority: false });
    const second = rule({ order: 1, template, hasExplicitPriority: false });
    expect(routerOf(first, second).findRule(ELEMENT, TRANSFORM, first)).toBe(second);
    const one = rule({ order: 2, template });
    const other = rule({ order: 1, template });
    const below = rule({ order: 0, priority: -1 });
    expect(routerOf(one, other, below).findRule(ELEMENT, TRANSFORM, one)).toBe(below);
  });

  it('considers only the rules of the modules a rule imports, for xsl:apply-imports', () => {
    // Precedence 3 imports 1 and 2; 2 imports nothing.
    const importer = rule({ precedence: 3, lowestImportedPrecedence: 1, order: 3 });
    const sibling = rule({ precedence: 2, order: 2 });
    const imported = rule({ precedence: 1, order: 1 });
    const router = routerOf(importer, sibling, imported);
    expect(router.findRule(ELEMENT, TRANSFORM, importer, true)).toBe(sibling);
    expect(router.findRule(ELEMENT, TRANSFORM, sibling, true)).toBeUndefined();
  });

  it('gives an atomic value only to the rules for any item', () => {
    const anyItem = rule({ order: 1, kind: ANY_ITEM_KIND });
    const router = routerOf(rule({ order: 2 }), anyItem);
    expect(router.findRule(XdmAtomicValue.integer(1n), TRANSFORM)).toBe(anyItem);
  });

  it('ranks again when a rule is added after a lookup', () => {
    const router = routerOf(rule({ order: 1, kind: ANY_ITEM_KIND }));
    expect(router.findRule(ELEMENT, TRANSFORM)?.order).toBe(1);
    expect(router.findRule(XdmAtomicValue.integer(1n), TRANSFORM)?.order).toBe(1);
    router.add(rule({ order: 2, kind: ANY_ITEM_KIND }));
    expect(router.findRule(ELEMENT, TRANSFORM)?.order).toBe(2);
    expect(router.findRule(XdmAtomicValue.integer(1n), TRANSFORM)?.order).toBe(2);
  });

  it('takes a rule whose key condition is the whole pattern as matching without asking its matcher', () => {
    const condition: KeyCondition = {
      attribute: { namespaceURI: '', localName: 'class' },
      matcher: ANY_ITEM_MATCHER,
      isWholePattern: true,
      readsName: false,
    };
    const known = rule({ order: 2, matcher: THROWING_MATCHER, keyConditions: [condition] });
    const conflicting = rule({ order: 1, matcher: THROWING_MATCHER, keyConditions: [condition] });
    const router = routerOf(known, conflicting);
    expect(router.findRule(ELEMENT, TRANSFORM)).toBe(known);
    expect(router.conflictingRuleOf(known, ELEMENT, TRANSFORM)).toBe(conflicting);
  });
});

describe('TemplateRouter.conflictingRuleOf (XSLT §6.4)', () => {
  it('finds another matching rule of the same precedence and priority', () => {
    const best = rule({ order: 3 });
    const failing = rule({ order: 2, matcher: new FunctionMatcher((item) => (item as XdmNode).localName === 'b') });
    const conflicting = rule({ order: 1 });
    expect(routerOf(best, failing, conflicting).conflictingRuleOf(best, ELEMENT, TRANSFORM)).toBe(conflicting);
  });

  it('finds none among the other alternatives of the chosen rule, or among rules ranked lower', () => {
    const template = createTemplate();
    const best = rule({ order: 3, template, hasExplicitPriority: false });
    const alternative = rule({ order: 2, template, hasExplicitPriority: false });
    const lowerPriority = rule({ order: 1, priority: -1 });
    expect(routerOf(best, alternative, lowerPriority).conflictingRuleOf(best, ELEMENT, TRANSFORM)).toBeUndefined();
    const lowerPrecedence = rule({ order: 0, precedence: 0 });
    expect(routerOf(best, lowerPrecedence).conflictingRuleOf(best, ELEMENT, TRANSFORM)).toBeUndefined();
  });
});
