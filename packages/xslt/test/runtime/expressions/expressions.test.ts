import { describe, expect, it } from 'vitest';
import { NameTable, XdmAtomicValue, type XdmValue, XS_NAMESPACE } from '@exemplarjs/xdm';
import { AttributePool, SingletonSequence } from '@exemplarjs/xdm/internal';
import {
  ASYNC,
  DynamicContext,
  type Environment,
  Expression,
  READS_NOTHING,
  sequenceTypeFromText,
  StaticTypes,
  SYNCHRONOUS,
} from '@exemplarjs/xpath/internal';
import type { XsltException } from '@/errors';
import { Instruction, NO_OP } from '@/instructions/instruction';
import {
  ConstantValue,
  ConstructedValue,
  ConvertedValue,
  DocumentValue,
  GlobalVariableReference,
  synchronousExpression,
} from '@/runtime/expressions/expressions';
import { createDynamicContext } from '../../helpers/expressions.ts';
import {
  HTML_ASCII_CASE_INSENSITIVE_COLLATION,
  codeOf,
  errorOf,
  lineOf,
  transform,
  transformAsync,
  transformWithPromises,
} from '../../helpers/transform.ts';

/** A context whose call's run has only what a sequence constructor's value reads of it. */
function createTransformContext(): DynamicContext {
  const names = new NameTable();
  const transform = { names, attributePool: new AttributePool(names), unescapedRanges: new WeakMap() };
  return new DynamicContext(undefined, 0, 0, [], { transform, isTemporary: true } as unknown as Environment);
}

/** An instruction that is async. */
class AsyncInstruction extends Instruction {
  run(): Promise<void> {
    return Promise.resolve();
  }
}

describe("a sequence constructor's value", () => {
  it('raises PROMISE_NOT_AWAITED where it is needed synchronously and its instructions are async', () => {
    const asyncValue = new ConstructedValue(new AsyncInstruction(undefined), undefined, ASYNC);
    expect(codeOf(() => asyncValue.evaluate(createTransformContext()))).toBe('PROMISE_NOT_AWAITED');
  });

  it('is async only where declared async', () => {
    const body = new AsyncInstruction(undefined);
    expect([ASYNC, SYNCHRONOUS].map((isAsync) => new ConstructedValue(body, undefined, isAsync).isAsync)).toEqual([
      true,
      false,
    ]);
  });
});

describe('the static types of the values a stylesheet makes', () => {
  it("types a variable's content as one document node", () => {
    expect(new DocumentValue(NO_OP, undefined, SYNCHRONOUS).type).toBe(StaticTypes.ONE_DOCUMENT);
  });

  it('types a value converted to a type as that type', () => {
    const type = sequenceTypeFromText('xs:string', (prefix) => (prefix === 'xs' ? XS_NAMESPACE : undefined), '');
    const content = new DocumentValue(NO_OP, undefined, SYNCHRONOUS);
    expect(new ConvertedValue(content, type, 'The value').type).toEqual(StaticTypes.ONE_STRING);
  });

  it('writes a value converted to a type other than one node kind as the converted value', () => {
    const type = sequenceTypeFromText('xs:string', (prefix) => (prefix === 'xs' ? XS_NAMESPACE : undefined), '');
    const value = new ConstantValue(new SingletonSequence(XdmAtomicValue.string('a')));
    const converted = new ConvertedValue(value, type, 'The value', 'XTTE0780');
    const written: XdmValue[] = [];
    converted.writeTo(createTransformContext(), { append: (value) => written.push(value) });
    expect([converted.pushesItems, written.map((value) => (value.at(0) as XdmAtomicValue).value)]).toEqual([
      false,
      ['a'],
    ]);
  });
});

