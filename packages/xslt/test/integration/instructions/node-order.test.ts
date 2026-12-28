import { test } from '@test/helpers/fixtures';
import { textRootTemplate } from '@test/helpers/transform';
import { describe, expect } from 'vitest';

/** A source whose first `y` children, and whose attributes `v`, read `c`, `f`, `i` and `k` in document order. */
const SOURCE = '<r><x><y v="c">c</y><y>d</y><x><y v="f">f</y></x></x><x><y v="i">i</y><z><y v="k">k</y></z></x></r>';

/** A row: what it shows, declarations, and what they give. */
type Row = [name: string, declarations: string, expected: string];

/** Paths whose steps join nodes out of document order or more than once, by how; each gives `c`, `f`, `i` and `k`. */
const PATHS = {
  'a map over nodes out of order': 'r/((x[2], x[1]) ! .//y[1])',
  'a map over a node twice': 'r/((., .) ! .//y[1])',
  'a map that gives attributes': 'r/((x[2], x[1]) ! .//@v)',
  'a for expression': 'r/(for $i in (2, 1) return x[$i]//y[1])',
  'a let expression': 'r/(let $found := (x[2], x[1]) ! .//y[1] return $found)',
  'a filter': 'r/(((x[2], x[1]) ! .//y[1])[true()])',
  '// after elements and an attribute': '(r/x[2], r/x[1], r/x[1]/y[1]/@v)//@v',
  '// after an element, one in it and an attribute': '(r, r/x[1], r/x[1]/y[1]/@v)//@v',
};

/** A path as those of `PATHS`, a part of which may wait: for the places that can wait. */
const WAITING_PATH = 'r/((x[2], w:wait(x[1])) ! .//y[1])';

/** Writes the items of an expression one after another. */
const write = (select: string) => `<xsl:value-of select="${select}" separator=""/>`;

/** A template for the document that sets `v` to what the content makes, and writes it. */
const writeMade = (content: string) =>
  textRootTemplate(`<xsl:variable name="v" as="node()*">${content}</xsl:variable>${write('$v')}`);

/** Groups the nodes of a path by an attribute of `xsl:for-each-group`, and writes each group in brackets. */
const writeGroups = (path: string, grouping: string) =>
  textRootTemplate(
    `<xsl:for-each-group select="${path}" ${grouping}>[${write('current-group()')}]</xsl:for-each-group>`
  );

/** Places in a stylesheet that take the nodes of a path: the declarations that use one there, and what they give. */
type Uses = Readonly<Record<string, readonly [use: (path: string) => string, expected: string]>>;

