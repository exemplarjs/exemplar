import { describe, expect, it } from 'vitest';
import { XsltCompiler } from '@/index';
import packageJson from '../../package.json' with { type: 'json' };
import {
  BASE_URI,
  codeOf,
  COUNTING_ACCUMULATOR,
  parse,
  createResolverOptions,
  rootTemplate,
  stylesheet,
  transform,
  transformWithPromises,
} from '../helpers/transform.ts';

/** A variable holding a text node with no text. */
const EMPTY_TEXT = `<xsl:variable name="empty" as="text()"><xsl:value-of select="''"/></xsl:variable>`;

describe('a streamable merge source, whose selected nodes are snapshotted as by fn:snapshot (XSLT §15.4)', () => {
  /** A merge of a streamable source of the elements of `<d><e k="1"/><e k="2"/></d>`, writing for each how many siblings its item has. */
  const STREAMABLE = `<xsl:template match="/"><xsl:merge><xsl:merge-source streamable="yes" select="w:wait(/d/e)">
    <xsl:merge-key select="@k"/></xsl:merge-source><xsl:merge-action><xsl:value-of select="count(current-merge-group()/../*)"/>
    </xsl:merge-action></xsl:merge></xsl:template>`;

  it('merges snapshots of the nodes it selects, whether or not its select is async', async () => {
    expect(await transformWithPromises(STREAMABLE, '<d><e k="1"/><e k="2"/></d>')).toBe('11');
    const synchronousMerge = STREAMABLE.replace('w:wait(/d/e)', '/d/e');
    expect(transform(synchronousMerge, '<d><e k="1"/><e k="2"/></d>')).toBe('11');
  });
});

describe('fn:copy-of and fn:snapshot (XSLT §20.5)', () => {
  it('copy attributes and namespace nodes as new nodes, with no parent', () => {
    const declarations = `<xsl:template match="/">
      <xsl:for-each select="a/@id, a/namespace::p">
        <xsl:value-of select="copy-of(.) is ., exists(copy-of(.)/..), snapshot(.) is ."/>,</xsl:for-each>
    </xsl:template>`;
    expect(transform(declarations, '<a id="1" xmlns:p="urn:p"/>')).toBe('false false false,false false false,');
  });

  it('copy a text node with no text as a text node', () => {
    const declarations = `<xsl:template match="/">${EMPTY_TEXT}
      <xsl:value-of select="copy-of($empty) instance of text(), snapshot($empty) instance of text(), string-length(copy-of($empty))"/>
    </xsl:template>`;
    expect(transform(declarations)).toBe('true true 0');
  });
});

describe('names given to the XSLT functions as strings (XSLT §20)', () => {
  it('raise the error each function names when a name in braces has a local part that is not an NCName', () => {
    const run = (call: string) => () =>
      transform(`<xsl:template match="/"><xsl:value-of select="${call}"/></xsl:template>`);
    expect(codeOf(run("function-available('Q{urn:x}not a name!')"))).toBe('XTDE1400');
    expect(codeOf(run("element-available('Q{urn:x}not a name!')"))).toBe('XTDE1440');
    expect(codeOf(run("system-property('Q{urn:x}not a name!')"))).toBe('XTDE1390');
  });
});

/** A template rule merging two named sources, whose `xsl:merge-action` is given. */
const mergeTemplate = (action: string): string =>
  rootTemplate(`<xsl:merge><xsl:merge-source name="a" select="1, 3"><xsl:merge-key select="."/></xsl:merge-source>
    <xsl:merge-source name="b" select="2, 3"><xsl:merge-key select="."/></xsl:merge-source>
    <xsl:merge-action>${action}</xsl:merge-action></xsl:merge>`);

describe('current-merge-group#0 and current-merge-key#0', () => {
  it('raise XTDE3480 and XTDE3510 when called as function items, which have no merge', () => {
    const groupAction = '<xsl:variable name="f" select="current-merge-group#0"/><xsl:value-of select="count($f())"/>';
    const keyAction = '<xsl:variable name="f" select="current-merge-key#0"/><xsl:value-of select="$f()"/>';
    expect(codeOf(() => transform(mergeTemplate(groupAction)))).toBe('XTDE3480');
    expect(codeOf(() => transform(mergeTemplate(keyAction)))).toBe('XTDE3510');
  });
});

