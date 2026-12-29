import { rootTemplate, transformWithPromises, WITHOUT_PROMISES } from '@test/helpers/transform';
import { describe, expect, it } from 'vitest';

/** The call of the function by itself, one level down. */
const RECURSIVE_CALL = 'f:down($n - 1)';

/** A body that recurses in an expression. */
const expressionBody = (expression: string): string =>
  `<xsl:sequence select="if ($n = 0) then f:end() else ${expression}"/>`;

/** A body that recurses in instructions. */
const instructionBody = (instructions: string): string =>
  `<xsl:choose><xsl:when test="$n = 0"><xsl:sequence select="f:end()"/></xsl:when>
    <xsl:otherwise>${instructions}</xsl:otherwise></xsl:choose>`;

/** Bodies of `f:down($n)`, by where each calls it again. */
const BODIES: readonly [name: string, body: string, as?: string][] = [
  ['an operand', expressionBody(`1 + ${RECURSIVE_CALL}`)],
  ['an argument', expressionBody(`string(${RECURSIVE_CALL})`)],
  ['the value of a let', expressionBody(`(let $x := ${RECURSIVE_CALL} return ($x, 2))`)],
  ['the test of an if', expressionBody(`(if (${RECURSIVE_CALL}) then 1 else 2)`)],
  ['an operand of and', expressionBody(`($n and ${RECURSIVE_CALL})`)],
  ['the condition of some', expressionBody(`(some $x in 1 satisfies ${RECURSIVE_CALL})`)],
  ['the body of a for', expressionBody(`(for $x in 1 return (${RECURSIVE_CALL}, 2))`)],
  ['the items of a for', expressionBody(`(for $x in ${RECURSIVE_CALL} return ($x, 2))`)],
  ['the right side of !', expressionBody(`(1 ! (${RECURSIVE_CALL}, 2))`)],
  ['the left side of !', expressionBody(`(${RECURSIVE_CALL} ! (., 2))`)],
  ['the predicate of a filter', expressionBody(`(1)[${RECURSIVE_CALL}]`)],
  ['the items of a filter', expressionBody(`(${RECURSIVE_CALL})[. = 1]`)],
  ['the last step of a path', expressionBody(`$tree/a/${RECURSIVE_CALL}`)],
  ['the predicate of a step', expressionBody(`count($tree/a[${RECURSIVE_CALL}]/b)`)],
  [
    'the test of xsl:when',
    instructionBody(`<xsl:choose><xsl:when test="${RECURSIVE_CALL}"><e/></xsl:when></xsl:choose>`),
  ],
  ['the test of xsl:if', instructionBody(`<xsl:if test="${RECURSIVE_CALL}"><e/></xsl:if>`)],
  [
    'the body of xsl:if',
    instructionBody(`<xsl:if test="$n"><e><xsl:sequence select="${RECURSIVE_CALL}"/></e></xsl:if>`),
  ],
  ['a variable', instructionBody(`<xsl:variable name="v" select="${RECURSIVE_CALL}"/><e/><xsl:sequence select="$v"/>`)],
  [
    'the content of a variable',
    instructionBody(
      `<xsl:variable name="v"><xsl:sequence select="${RECURSIVE_CALL}"/></xsl:variable><xsl:sequence select="$v"/>`
    ),
  ],
  ['an attribute', instructionBody(`<e a="{1}-{count(${RECURSIVE_CALL})}" b="{$n}"/>`)],
  ['xsl:value-of', instructionBody(`<xsl:value-of select="${RECURSIVE_CALL}"/>`)],
  [
    'the body of xsl:for-each',
    instructionBody(`<xsl:for-each select="1"><xsl:sequence select="${RECURSIVE_CALL}"/></xsl:for-each>`),
  ],
  ['the items of xsl:for-each', instructionBody(`<xsl:for-each select="${RECURSIVE_CALL}"><e/></xsl:for-each>`)],
  [
    'the value of xsl:map-entry',
    instructionBody(
      `<xsl:variable name="m" as="map(*)"><xsl:map><xsl:map-entry key="1" select="${RECURSIVE_CALL}"/></xsl:map></xsl:variable><xsl:sequence select="$m(1), 2"/>`
    ),
  ],
  [
    'a parameter of xsl:call-template',
    instructionBody(
      `<xsl:call-template name="f:give"><xsl:with-param name="v" select="${RECURSIVE_CALL}"/></xsl:call-template>`
    ),
  ],
  [
    'a parameter of xsl:apply-templates',
    instructionBody(
      `<xsl:apply-templates select="$tree/a" mode="f:give"><xsl:with-param name="v" select="${RECURSIVE_CALL}"/></xsl:apply-templates>`
    ),
  ],
  [
    'the content of an element a function declares',
    `<xsl:choose><xsl:when test="$n = 0"><e><xsl:sequence select="f:end()"/></e></xsl:when>
      <xsl:otherwise><e><xsl:sequence select="${RECURSIVE_CALL}"/></e></xsl:otherwise></xsl:choose>`,
    'element()',
  ],
  ['a value a function converts', expressionBody(`data(${RECURSIVE_CALL})`), 'xs:integer'],
  ['the items xsl:copy-of copies', instructionBody(`<xsl:copy-of select="${RECURSIVE_CALL}, 2"/>`)],
  [
    'the default of a parameter',
    instructionBody('<xsl:call-template name="f:default"><xsl:with-param name="n" select="$n"/></xsl:call-template>'),
  ],
  [
    'a named template',
    instructionBody('<xsl:call-template name="f:again"><xsl:with-param name="n" select="$n"/></xsl:call-template>'),
  ],
  [
    'a template rule',
    instructionBody(
      '<xsl:apply-templates select="$tree/a" mode="f:again"><xsl:with-param name="n" select="$n"/></xsl:apply-templates>'
    ),
  ],
];