/** The places in instructions, whose expressions may wait. */
const INSTRUCTION_USES: Uses = {
  'xsl:for-each': [
    (path) => textRootTemplate(`<xsl:for-each select="${path}">${write('., position(), last()')}</xsl:for-each>`),
    'c14f24i34k44',
  ],
  'xsl:for-each with a sort whose keys are equal': [
    (path) => textRootTemplate(`<xsl:for-each select="${path}"><xsl:sort select="1"/>${write('.')}</xsl:for-each>`),
    'cfik',
  ],
  'xsl:apply-templates': [
    (path) =>
      textRootTemplate(
        `<xsl:apply-templates select="${path}"/>`,
        `<xsl:template match="y | @v">${write('position(), .')}</xsl:template>`
      ),
    '1c2f3i4k',
  ],
  'xsl:value-of': [(path) => textRootTemplate(write(path)), 'cfik'],
  'an attribute value template': [
    (path) => textRootTemplate(`<xsl:variable name="v"><o a="{${path}}"/></xsl:variable>${write('$v/o/@a')}`),
    'c f i k',
  ],
  'xsl:sequence': [(path) => writeMade(`<xsl:sequence select="${path}"/>`), 'cfik'],
  'xsl:copy-of': [(path) => writeMade(`<xsl:copy-of select="${path}"/>`), 'cfik'],
  'xsl:perform-sort with keys that are equal': [
    (path) => writeMade(`<xsl:perform-sort select="${path}"><xsl:sort select="1"/></xsl:perform-sort>`),
    'cfik',
  ],
  'xsl:try': [(path) => writeMade(`<xsl:try select="${path}"><xsl:catch/></xsl:try>`), 'cfik'],
  'xsl:evaluate': [(path) => writeMade(`<xsl:evaluate xpath="'${path}'" context-item="."/>`), 'cfik'],
  'xsl:iterate': [
    (path) => textRootTemplate(`<xsl:iterate select="${path}">${write('., position()')}</xsl:iterate>`),
    'c1f2i3k4',
  ],
  'xsl:for-each-group, by a value': [(path) => writeGroups(path, `group-by=". = ('f', 'i')"`), '[ck][fi]'],
  'xsl:for-each-group, by a value adjacent nodes share': [
    (path) => writeGroups(path, `group-adjacent=". = ('f', 'i')"`),
    '[c][fi][k]',
  ],
  'xsl:for-each-group, from a pattern': [
    (path) => writeGroups(path, `group-starting-with="(y | @v)[. = 'i']"`),
    '[cf][ik]',
  ],
  'xsl:merge, whose input must be in order of its key': [
    (path) =>
      textRootTemplate(
        `<xsl:merge><xsl:merge-source select="${path}"><xsl:merge-key select="string()"/></xsl:merge-source>
          <xsl:merge-action>${write('current-merge-group()')},</xsl:merge-action></xsl:merge>`
      ),
    'c,f,i,k,',
  ],
  'xsl:if': [
    (path) => textRootTemplate(`<xsl:if test="(${path})[1] = 'c' and count(${path}) = 4">in order</xsl:if>`),
    'in order',
  ],
};

/** The places in declarations, whose expressions may not wait. */
const DECLARATION_USES: Uses = {
  'the composite value of a key': [
    (path) =>
      textRootTemplate(
        write("count(key('k', ('c', 'f', 'i', 'k')))"),
        `<xsl:key name="k" match="/" use="${path}" composite="yes"/>`
      ),
    '1',
  ],
  'an accumulator rule': [
    (path) =>
      textRootTemplate(
        write("accumulator-before('a')"),
        `<xsl:mode use-accumulators="a"/><xsl:accumulator name="a" initial-value="''"><xsl:accumulator-rule match="/" select="string-join(${path})"/></xsl:accumulator>`
      ),
    'cfik',
  ],
  'the predicate of a pattern': [
    (path) =>
      textRootTemplate(
        '<xsl:apply-templates select="r"/>',
        `<xsl:template match="r[string-join(/(${path})) = 'cfik']">matched</xsl:template>`
      ),
    'matched',
  ],
};

describe('the nodes of a path are in document order, each once, wherever a stylesheet takes them (XPath §3.3.1.1)', () => {
  describe.each(Object.entries({ ...INSTRUCTION_USES, ...DECLARATION_USES }))('%s', (_name, [use, expected]) => {
    test.for(Object.entries(PATHS))('from %s', async ([_path, path], { run }) => {
      expect(await run(use(path), SOURCE)).toBe(expected);
    });
  });

  test.for(Object.entries(INSTRUCTION_USES))(
    '%s, from a path that may wait',
    async ([_name, [use, expected]], { run }) => {
      expect(await run(use(WAITING_PATH), SOURCE)).toBe(expected);
    }
  );
});

/** Nodes joined out of document order: `i`, `k`, `c` and `f`. */
const JOINED = '(r/x[2], r/x[1]) ! .//y[1]';

/** Writes the nodes of `$v` before and after a path orders them, with what the path gives between, then how many a path gives of them taken twice. */
const WRITE_BOTH = `${write('$v')}|${write('root($v[1])/$v')}|${write('$v')}|${write('count(root($v[1])/($v ! ., $v))')}`;