describe("a read of a global variable's value", () => {
  /** A context whose run gives every global's value as a promise of `ready`, as an async run may. */
  const asyncContext = (): DynamicContext => {
    const transform = { globalValue: () => Promise.resolve(['ready']) };
    return new DynamicContext(undefined, 0, 0, [], { transform } as unknown as Environment);
  };

  it('raises PROMISE_NOT_AWAITED where it is needed synchronously and the value is async', () => {
    expect(codeOf(() => new GlobalVariableReference(0, ASYNC, StaticTypes.ANY_ITEMS).evaluate(asyncContext()))).toBe(
      'PROMISE_NOT_AWAITED'
    );
  });

  it('has the static type its declaration gives', () => {
    const { ONE_MAP_OR_ARRAY } = StaticTypes;
    expect(new GlobalVariableReference(0, SYNCHRONOUS, ONE_MAP_OR_ARRAY).type).toBe(ONE_MAP_OR_ARRAY);
  });

  it('gives the promise where the value is async', async () => {
    expect(await new GlobalVariableReference(0, ASYNC, StaticTypes.ANY_ITEMS).evaluateAsync(asyncContext())).toEqual([
      'ready',
    ]);
  });
});

describe('functions that read the static context, in a stylesheet with xml:base', () => {
  // Each function is in an expression of its own, as one that reads the static context gives its whole expression one.
  it('give the document they make the static base URI where they are called', () => {
    const declarations = `<xsl:template match="/">
      <xsl:value-of xml:base="http://other.example/dir/"
        select="base-uri(parse-xml('&lt;a/&gt;')), base-uri(parse-xml-fragment('x'))"/>
      <xsl:value-of xml:base="http://other.example/dir/" select="' ', base-uri(json-to-xml('1'))" separator=""/></xsl:template>`;
    expect(transform(declarations)).toBe(
      'http://other.example/dir/ http://other.example/dir/ http://other.example/dir/'
    );
  });

  it('resolve a relative collation URI by the static base URI where they are called', () => {
    const base = 'xml:base="http://www.w3.org/2005/xpath-functions/collation/"';
    const collation = "'html-ascii-case-insensitive'";
    const declarations = `<xsl:template match="/">
      <xsl:value-of ${base} select="compare('a', 'A', ${collation})"/>
      <xsl:value-of ${base} select="' ', contains('xAx', 'a', ${collation})" separator=""/>
      <xsl:value-of ${base} select="' ', string-join(sort(('b', 'A', 'a'), ${collation}), ' ')" separator=""/></xsl:template>`;
    expect(transform(declarations)).toBe('0 true A a b');
  });

  it('tell whether a document is available relative to the static base URI where they are called', () => {
    const uriResolver = {
      resolve: (href: string) => (href === 'http://a.example/x.xml' ? { text: '<x/>' } : undefined),
    };
    const declarations = `<xsl:template match="/">
      <xsl:value-of xml:base="http://a.example/" select="stream-available('x.xml')"/></xsl:template>`;
    expect(transform(declarations, '<doc/>', { resources: { uriResolver } })).toBe('true');
  });

  it('read the static context where they are named, when called by reference', () => {
    const declarations = `<xsl:template match="/">
      <xsl:value-of xml:base="http://other.example/dir/" select="let $f := static-base-uri#0 return $f()"/></xsl:template>`;
    expect(transform(declarations)).toBe('http://other.example/dir/');
  });

  it('read the base URI an element inherits, and not one beside it', () => {
    const declarations = `<xsl:template match="/">
      <xsl:if xml:base="http://a.example/" test="true()">
        <xsl:value-of select="static-base-uri() = 'http://a.example/'"/></xsl:if>
      <xsl:value-of select="static-base-uri() = 'http://a.example/'"/></xsl:template>`;
    expect(transform(declarations)).toBe('truefalse');
  });

  it('read the static context where they are named, when the reference is called from elsewhere', () => {
    const declarations = `<xsl:variable name="base" xml:base="http://a.example/" select="static-base-uri#0"/>
      <xsl:variable name="compare" default-collation="${HTML_ASCII_CASE_INSENSITIVE_COLLATION}" select="compare#2"/>
      <xsl:template match="/" xml:base="http://b.example/">
        <xsl:value-of select="$base(), $compare('a', 'A')"/></xsl:template>`;
    expect(transform(declarations)).toBe('http://a.example/ 0');
  });
});