/** What `xsl:value-of` writes for an expression evaluated with the document of `source` as context. */
function valueOf(select: string, source = '<doc/>', declarations = ''): string {
  const body = rootTemplate(`<xsl:value-of select="${select}"/>`);
  return transform(declarations + body, source);
}

/** The code of the error an expression raises evaluated with the document of `source` as context. */
function codeOfValue(select: string, source = '<doc/>', declarations = ''): unknown {
  return codeOf(() => valueOf(select, source, declarations));
}

/** A function `f:absent` that evaluates an expression where the context item is absent. */
const absentFocusFunction = (select: string): string =>
  `<xsl:function name="f:absent"><xsl:sequence select="${select}"/></xsl:function>`;

/** A document whose DTD declares the unparsed entity `pic`, with a system and a public identifier. */
const ENTITY_SOURCE = `<!DOCTYPE doc [<!NOTATION gif SYSTEM "gif"><!ENTITY pic PUBLIC "-//P//EN" "pic.gif" NDATA gif>]><doc><a x="1"/></doc>`;

describe('fn:key (XSLT §20.2.2)', () => {
  /** A key `k` of elements by name, and a key `one` that gives every element for 'x'. */
  const KEYS = `<xsl:key name="k" match="*" use="name()"/><xsl:key name="one" match="*" use="'x'"/>`;
  /** A document with an `a` holding a `b`, and a `b` of its own. */
  const SOURCE = '<doc><a><b/></a><b/></doc>';

  it('finds the nodes of a key by each name a call gives, in the document or under the node given', () => {
    expect(valueOf(`for $name in ('k', 'k', 'one', 'k') return count(key($name, 'b'))`, SOURCE, KEYS)).toBe('2 2 0 2');
    expect(valueOf(`count(key('k', 'b', doc/a)), count(key('one', 'x', doc/a))`, SOURCE, KEYS)).toBe('1 2');
  });

  it('raises XTDE1260 for a name no key has', () => {
    expect(codeOfValue(`key('none', 'b')`, SOURCE, KEYS)).toBe('XTDE1260');
  });

  it('raises XTDE1270 with no context node, or a tree whose root is not a document', () => {
    expect(codeOfValue(`'atomic' ! key('k', 'b')`, SOURCE, KEYS)).toBe('XTDE1270');
    expect(codeOfValue('f:absent()', SOURCE, KEYS + absentFocusFunction(`key('k', 'b')`))).toBe('XTDE1270');
    const parentless = `<xsl:variable name="e" as="element()"><e/></xsl:variable>`;
    expect(
      codeOf(() => transform(KEYS + rootTemplate(`${parentless}<xsl:value-of select="key('k', 'e', $e)"/>`)))
    ).toBe('XTDE1270');
  });
});