/** The declarations of `f:down` with a body, of what ends its recursion, and of the templates the bodies call. */
function recursiveDeclarations(body: string, baseCase: string, as = 'item()*'): string {
  return `<xsl:param name="levels" select="3"/>
    <xsl:variable name="tree" as="document-node()"><xsl:document><a><b/></a></xsl:document></xsl:variable>
    <xsl:function name="f:end"><xsl:sequence select="${baseCase}"/></xsl:function>
    <xsl:function name="f:down" as="${as}"><xsl:param name="n"/>${body}</xsl:function>
    <xsl:mode name="f:give"/><xsl:mode name="f:again"/>
    <xsl:template name="f:give" match="a" mode="f:give"><xsl:param name="v"/><xsl:sequence select="$v, 2"/></xsl:template>
    <xsl:template name="f:default"><xsl:param name="n"/><xsl:param name="v" select="${RECURSIVE_CALL}"/><xsl:sequence select="$v, 2"/></xsl:template>
    <xsl:template name="f:again" match="a" mode="f:again"><xsl:param name="n"/><xsl:sequence select="${RECURSIVE_CALL}"/></xsl:template>
    ${rootTemplate('<r><xsl:sequence select="f:down($levels)"/></r>')}`;
}

/** More stack frames than a few levels of the recursion leave open. */
const FRAME_LIMIT = 1000;

/** How many stack frames are open where it is called. */
function countFrames(): number {
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = FRAME_LIMIT;
  try {
    return (new Error('counted').stack ?? '').split('\n').length;
  } finally {
    Error.stackTraceLimit = limit;
  }
}

/** How many stack frames each level of the recursion leaves open, in a run that waits where nothing is pending. */
async function framesPerLevel(body: string, baseCase: string, as?: string): Promise<number> {
  const declarations = recursiveDeclarations(body, baseCase, as);
  const framesAt = async (levels: number): Promise<number> => {
    let frames = 0;
    const listener = { trace: () => void (frames = countFrames()) };
    await transformWithPromises(declarations, '<doc/>', { ...WITHOUT_PROMISES, parameters: { levels }, listener });
    return frames;
  };
  return (await framesAt(3)) - (await framesAt(2));
}

describe('a recursive async function', () => {
  it.each(BODIES)(
    'opens at most one more stack frame per level than a synchronous one, through %s',
    async (_name, body, as) => {
      const frames = await framesPerLevel(body, 'trace(1)', as);
      expect(frames).toBeGreaterThan(0);
      expect(await framesPerLevel(body, 'w:wait(trace(1))', as)).toBeLessThanOrEqual(frames + 1);
    }
  );

  it.each(BODIES)('gives the same result when its base case is pending, through %s', async (_name, body, as) => {
    const expected = await transformWithPromises(recursiveDeclarations(body, '1', as));
    expect(await transformWithPromises(recursiveDeclarations(body, 'w:wait(1)', as))).toBe(expected);
  });
});