describe('casts in a stylesheet whose namespaces vary', () => {
  it('resolve a prefix by the namespaces where they are written', () => {
    const declarations = `<xsl:template match="/" xmlns:p="urn:outer" xmlns:xs="http://www.w3.org/2001/XMLSchema">
      <xsl:value-of xmlns:p="urn:inner"
        select="namespace-uri-from-QName(xs:QName('p:x')), namespace-uri-from-QName('p:y' cast as xs:QName)"/></xsl:template>`;
    expect(transform(declarations)).toBe('urn:inner urn:inner');
  });
});

/** The value an async expression gives. */
const EXPRESSION_VALUE: XdmValue = new SingletonSequence(XdmAtomicValue.string('now'));

/** An async expression: `EXPRESSION_VALUE` from `evaluate`, or a promise of it from `evaluateAsync`. */
class AsyncExpression extends Expression {
  constructor() {
    super(StaticTypes.ANY_ITEMS, READS_NOTHING);
    this.isAsync = true;
  }

  evaluate(): XdmValue {
    return EXPRESSION_VALUE;
  }

  override evaluateAsync(): Promise<XdmValue> {
    return Promise.resolve(EXPRESSION_VALUE);
  }
}

describe('synchronousExpression', () => {
  it('is the expression itself when it is synchronous', () => {
    const expression = new AsyncExpression();
    expression.isAsync = false;
    expect(synchronousExpression(expression)).toBe(expression);
  });

  it('is synchronous, and gives the value synchronously in a synchronous run', () => {
    const wrapped = synchronousExpression(new AsyncExpression());
    expect(wrapped.isAsync).toBe(false);
    expect(wrapped.evaluate(createDynamicContext(SYNCHRONOUS))).toBe(EXPRESSION_VALUE);
  });

  it('raises PROMISE_NOT_AWAITED in an async run where the value is a promise', () => {
    const wrapped = synchronousExpression(new AsyncExpression());
    expect(codeOf(() => wrapped.evaluate(createDynamicContext(ASYNC)))).toBe('PROMISE_NOT_AWAITED');
  });
});

describe('current() in an expression (XSLT §20.4.1)', () => {
  it('is the item the expression starts with, as a value, a test and an async value', async () => {
    const declarations = `<xsl:template match="i">
      <xsl:if test="exists(//r[@to = current()/@id])"><xsl:value-of select="//r[@to = current()/@id]/@n"/></xsl:if>
      <xsl:sequence select="w:wait(current()/@id/string())"/>,</xsl:template>
      <xsl:template match="/"><xsl:apply-templates select="//i"/></xsl:template>`;
    const source = '<doc><i id="a"/><i id="b"/><r to="b" n="1"/></doc>';
    expect(await transformWithPromises(declarations, source)).toBe('a,1b,');
  });
});

describe('an error in an async expression (XSLT §2.14)', () => {
  it('is located at its attribute when raised before the expression awaits', async () => {
    const declarations = `<xsl:template match="/"><xsl:sequence select="w:wait(error())"/></xsl:template>`;
    const error = await transformWithPromises(declarations).catch((error_: unknown) => error_);
    expect([(error as XsltException).code, (error as XsltException).attribute]).toEqual(['FOER0000', 'select']);
  });
});

describe('a value converted to the type an instruction requires', () => {
  it('is atomized and cast, and raises XPTY0004 for more than one item, as xsl:analyze-string select is (XSLT §17.1)', () => {
    /** xsl:analyze-string with a `select` attribute, which marks each `b`. */
    const analyzeStringTemplate = (select: string) => `<xsl:template match="/">
      <xsl:analyze-string select="${select}" regex="b"><xsl:matching-substring>[.]</xsl:matching-substring>
        <xsl:non-matching-substring><xsl:value-of select="."/></xsl:non-matching-substring></xsl:analyze-string></xsl:template>`;
    expect(transform(analyzeStringTemplate('doc'), '<doc>abc</doc>')).toBe('a[.]c');
    expect(codeOf(() => transform(analyzeStringTemplate('doc, doc'), '<doc>abc</doc>'))).toBe('XPTY0004');
  });
});