describe('fn:snapshot (XSLT §18.4)', () => {
  /** A document whose `a` has attributes, a namespace and a child, inside a `doc` with an attribute of its own. */
  const SOURCE = '<doc q="1"><a x="1" y="2" xmlns:p="urn:p"><b/></a><c/></doc>';

  it('copies a node inside copies of its ancestors, each with its attributes and none of its other children', () => {
    expect(
      valueOf(
        'snapshot(doc/a) ! (count(*), name(..), count(../*), string(../@q), ../.. instance of document-node())',
        SOURCE
      )
    ).toBe('1 doc 1 1 true');
  });

  it('copies an attribute or namespace node into a copy of its element with no children', () => {
    expect(valueOf('snapshot(doc/a/@x) ! (name(), name(..), count(../@*), count(../*), name(../..))', SOURCE)).toBe(
      'x a 2 0 doc'
    );
    expect(valueOf('snapshot(doc/a/namespace::p) ! (string(), name(..), count(../*))', SOURCE)).toBe('urn:p a 0');
  });

  it('copies an attribute of an element with no parent into a copy of that element alone', () => {
    const body = `<xsl:variable name="e" as="element()"><e a="1"><f/></e></xsl:variable>
      <xsl:value-of select="snapshot($e/@a) ! (name(..), count(../*), exists(../..))"/>`;
    expect(transform(rootTemplate(body))).toBe('e 0 false');
  });

  it('keeps the unparsed entities of the document the node is in', () => {
    expect(valueOf(`snapshot(doc/a/@x) ! unparsed-entity-uri('pic')`, ENTITY_SOURCE)).toBe(`${BASE_URI}pic.gif`);
  });

  it('copies the context item with no argument, and gives atomic values as they are', () => {
    expect(valueOf(`doc/a/snapshot() ! name(..), snapshot((1, 's'))`, SOURCE)).toBe('doc 1 s');
  });

  it('gives each copied ancestor the base URI of its original', () => {
    expect(
      valueOf(`base-uri(snapshot(doc/a)), base-uri(snapshot(doc/a)/..), base-uri(root(snapshot(doc/a)))`, SOURCE)
    ).toBe(`${BASE_URI}source.xml ${BASE_URI}source.xml ${BASE_URI}source.xml`);
  });

  it('gives no base URI to the copied ancestors of a node in a document that has none', () => {
    const body = `<xsl:variable name="d"><doc><a/></doc></xsl:variable>
      <xsl:value-of select="empty(base-uri(snapshot($d/doc/a)/..))"/>`;
    expect(transform(rootTemplate(body))).toBe('true');
  });
});

describe('fn:copy-of (XSLT §18.3)', () => {
  it('copies the context item with no argument, as a node with no parent', () => {
    expect(valueOf('doc/a/copy-of() ! (name(), exists(..))', '<doc><a/></doc>')).toBe('a false');
  });
});

describe('fn:current (XSLT §20.4.1)', () => {
  it('gives the context item of the outermost expression, inside predicates and paths', () => {
    expect(valueOf('doc/*[name() = current()/doc/@n]/name()', '<doc n="b"><a/><b/></doc>')).toBe('b');
  });

  it('raises XTDE1360 as a function item, or where the context item is absent', () => {
    expect(codeOfValue('current#0()')).toBe('XTDE1360');
    expect(codeOfValue('f:absent()', '<doc/>', absentFocusFunction('current()'))).toBe('XTDE1360');
    expect(codeOfValue('function() { current() }()')).toBe('XTDE1360');
  });
});

describe('fn:current-group and fn:current-grouping-key (XSLT §14.2)', () => {
  /** A template rule grouping 1, 2 and 2 by value, whose `xsl:for-each-group` body is given. */
  const forEachGroupTemplate = (body: string) =>
    rootTemplate(`<xsl:for-each-group select="1, 2, 2" group-by=".">${body}</xsl:for-each-group>`);

  it('raise XTDE1061 and XTDE1071 outside a grouping, in a function it calls, and as function items', () => {
    expect([codeOfValue('current-group()'), codeOfValue('current-grouping-key()')]).toEqual(['XTDE1061', 'XTDE1071']);
    const inFunction = `<xsl:function name="f:g"><xsl:sequence select="current-group()"/></xsl:function>
      ${forEachGroupTemplate('<xsl:value-of select="f:g()"/>')}`;
    expect(codeOf(() => transform(inFunction))).toBe('XTDE1061');
    expect(codeOf(() => transform(forEachGroupTemplate('<xsl:value-of select="current-group#0()"/>')))).toBe(
      'XTDE1061'
    );
    expect(codeOf(() => transform(forEachGroupTemplate('<xsl:value-of select="current-grouping-key#0()"/>')))).toBe(
      'XTDE1071'
    );
  });

  it('give no grouping key for groups made by a pattern', () => {
    const body = `<xsl:for-each-group select="1, 2" group-starting-with=".[. = 1]"><xsl:value-of select="current-grouping-key()"/></xsl:for-each-group>`;
    expect(codeOf(() => transform(rootTemplate(body)))).toBe('XTDE1071');
  });
});

