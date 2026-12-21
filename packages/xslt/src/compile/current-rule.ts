import { NodeKind, type XdmNode } from '@exemplarjs/xdm';
import type { StylesheetCompiler } from '@/compile/stylesheet-compiler';
import { CallerResolver, GROUP_POLICIES, type GroupPolicy } from '@/runtime/templates/template-call';
import { isXslt } from '@/stylesheet/syntax';
import { contextItemOf, contextItemUseOf } from './declaration-checks.ts';

/** The instructions whose content runs with a changed focus, and so with no current template rule (XSLT §6.8). */
// oxfmt-ignore
const RULE_ABSENT_INSTRUCTIONS: ReadonlySet<string> = new Set(['for-each', 'for-each-group', 'analyze-string',
  'iterate', 'source-document', 'merge', 'sort']);

/** Whether an element clears the current template rule for what it holds: one §6.8 lists, or `xsl:copy` with a select. */
function clearsCurrentTemplateRule(element: XdmNode): boolean {
  if (!isXslt(element)) return false;
  return (
    RULE_ABSENT_INSTRUCTIONS.has(element.localName) ||
    (element.localName === 'copy' && element.attribute('select') !== undefined)
  );
}

/** Whether a template declares that its context item is absent, which leaves it no current template rule. */
function hasAbsentContextItem(template: XdmNode): boolean {
  return contextItemUseOf(contextItemOf(template)) === 'absent';
}

/**
 * Whether code written at an element may have a current template rule, as the stylesheet's structure decides it:
 * inside a template or an attribute set the rule is the one its caller has, unless an instruction around the
 * code clears it; elsewhere, as in a function or a global variable, there is none.
 *
 * ```xml
 * <xsl:template match="a">
 *   <xsl:next-match/>                                         <!-- may have one -->
 *   <xsl:for-each select="b"><xsl:next-match/></xsl:for-each> <!-- has none -->
 * </xsl:template>
 * ```
 */
function mayHaveCurrentTemplateRule(element: XdmNode): boolean {
  let top = element;
  for (let node: XdmNode | null = element; node?.kind === NodeKind.ELEMENT; node = node.parent) {
    if (clearsCurrentTemplateRule(node)) return false;
    if (isXslt(node, 'template')) return !hasAbsentContextItem(node);
    if (isXslt(node, 'attribute-set')) return true;
    top = node;
  }
  // A simplified stylesheet's top element is the body of the template rule for the document node.
  return !isXslt(top);
}

/** What an invocation construct written at an element does with the current group, by the declared-streamable construct around it. */
function groupPolicyAt(element: XdmNode, compiler: StylesheetCompiler): GroupPolicy {
  for (let each: XdmNode | null = element; each !== null; each = each.parent) {
    if (isXslt(each, 'template')) return each.attribute('match') === undefined ? 'preserve' : 'drop-in-streamable-mode';
    if (
      (isXslt(each, 'source-document') || isXslt(each, 'attribute-set')) &&
      compiler.booleanAttribute(each, 'streamable')
    )
      return 'drop';
  }
  return 'preserve';
}

/** The resolvers of every kind, shared by the constructs written where each applies. */
const CALLER_RESOLVERS: readonly CallerResolver[] = GROUP_POLICIES.flatMap((policy) => [
  new CallerResolver(true, policy),
  new CallerResolver(false, policy),
]);

/** A `callerResolverAt` argument for a construct that does not read the current template rule. */
export const READS_NO_RULE = false;

/**
 * How an invocation construct written at an element finds its caller: without the current template rule where there
 * can be none, unless it does not read it, and without the current group where it is in a declared-streamable construct.
 */
export function callerResolverAt(element: XdmNode, compiler: StylesheetCompiler, readsRule = true): CallerResolver {
  const preservesRule = !readsRule || mayHaveCurrentTemplateRule(element);
  const groupPolicy = groupPolicyAt(element, compiler);
  return CALLER_RESOLVERS.find(
    (resolver) => resolver.preservesRule === preservesRule && resolver.groupPolicy === groupPolicy
  ) as CallerResolver;
}