describe("a variable's async content (XSLT §9.4)", () => {
  it('is a document node made once the content has been written', async () => {
    const declarations = `<xsl:template match="/"><xsl:variable name="v"><r><xsl:sequence select="w:wait('x')"/></r></xsl:variable>
      <xsl:value-of select="$v/r, $v instance of document-node()"/></xsl:template>`;
    expect(await transformWithPromises(declarations)).toBe('x true');
  });
});

describe('the nodes a stylesheet function makes, written where it is called', () => {
  const link = `<xsl:function name="f:link" as="element()?">
      <xsl:param name="n"/>
      <xsl:variable name="label" select="'Lot ' || $n"/>
      <xsl:if test="$n gt 0"><a class="lot" href="#{$n}"><xsl:value-of select="$label"/></a></xsl:if>
    </xsl:function>`;

  it('are written into the content around the call', () => {
    const declarations = `${link}
      <xsl:template match="/"><td><xsl:sequence select="f:link(1)"/>|<xsl:sequence select="f:link(0)"/></td></xsl:template>`;
    expect(transform(declarations)).toBe('<td><a class="lot" href="#1">Lot 1</a>|</td>');
  });

  it('are written where the call reads the current item', () => {
    const declarations = `${link}
      <xsl:template match="/"><td><xsl:for-each select="r/n"><xsl:sequence select="f:link(number(current()))"/></xsl:for-each></td></xsl:template>`;
    expect(transform(declarations, '<r><n>4</n><n>5</n></r>')).toBe(
      '<td><a class="lot" href="#4">Lot 4</a><a class="lot" href="#5">Lot 5</a></td>'
    );
  });

  it('give the same result as the value the call makes', () => {
    const declarations = `${link}
      <xsl:template match="/"><td><xsl:copy-of select="f:link(2)"/><xsl:sequence select="(f:link(3))"/></td></xsl:template>`;
    expect(transform(declarations)).toBe(
      '<td><a class="lot" href="#2">Lot 2</a><a class="lot" href="#3">Lot 3</a></td>'
    );
  });

  it('keep the namespaces of the element made and the content around it', () => {
    const declarations = `<xsl:function name="f:made" as="element()"><m:made xmlns:m="urn:m"/></xsl:function>
      <xsl:template match="/"><out xmlns="urn:out"><xsl:sequence select="f:made()"/></out></xsl:template>`;
    expect(transform(declarations)).toBe('<out xmlns="urn:out"><m:made xmlns:m="urn:m"/></out>');
  });

  it('may be attributes of the element around the call', () => {
    const declarations = `<xsl:function name="f:id" as="attribute()"><xsl:attribute name="id">x</xsl:attribute></xsl:function>
      <xsl:template match="/"><e><xsl:sequence select="f:id()"/></e></xsl:template>`;
    expect(transform(declarations)).toBe('<e id="x"/>');
  });

  it('join as text with the text around them', () => {
    const declarations = `<xsl:function name="f:texts" as="text()*"><xsl:text>a</xsl:text><xsl:text>b</xsl:text></xsl:function>
      <xsl:template match="/"><e>[<xsl:sequence select="f:texts()"/>]</e></xsl:template>`;
    expect(transform(declarations)).toBe('<e>[ab]</e>');
  });

  it('may be nodes the function selects, which are copied', () => {
    const declarations = `<xsl:function name="f:items" as="element()*"><xsl:param name="from"/><xsl:sequence select="$from/*"/></xsl:function>
      <xsl:template match="/"><e><xsl:sequence select="f:items(doc)"/></e></xsl:template>`;
    expect(transform(declarations, '<doc><a/><b>t</b></doc>')).toBe('<e><a/><b>t</b></e>');
  });

  it('need no declared type', () => {
    const declarations = `<xsl:function name="f:pair"><a/><xsl:text>t</xsl:text></xsl:function>
      <xsl:template match="/"><e><xsl:sequence select="f:pair()"/></e></xsl:template>`;
    expect(transform(declarations)).toBe('<e><a/>t</e>');
  });

  it("keep escaping the text a template called in the function writes unescaped (exemplar's choice)", () => {
    const declarations = `<xsl:template name="raw"><xsl:text disable-output-escaping="yes">&lt;b/></xsl:text></xsl:template>
      <xsl:function name="f:raw" as="text()"><xsl:call-template name="raw"/></xsl:function>
      <xsl:template match="/"><e><xsl:sequence select="f:raw()"/></e></xsl:template>`;
    expect(transform(declarations)).toBe('<e>&lt;b/&gt;</e>');
  });

  it("keep escaping the text a template with a declared type writes unescaped inside them (exemplar's choice)", () => {
    const declarations = `<xsl:template name="cell" as="element()"><td><xsl:text disable-output-escaping="yes">&lt;b/></xsl:text></td></xsl:template>
      <xsl:function name="f:row" as="element()"><tr><xsl:call-template name="cell"/></tr></xsl:function>
      <xsl:template match="/"><e><xsl:sequence select="f:row()"/></e></xsl:template>`;
    expect(transform(declarations)).toBe('<e><tr><td>&lt;b/&gt;</td></tr></e>');
  });

  it('raise the error its argument raises, for a function whose body only calls itself', () => {
    const declarations = `<xsl:function name="f:again"><xsl:param name="n"/><xsl:sequence select="f:again(error())"/></xsl:function>
      <xsl:template match="/"><e><xsl:sequence select="f:again(1)"/></e></xsl:template>`;
    expect(codeOf(() => transform(declarations))).toBe('FOER0000');
  });
});