describe('fn:current-merge-group and fn:current-merge-key (XSLT §15.6)', () => {
  it('give the key and the items of the group, all of them or those of one source', () => {
    const action = `[<xsl:value-of select="current-merge-key(), count(current-merge-group()), count(current-merge-group('a')), count(current-merge-group('b'))"/>]`;
    expect(transform(mergeTemplate(action))).toBe('[1 1 1 0][2 1 0 1][3 2 1 1]');
  });

  it('raise XTDE3490 for a source no xsl:merge-source names', () => {
    expect(codeOf(() => transform(mergeTemplate(`<xsl:value-of select="current-merge-group('none')"/>`)))).toBe(
      'XTDE3490'
    );
  });

  it('raise XTDE3480 and XTDE3510 outside a merge action', () => {
    expect([codeOfValue('current-merge-group()'), codeOfValue('current-merge-key()')]).toEqual([
      'XTDE3480',
      'XTDE3510',
    ]);
  });
});

describe('fn:current-output-uri (XSLT §25.3.1)', () => {
  /** The serialized result of a run of declarations given a base output URI. */
  const transformWithOutputURI = (declarations: string) =>
    new XsltCompiler()
      .compile(stylesheet(declarations))
      .transform(parse('<doc/>'), { baseOutputURI: `${BASE_URI}out.xml` });

  it('is the base output URI in a template, and nothing as a function item or in a function or global variable', () => {
    const declarations = `<xsl:variable name="global" select="current-output-uri()"/>
      <xsl:function name="f:uri"><xsl:sequence select="current-output-uri()"/></xsl:function>
      ${rootTemplate('<xsl:value-of select="current-output-uri(), count(current-output-uri#0()), count(f:uri()), count($global)"/>')}`;
    expect(transformWithOutputURI(declarations)).toBe(`${BASE_URI}out.xml 0 0 0`);
  });
});

describe('fn:regex-group (XSLT §17.2)', () => {
  /** The result of an `xsl:analyze-string` of 'ab' by `(a)(x)?` whose matching branch is given. */
  const transformAnalyzeString = (matching: string, declarations = '') => {
    const body = `<xsl:analyze-string select="'ab'" regex="(a)(x)?"><xsl:matching-substring>${matching}</xsl:matching-substring></xsl:analyze-string>`;
    return transform(declarations + rootTemplate(body));
  };

  it('gives each captured group, the whole match for 0, and a zero-length string for any other number', () => {
    expect(transformAnalyzeString(`<xsl:value-of select="(0 to 3, -1) ! regex-group(.)" separator="|"/>`)).toBe(
      'a|a|||'
    );
  });

  it('gives a zero-length string outside a match: in a function, as a function item, and in a global variable', () => {
    const declarations = `<xsl:function name="f:group"><xsl:sequence select="regex-group(1)"/></xsl:function>
      <xsl:variable name="global" select="regex-group(1)"/>`;
    expect(
      transformAnalyzeString(
        `<xsl:value-of select="regex-group(1), f:group(), regex-group#1(1), $global" separator="|"/>`,
        declarations
      )
    ).toBe('a|||');
    expect(valueOf('regex-group(1)')).toBe('');
  });
});