/** What `WRITE_BOTH` gives for the joined nodes. */
const BOTH = 'ikcf|cfik|ikcf|4';

describe('a variable keeps nodes in the order they are joined in, and a path puts them in document order (XPath §3.3.1.1)', () => {
  test.for(['', 'as="item()*"', 'as="node()*"', 'as="node()+"', 'as="element()*"', 'as="element(y)*"'])(
    'a local variable, declared with %j',
    async (type, { run }) => {
      const body = `<xsl:variable name="v" ${type} select="${JOINED}"/>${WRITE_BOTH}`;
      expect(await run(textRootTemplate(body), SOURCE)).toBe(BOTH);
    }
  );

  test.for<Row>([
    [
      'a local variable of attributes',
      textRootTemplate(`<xsl:variable name="v" select="(r/x[2], r/x[1]) ! .//@v"/>${WRITE_BOTH}`),
      BOTH,
    ],
    [
      'a local variable that holds each node twice',
      textRootTemplate(`<xsl:variable name="v" select="for $i in (1, 2) return r/x[1]//y[1]"/>${WRITE_BOTH}`),
      'cfcf|cf|cfcf|2',
    ],
    [
      'a local variable of a value that may wait',
      textRootTemplate(`<xsl:variable name="v" select="w:wait((r/x[2], r/x[1])) ! .//y[1]"/>${WRITE_BOTH}`),
      BOTH,
    ],
    [
      'a local variable whose content joins the nodes',
      textRootTemplate(
        `<xsl:variable name="v" as="node()*"><xsl:for-each select="r/x"><xsl:sort select="position()" order="descending"/><xsl:sequence select=".//y[1]"/></xsl:for-each></xsl:variable>${WRITE_BOTH}`
      ),
      BOTH,
    ],
    ['a global variable', textRootTemplate(WRITE_BOTH, `<xsl:variable name="v" select="${JOINED}"/>`), BOTH],
    [
      'a global variable with a type',
      textRootTemplate(WRITE_BOTH, `<xsl:variable name="v" as="node()*" select="${JOINED}"/>`),
      BOTH,
    ],
    [
      'the default of a stylesheet parameter',
      textRootTemplate(WRITE_BOTH, `<xsl:param name="v" as="node()*" select="${JOINED}"/>`),
      BOTH,
    ],
    [
      'a parameter passed to a named template',
      textRootTemplate(
        `<xsl:call-template name="t"><xsl:with-param name="v" select="${JOINED}"/></xsl:call-template>`,
        `<xsl:template name="t"><xsl:param name="v"/>${WRITE_BOTH}</xsl:template>`
      ),
      BOTH,
    ],
    [
      'the default of a template parameter',
      textRootTemplate(
        '<xsl:call-template name="t"/>',
        `<xsl:template name="t"><xsl:param name="v" as="node()*" select="${JOINED}"/>${WRITE_BOTH}</xsl:template>`
      ),
      BOTH,
    ],
    [
      'a tunnel parameter',
      textRootTemplate(
        `<xsl:apply-templates select="r"><xsl:with-param name="v" select="${JOINED}" tunnel="yes"/></xsl:apply-templates>`,
        `<xsl:template match="r"><xsl:param name="v" tunnel="yes"/>${WRITE_BOTH}</xsl:template>`
      ),
      BOTH,
    ],
    [
      'a function parameter',
      textRootTemplate(
        `<xsl:sequence select="f:write(${JOINED})"/>`,
        `<xsl:function name="f:write"><xsl:param name="v"/>${WRITE_BOTH}</xsl:function>`
      ),
      BOTH,
    ],
    [
      'the result of a function',
      textRootTemplate(
        `<xsl:variable name="v" select="f:joined(/)"/>${WRITE_BOTH}`,
        `<xsl:function name="f:joined"><xsl:param name="from"/><xsl:sequence select="$from/r/x[2]//y[1], $from/r/x[1]//y[1]"/></xsl:function>`
      ),
      BOTH,
    ],
    [
      'the result of a function with a type',
      textRootTemplate(
        `<xsl:variable name="v" select="f:joined(/)"/>${WRITE_BOTH}`,
        `<xsl:function name="f:joined" as="node()*"><xsl:param name="from" as="node()"/><xsl:sequence select="($from/r/x[2], $from/r/x[1]) ! .//y[1]"/></xsl:function>`
      ),
      BOTH,
    ],
    [
      'a parameter of xsl:iterate',
      textRootTemplate(`<xsl:iterate select="1"><xsl:param name="v" select="${JOINED}"/>${WRITE_BOTH}</xsl:iterate>`),
      BOTH,
    ],
  ])('%s', async ([_, declarations, expected], { run }) => {
    expect(await run(declarations, SOURCE)).toBe(expected);
  });
});