/** More items than an async run writes in one yield interval. */
const ITEMS_PAST_A_YIELD_INTERVAL = 20_000;

describe('a call written into content, where its items cannot be written as they are made', () => {
  it('raises an error adding attributes a function makes at the xsl:sequence, not in its select or the function', () => {
    const declarations = `<xsl:function name="f:id" as="attribute()"><xsl:attribute name="id">x</xsl:attribute></xsl:function>
      <xsl:template match="/"><e><c/><xsl:sequence select="f:id()"/></e></xsl:template>`;
    const line = lineOf(declarations, 'select="f:id()"');
    expect(errorOf(() => transform(declarations))).toMatchObject({
      code: 'XTDE0410',
      location: { line },
      attribute: undefined,
    });
    const selected = `<xsl:template match="/"><e><c/><xsl:sequence select="doc/@a"/></e></xsl:template>`;
    expect(errorOf(() => transform(selected, '<doc a="1"/>'))).toMatchObject({
      code: 'XTDE0410',
      attribute: undefined,
    });
  });

  it('raises the type error for an item of another kind before it is added', () => {
    const declarations = `<xsl:function name="f:made" as="element()"><xsl:attribute name="id">x</xsl:attribute></xsl:function>
      <xsl:template match="/"><e><c/><xsl:sequence select="f:made()"/></e></xsl:template>`;
    expect(errorOf(() => transform(declarations))).toMatchObject({ code: 'XTTE0780', attribute: 'as' });
  });

  it('lets an xsl:try with rollback-output="no" catch an error the function raises after making nodes', () => {
    const declarations = `<xsl:function name="f:failing" as="element()*"><a/><xsl:sequence select="error()"/></xsl:function>
      <xsl:template match="/"><e><xsl:try rollback-output="no"><xsl:sequence select="f:failing()"/><xsl:catch>caught</xsl:catch></xsl:try></e></xsl:template>`;
    expect(transform(declarations)).toBe('<e>caught</e>');
  });

  it('lets an async run write a function that loops into its final result', async () => {
    const count = ITEMS_PAST_A_YIELD_INTERVAL;
    const declarations = `<xsl:function name="f:items" as="element()*"><xsl:for-each select="1 to ${count}"><i/></xsl:for-each></xsl:function>
      <xsl:function name="f:untyped"><xsl:for-each select="1 to ${count}"><u/></xsl:for-each></xsl:function>
      <xsl:template match="/"><e><xsl:sequence select="f:items()"/><xsl:sequence select="f:untyped()"/></e></xsl:template>`;
    const result = await transformAsync(declarations, '<doc/>', { yieldInterval: 0.001 });
    expect([result.split('<i/>').length - 1, result.split('<u/>').length - 1]).toEqual([count, count]);
  });
});