describe('fn:unparsed-entity-uri and fn:unparsed-entity-public-id (XSLT §20.4.2, §20.4.3)', () => {
  it('give the identifiers of an entity of the document of the context node or of the node given', () => {
    expect(valueOf(`unparsed-entity-uri('pic'), unparsed-entity-public-id('pic')`, ENTITY_SOURCE)).toBe(
      `${BASE_URI}pic.gif -//P//EN`
    );
    expect(
      valueOf(`doc/a/@x ! (unparsed-entity-uri('pic', .), unparsed-entity-public-id('pic', .))`, ENTITY_SOURCE)
    ).toBe(`${BASE_URI}pic.gif -//P//EN`);
  });

  it('give a zero-length string for an entity the document does not declare', () => {
    expect(
      valueOf(
        `string-length(unparsed-entity-uri('none')), string-length(unparsed-entity-public-id('none'))`,
        ENTITY_SOURCE
      )
    ).toBe('0 0');
  });

  it('raise XTDE1370 and XTDE1380 for a node in a tree whose root is not a document', () => {
    const body = (call: string) =>
      rootTemplate(`<xsl:variable name="e" as="element()"><e/></xsl:variable><xsl:value-of select="${call}"/>`);
    expect(codeOf(() => transform(body(`unparsed-entity-uri('pic', $e)`)))).toBe('XTDE1370');
    expect(codeOf(() => transform(body(`$e ! unparsed-entity-public-id('pic')`)))).toBe('XTDE1380');
  });

  it("raise XTDE1370 and XTDE1380 for a context item that is not a node, or is absent, as the suite expects (exemplar's choice)", () => {
    expect(codeOfValue(`'atomic' ! unparsed-entity-uri('pic')`)).toBe('XTDE1370');
    expect(codeOfValue(`'atomic' ! unparsed-entity-public-id('pic')`)).toBe('XTDE1380');
    expect(codeOfValue('f:absent()', '<doc/>', absentFocusFunction(`unparsed-entity-uri('pic')`))).toBe('XTDE1370');
    expect(codeOfValue('f:absent()', '<doc/>', absentFocusFunction(`unparsed-entity-public-id('pic')`))).toBe(
      'XTDE1380'
    );
  });
});

describe('fn:system-property and fn:available-system-properties (XSLT §20.4.4, §20.4.5)', () => {
  it('give the properties in the XSLT namespace, and a zero-length string for any other name', () => {
    const names = `'xsl:version', 'Q{http://www.w3.org/1999/XSL/Transform}is-schema-aware', 'version', 'xsl:toString', 'xsl:none'`;
    expect(valueOf(`(${names}) ! system-property(.)`, '<doc/>').split(' ')).toEqual(['3.0', 'no', '', '', '']);
  });

  it("give the package's version as xsl:product-version and its homepage as xsl:vendor-url", () => {
    expect(valueOf(`system-property('xsl:product-version')`)).toBe(packageJson.version);
    expect(valueOf(`system-property('xsl:vendor-url')`)).toBe(packageJson.homepage);
  });

  it('raise XTDE1390 for a prefix that is not declared', () => {
    expect(codeOfValue(`system-property('zz:version')`)).toBe('XTDE1390');
  });

  it('list each property in the XSLT namespace once, each with a value', () => {
    const select = `count(available-system-properties()) = count(distinct-values(available-system-properties())),
      every $name in available-system-properties() satisfies namespace-uri-from-QName($name) = 'http://www.w3.org/1999/XSL/Transform' and system-property('Q{http://www.w3.org/1999/XSL/Transform}' || local-name-from-QName($name)) != ''`;
    expect(valueOf(select)).toBe('true true');
  });
});

describe('fn:element-available (XSLT §24.2.2)', () => {
  it('is true for every element XSLT defines, declarations included, and for exsl:document', () => {
    const names = `'xsl:if', 'xsl:stylesheet', 'xsl:when', 'xsl:output-character', 'Q{http://exslt.org/common}document'`;
    expect(valueOf(`(${names}) ! element-available(.)`)).toBe('true true true true true');
  });

  it('is false for other names, an unprefixed one in no namespace', () => {
    expect(valueOf(`('xsl:nope', 'if', 'Q{urn:x}if') ! element-available(.)`)).toBe('false false false');
  });

  it('expands an unprefixed name with the default namespace, not the XPath default namespace', () => {
    const select = `element-available('if')`;
    expect(
      transform(rootTemplate(`<xsl:value-of xmlns="http://www.w3.org/1999/XSL/Transform" select="${select}"/>`))
    ).toBe('true');
    expect(
      transform(
        rootTemplate(
          `<xsl:value-of xpath-default-namespace="http://www.w3.org/1999/XSL/Transform" select="${select}"/>`
        )
      )
    ).toBe('false');
  });
});