describe('a path orders the nodes that what XSLT adds to XPath gives its last step (XPath §3.3.1.1)', () => {
  test.for<Row>([
    [
      'a step that reads current()',
      textRootTemplate(`<xsl:for-each select="r">${write('./((x[2], x[1]) ! .//y[1][current()/x])')}</xsl:for-each>`),
      'cfik',
    ],
    [
      'the current group',
      textRootTemplate(
        `<xsl:for-each-group select="r/x" group-by="1">${write('root(.)/(reverse(current-group()) ! .//y[1])')}</xsl:for-each-group>`
      ),
      'cfik',
    ],
    [
      'the nodes key() finds for each of several values',
      textRootTemplate(
        write("r/(for $value in ('k', 'c', 'k') return key('k', $value)//@v)"),
        '<xsl:key name="k" match="y" use="."/>'
      ),
      'ck',
    ],
    [
      'a stylesheet function called for each node',
      textRootTemplate(
        write('r/(reverse(x) ! f:first(.))'),
        '<xsl:function name="f:first"><xsl:param name="from"/><xsl:sequence select="$from//y[1]"/></xsl:function>'
      ),
      'cfik',
    ],
    [
      'the attributes in a tree the stylesheet makes',
      textRootTemplate(
        `<xsl:variable name="made"><xsl:copy-of select="r"/></xsl:variable>${write('$made/r/((x[2], x[1]) ! .//@v)')}|${write('($made/r/x[2], $made/r/x[1], $made/r/x[1]/y[1]/@v)//@v')}`
      ),
      'cfik|cfik',
    ],
    [
      'the attributes of two trees, each once',
      textRootTemplate(
        `<xsl:variable name="copy" select="copy-of(r)"/>${write('count(($copy, r, $copy/x, r/x)//@v)')}`
      ),
      '8',
    ],
  ])('%s', async ([_, declarations, expected], { run }) => {
    expect(await run(declarations, SOURCE)).toBe(expected);
  });
});

describe('nodes joined by a simple map or a for expression outside a path keep their order (XPath §3.15, §3.9)', () => {
  describe.each([JOINED, 'for $i in (2, 1) return r/x[$i]//y[1]'])('%s', (joined) => {
    test.for<Row>([
      ['in xsl:for-each', textRootTemplate(`<xsl:for-each select="${joined}">${write('.')}</xsl:for-each>`), 'ikcf'],
      [
        'in xsl:apply-templates',
        textRootTemplate(
          `<xsl:apply-templates select="${joined}"/>`,
          `<xsl:template match="y">${write('.')}</xsl:template>`
        ),
        'ikcf',
      ],
      ['in xsl:value-of', textRootTemplate(write(joined)), 'ikcf'],
      ['in xsl:sequence', writeMade(`<xsl:sequence select="${joined}"/>`), 'ikcf'],
      ['in xsl:for-each-group', writeGroups(joined, `group-adjacent=". = ('c', 'k')"`), '[i][kc][f]'],
    ])('%s', async ([_, declarations, expected], { run }) => {
      expect(await run(declarations, SOURCE)).toBe(expected);
    });
  });
});
