import { isNode, type XdmItem } from '@exemplarjs/xdm';
import { type Candidates, PatternRouter } from '@/runtime/patterns/pattern-router';
import { ANY_ITEM_KIND } from '@/runtime/patterns/patterns';
import { type TemplateRule } from '@/runtime/templates/rules';
import type { Transform } from '@/runtime/transform/transform';

/** Whether a rule is in a module that the module of another rule imports, directly or through others. */
function isImportedBy(rule: TemplateRule, importer: TemplateRule): boolean {
  return rule.precedence >= importer.lowestImportedPrecedence && rule.precedence < importer.precedence;
}

/**
 * The template rules of one mode, ranked best first: by import precedence, then priority, then
 * the later declaration. To find the rule for an item it asks a `PatternRouter` for the rules that
 * can match the item, and takes the first of them that does.
 *
 * @example
 * router.add(rule);
 * router.findRule(item, transform); // the best rule that matches the item, or undefined
 * router.findRule(item, transform, rule); // the best of those ranked below `rule`, as xsl:next-match asks
 */
export class TemplateRouter {
  readonly #rules: TemplateRule[] = [];
  /** What routes a node to the rules that can match it; undefined until the rules are ranked, and again once one is added. */
  #patternRouter: PatternRouter<TemplateRule> | undefined;
  /** The rules that can match an atomic value or function. */
  #nonNodeCandidates: Candidates<TemplateRule> | undefined;

  /** Whether any template rule is in it. */
  get hasRules(): boolean {
    return this.#rules.length > 0;
  }

  /** Adds a rule; the routes are worked out again when next asked for. */
  add(rule: TemplateRule): void {
    this.#rules.push(rule);
    this.#patternRouter = undefined;
  }

  /** The best rule that matches an item, or undefined; with `after`, the best of those ranked below that rule, and with `isImportedOnly` only those its module imports. */
  findRule(
    item: XdmItem,
    transform: Transform,
    after?: TemplateRule,
    isImportedOnly = false
  ): TemplateRule | undefined {
    const { entries, knownMatches } = this.#candidates(item, transform);
    for (let index = after === undefined ? 0 : entries.indexOf(after) + 1; index < entries.length; index++) {
      const rule = entries[index] as TemplateRule;
      // The other alternatives of the pattern being continued from are passed over when they are one rule with it.
      if (after?.hasExplicitPriority === true && rule.template === after.template) continue;
      const isInScope = !isImportedOnly || after === undefined || isImportedBy(rule, after);
      if (isInScope && (knownMatches?.[index] === true || rule.matcher.matches(item, transform, undefined)))
        return rule;
    }
    return undefined;
  }

  /** Another rule that matches an item with the same import precedence and priority as `best`, or undefined. */
  conflictingRuleOf(best: TemplateRule, item: XdmItem, transform: Transform): TemplateRule | undefined {
    const { entries, knownMatches } = this.#candidates(item, transform);
    for (let index = entries.indexOf(best) + 1; index < entries.length; index++) {
      const rule = entries[index] as TemplateRule;
      if (rule.precedence !== best.precedence || rule.priority !== best.priority) break;
      // The rules of one template, as a pattern with alternatives makes, are no rivals.
      if (rule.template === best.template) continue;
      if (knownMatches?.[index] === true || rule.matcher.matches(item, transform, undefined)) return rule;
    }
    return undefined;
  }

  /** The rules whose pattern can match an item, best first. */
  #candidates(item: XdmItem, transform: Transform): Candidates<TemplateRule> {
    const router = this.#patternRouter ?? this.#rank();
    if (isNode(item)) return router.candidatesFor(item, transform);
    this.#nonNodeCandidates ??= {
      entries: this.#rules.filter((rule) => rule.kind === ANY_ITEM_KIND),
      knownMatches: undefined,
    };
    return this.#nonNodeCandidates;
  }

  /** Ranks the rules, best first, and makes the router for them in that order. */
  #rank(): PatternRouter<TemplateRule> {
    this.#rules.sort(
      (first, second) =>
        second.precedence - first.precedence || second.priority - first.priority || second.order - first.order
    );
    this.#nonNodeCandidates = undefined;
    this.#patternRouter = new PatternRouter(this.#rules);
    return this.#patternRouter;
  }
}