describe('fn:type-available (XSLT §24.1.4)', () => {
  it('is true for the built-in types and false for other names', () => {
    expect(
      valueOf(`('xs:integer', 'xs:anyType', 'xs:untyped', 'xs:nope', 'integer', 'Q{urn:x}integer') ! type-available(.)`)
    ).toBe('true true true false false false');
  });

  it('expands an unprefixed name in the default namespace for types', () => {
    expect(
      transform(
        rootTemplate(
          `<xsl:value-of xpath-default-namespace="http://www.w3.org/2001/XMLSchema" select="type-available('integer')"/>`
        )
      )
    ).toBe('true');
  });

  it('raises XTDE1428 for a prefix that is not declared', () => {
    expect(codeOfValue(`type-available('zz:integer')`)).toBe('XTDE1428');
  });
});

describe('fn:function-available (XSLT §24.1.1)', () => {
  it('finds a function by name, with any arity or the one given, unprefixed names in the standard namespace', () => {
    const declarations = `<xsl:function name="f:one"><xsl:param name="p"/></xsl:function>`;
    const select = `function-available('concat'), function-available('concat', 1), function-available('key', 3),
      function-available('f:one'), function-available('f:one', 1), function-available('f:one', 0), function-available('f:none')`;
    expect(valueOf(select, '<doc/>', declarations)).toBe('true false true true true false false');
  });
});

describe('fn:stream-available (XSLT §18.1.3)', () => {
  /** What stream-available gives for each URI, read with the resources given. */
  const availability = (uris: string, texts: Readonly<Record<string, string>>) =>
    transform(
      rootTemplate(`<xsl:value-of select="(${uris}) ! stream-available(.), stream-available(())"/>`),
      '<doc/>',
      createResolverOptions(texts)
    );

  it('is true for a document, or one well-formed as far as its first start tag, and false for one that cannot be read or no URI', () => {
    const texts = { 'urn:whole': '<a/>', 'urn:started': '<?xml version="1.0"?><!-- c --><a>broken' };
    expect(availability(`'urn:whole', 'urn:started', 'urn:none'`, texts)).toBe('true true false false');
  });

  it('is false for text that has no start tag before other content', () => {
    const texts = { 'urn:plain': 'plain text, then <b>', 'urn:commented': '<!-- <a> -->' };
    expect(availability(`'urn:plain', 'urn:commented'`, texts)).toBe('false false false');
  });
});

describe('exsl:node-set (EXSLT common)', () => {
  it('gives the value it is given, which is a node already', () => {
    const body = `<xsl:variable name="tree"><a/></xsl:variable><xsl:value-of select="count(Q{http://exslt.org/common}node-set($tree)/a)"/>`;
    expect(transform(rootTemplate(body))).toBe('1');
  });
});

describe('fn:accumulator-before and fn:accumulator-after (XSLT §18.2.4)', () => {
  /** An accumulator `n` counting elements, applied by the unnamed mode. */
  const ACCUMULATOR_IN_UNNAMED_MODE = `${COUNTING_ACCUMULATOR}<xsl:mode use-accumulators="#all"/>`;

  it('give the value before and after a node, by a name that may change from call to call', () => {
    expect(
      valueOf(
        `doc/a ! (accumulator-before('n'), accumulator-after('n'))`,
        '<doc><a><b/></a></doc>',
        ACCUMULATOR_IN_UNNAMED_MODE
      )
    ).toBe('2 3');
  });

  it('raise XTDE3340 for a name no accumulator has', () => {
    expect(codeOfValue(`accumulator-before('none')`, '<doc/>', ACCUMULATOR_IN_UNNAMED_MODE)).toBe('XTDE3340');
  });

  it('raise XTDE3350 with no context item, and XTTE3360 for an atomic value, an attribute or a namespace node', () => {
    expect(
      codeOfValue('f:absent()', '<doc/>', ACCUMULATOR_IN_UNNAMED_MODE + absentFocusFunction(`accumulator-after('n')`))
    ).toBe('XTDE3350');
    const items = ['1', 'doc/@a', 'doc/namespace::xml'];
    expect(
      items.map((item) => codeOfValue(`${item} ! accumulator-after('n')`, '<doc a="1"/>', ACCUMULATOR_IN_UNNAMED_MODE))
    ).toEqual(['XTTE3360', 'XTTE3360', 'XTTE3360']);
  });
});
