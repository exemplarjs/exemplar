import { afterEach, describe, expect, it, vi } from 'vitest';
import { type XdmAtomicValue, type XdmNode, XdmValue } from '@exemplarjs/xdm';
import { InvalidArgumentError } from '@exemplarjs/xml';
import { type TransformOptions, XsltCompiler, type XsltException, type XsltExecutable } from '@/index';
import {
  BASE_URI,
  codeOf,
  codeOfAsync,
  elementA,
  errorOf,
  createModuleResolver,
  parse,
  rootTemplate,
  stylesheet,
  MORE_THAN_TICKS_PER_CLOCK_READ,
  fnTransformExecutable,
  transform,
  transformModules,
} from '../helpers/transform.ts';

/** A source with whitespace text that `xsl:strip-space elements="*"` strips: `a` keeps only `b`. */
const SOURCE = '<d> <a> <b/> </a> </d>';

/**
 * A stylesheet that strips every element and reports, at `a` or for the named template `t`, how many children `a`
 * has seen from the focus and from a global variable, and whether the two see one tree.
 */
const REPORTER = new XsltCompiler().compile(
  stylesheet(`<xsl:strip-space elements="*"/>
  <xsl:variable name="root" select="/"/>
  <xsl:template match="/"><xsl:apply-templates select="d/a"/></xsl:template>
  <xsl:template match="a" name="t">
    <r focus="{count(/d/a/node())}" global="{count($root/d/a/node())}" same="{root(.) is $root}"
      read="{count(doc('${BASE_URI}source.xml')/d/a/node())}"/>
  </xsl:template>`)
);

/** The attributes of the elements in a value, as `name=value` text. */
function attributesOf(value: XdmValue): string {
  return value
    .toArray()
    .map((item) => [...(item as XdmNode).attributes()].map((each) => `${each.localName}=${each.stringValue}`).join(' '))
    .join('|');
}

/** What the reporter says when the stripped source is seen alike everywhere. */
const STRIPPED_ONCE_REPORT = '<r focus="1" global="1" same="true" read="1"/>';

describe('the nodes a run is given are stripped once (XSLT §4.4)', () => {
  it('strips a source that is also the global context item into one tree', () => {
    const source = parse(SOURCE);
    expect(REPORTER.transform(source, { globalContextItem: source })).toBe(STRIPPED_ONCE_REPORT);
  });

  it('strips the document of a source that is an element', () => {
    const source = elementA(parse(SOURCE));
    expect(REPORTER.transform(source)).toBe(STRIPPED_ONCE_REPORT);
  });

  it('strips the global context item a named template is called with, and gives it as the focus', () => {
    const result = REPORTER.callTemplate('t', { globalContextItem: elementA(parse(SOURCE)) });
    expect(attributesOf(result)).toBe('focus=1 global=1 same=true read=1');
  });

  it('strips the items templates are applied to, and the global context item given with them', () => {
    const a = elementA(parse(SOURCE));
    const result = REPORTER.applyTemplates([a], { globalContextItem: a.root });
    expect(attributesOf(result)).toBe('focus=1 global=1 same=true read=1');
  });

  it('strips the global context item a function is called with', () => {
    const executable = new XsltCompiler().compile(
      stylesheet(`<xsl:strip-space elements="*"/>
      <xsl:function name="f:count" visibility="public">
        <xsl:sequence select="string(count(doc('${BASE_URI}source.xml')/d/a/node()))"/>
      </xsl:function>`)
    );
    const result = executable.callFunction('Q{urn:f}count', [], { globalContextItem: parse(SOURCE) });
    expect(result.toArray().map((item) => (item as XdmAtomicValue).value)).toEqual(['1']);
  });
});

describe('the parameters a run starts with (XSLT §2.3.3, §2.3.4)', () => {
  const executable = new XsltCompiler().compile(
    stylesheet(`<xsl:template match="a" name="t">
      <xsl:param name="p" select="'none'"/><xsl:param name="q" select="'none'" tunnel="yes"/>
      <r p="{$p}" q="{$q}"/>
    </xsl:template>`)
  );
  const options = { templateParameters: { p: 'given' }, tunnelParameters: { q: 'tunnelled' } };

  it('are given to the named template a run calls', () => {
    expect(attributesOf(executable.callTemplate('t', options))).toBe('p=given q=tunnelled');
  });

  it('are given to the template rules templates are first applied with', () => {
    const selection = [elementA(parse('<d><a/></d>'))];
    expect(attributesOf(executable.applyTemplates(selection, options))).toBe('p=given q=tunnelled');
  });

  it('are read from options that inherit them, by every way to start', async () => {
    const inherited = Object.create(options) as typeof options;
    const selection = [elementA(parse('<d><a/></d>'))];
    expect(attributesOf(executable.callTemplate('t', inherited))).toBe('p=given q=tunnelled');
    expect(attributesOf(await executable.callTemplateAsync('t', inherited))).toBe('p=given q=tunnelled');
    expect(attributesOf(executable.applyTemplates(selection, inherited))).toBe('p=given q=tunnelled');
    expect(attributesOf(await executable.applyTemplatesAsync(selection, inherited))).toBe('p=given q=tunnelled');
  });
});

describe('required stylesheet parameters', () => {
  it('need no value when a declaration of higher import precedence overrides them', () => {
    const modules = {
      'main.xsl': `<xsl:import href="imported.xsl"/><xsl:param name="p" select="'x'"/>
        <xsl:template match="/"><xsl:value-of select="$p"/></xsl:template>`,
      'imported.xsl': '<xsl:param name="p" required="yes"/>',
    };
    expect(transformModules('main.xsl', modules)).toBe('x');
  });
});

describe('runs started from an initial match selection', () => {
  it('read the document of their first item by its URI', () => {
    const executable = new XsltCompiler().compile(
      stylesheet(`<xsl:template match="/"><xsl:value-of select="count(doc(document-uri(/))/*)"/></xsl:template>`)
    );
    expect(executable.transform(undefined, { initialMatchSelection: [parse('<doc/>')] })).toBe('1');
  });
});

describe('the modes a run may start in (XSLT §2.3.3)', () => {
  /** What a run of a stylesheet's declarations that starts in mode m gives. */
  const startInModeM = (declarations: string): string => transform(declarations, '<doc/>', { initialMode: 'm' });

  it('are those declared by xsl:mode, or that template rules are in', () => {
    expect(startInModeM('<xsl:mode name="m"/>')).toBe('');
    expect(startInModeM('<xsl:template match="/" mode="m">m</xsl:template>')).toBe('m');
    const inAllModes =
      '<xsl:template match="/" mode="#all">all<xsl:apply-templates select="*/*" mode="m"/></xsl:template>';
    expect(startInModeM(inAllModes)).toBe('all');
  });

  it('are the default mode, private or not, named or not', () => {
    for (const [top, attributes] of [
      ['stylesheet', ''],
      ['package', 'name="urn:top" package-version="1.0"'],
    ]) {
      const executable = new XsltCompiler().compile(
        `<xsl:${top} ${attributes} version="3.0" default-mode="m" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
          <xsl:output method="text"/><xsl:mode name="m" visibility="private"/><xsl:template match="/">m</xsl:template></xsl:${top}>`
      );
      for (const options of [{ initialMode: 'm' }, { initialMode: '#default' }, {}])
        expect(executable.transform(parse('<doc/>'), options)).toBe('m');
    }
  });

  it('include a default mode no template names, with the rules for every mode (XSLT §6.6.2)', () => {
    const executable = new XsltCompiler().compile(
      `<xsl:stylesheet version="3.0" default-mode="m" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
        <xsl:output method="text"/><xsl:template match="/" mode="#all">all</xsl:template></xsl:stylesheet>`
    );
    expect(executable.transform(parse('<doc/>'))).toBe('all');
  });

  it.each(['stylesheet', 'package'])(
    "are public or private as the declaration that states a visibility says, the importing module's first, in a %s",
    (top) => {
      const noVisibility = '<xsl:mode name="m" on-no-match="fail"/>';
      const publicMode = '<xsl:mode name="m" visibility="public"/>';
      const privateMode = '<xsl:mode name="m" visibility="private"/>';
      /** Starts a run in mode m of a stylesheet with its own declarations of it and those it imports. */
      const start = (own: string, imported = '') => {
        const uriResolver = createModuleResolver(stylesheet(imported), `${BASE_URI}imported.xsl`);
        const executable = new XsltCompiler({ resources: { uriResolver } }).compile(
          `<xsl:${top} version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:import href="imported.xsl"/>
          <xsl:output method="text"/>${own}<xsl:template match="/" mode="m">m</xsl:template></xsl:${top}>`
        );
        return executable.transform(parse('<doc/>'), { initialMode: 'm' });
      };
      expect(start(publicMode + noVisibility)).toBe('m');
      expect(start(noVisibility + publicMode)).toBe('m');
      expect(start(noVisibility, publicMode)).toBe('m');
      expect(start(publicMode, privateMode)).toBe('m');
      const refusal = 'XTDE0045: The mode m is private';
      expect(() => start(privateMode + noVisibility)).toThrow(refusal);
      expect(() => start(noVisibility + privateMode)).toThrow(refusal);
      expect(() => start(noVisibility, privateMode)).toThrow(refusal);
      expect(() => start(privateMode, publicMode)).toThrow(refusal);
    }
  );

  it('raise XTDE0045, saying why, for one that is private or that only xsl:apply-templates names', () => {
    expect(() => startInModeM('<xsl:mode name="m" visibility="private"/>')).toThrow('XTDE0045: The mode m is private');
    expect(() => startInModeM('<xsl:template match="/"><xsl:apply-templates mode="m"/></xsl:template>')).toThrow(
      'XTDE0045: No xsl:mode declares the mode m, and no template rule is in it'
    );
  });
});

/** A stylesheet whose output reads, through its parameter, every kind of state a run keeps for itself. */
const RUN_STATE_STYLESHEET = `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
    xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:f="urn:f" xmlns:exemplar="urn:exemplarjs:xslt">
    <xsl:output method="text"/>
    <xsl:param name="tag" as="xs:string"/>
    <xsl:variable name="label" select="$tag || count(//e)"/>
    <xsl:key name="byGroup" match="e" use="@g || $tag"/>
    <xsl:accumulator name="seen" initial-value="0" as="xs:integer">
      <xsl:accumulator-rule match="e[@g = 'g1']" select="$value + string-length($tag)"/>
    </xsl:accumulator>
    <xsl:mode use-accumulators="seen"/>
    <xsl:function name="f:wait" as="xs:string" exemplar:external="yes"><xsl:param name="s" as="xs:string"/></xsl:function>
    <xsl:function name="f:memo" as="xs:string" cache="yes"><xsl:param name="s" as="xs:string"/>
      <xsl:sequence select="$s || $tag"/>
    </xsl:function>
    <xsl:template match="/"><xsl:value-of select="$label"/>;<xsl:apply-templates select="//e"/></xsl:template>
    <xsl:template match="*[contains(@class, ' a ')]">
      <xsl:value-of select="f:wait(@g), count(key('byGroup', @g || $tag)), accumulator-before('seen'), f:memo(@g)"/>
      <xsl:number level="any"/>;</xsl:template>
    <xsl:template match="*[contains(@class, ' b ')]">b <xsl:value-of select="f:wait(@g)"/>;</xsl:template>
    <xsl:template match="*">other;</xsl:template>
  </xsl:stylesheet>`;

/** How many runs start together, and how many elements each one's document has. */
const RUN_COUNT = 8;
const ELEMENTS_PER_DOCUMENT = 60;

/** A document whose groups and classes differ with its seed. */
function documentOf(seed: number): XdmNode {
  const elements = Array.from({ length: ELEMENTS_PER_DOCUMENT }, (_, index) => {
    const kind = ['a', 'b', 'c'][(index * seed) % 3] as string;
    return `<e g="g${(index + seed) % 5}" class=" ${kind} "/>`;
  });
  return parse(`<r>${elements.join('')}</r>`);
}

/** The document every run reads when they share one. */
const SHARED_DOCUMENT = documentOf(RUN_COUNT + 1);

/** How many turns of the microtask queue an async call may take at most, so that runs resume in varied orders. */
const MAX_TURNS = 4;

/** A value after some turns of the microtask queue. */
async function afterTurns<Value>(value: Value, turns: number): Promise<Value> {
  for (let turn = 0; turn < turns; turn++) await Promise.resolve();
  return value;
}

describe('runs of one executable started together', () => {
  it.each([
    ['each on a document of its own', (run: number) => documentOf(run + 1)],
    ['all on one document', () => SHARED_DOCUMENT],
  ])('give what isolated runs give, %s, however their async calls interleave', async (_, documentFor) => {
    // The run each async call belongs to, in the order the calls begin.
    const asyncCallRuns: number[] = [];
    const asyncFunctionFor = (index: number) => (value: string) => {
      asyncCallRuns.push(index);
      return afterTurns(value, (asyncCallRuns.length + index) % (MAX_TURNS + 1));
    };
    const run = (executable: XsltExecutable, index: number): Promise<string> =>
      executable.transformAsync(documentFor(index), {
        parameters: { tag: 't'.repeat(index + 1) },
        externalFunctions: { 'Q{urn:f}wait': asyncFunctionFor(index) },
      });
    const compile = () => new XsltCompiler().compile(RUN_STATE_STYLESHEET);
    const indexes = Array.from({ length: RUN_COUNT }, (_, index) => index);
    const isolatedResults: string[] = [];
    for (const index of indexes) isolatedResults.push(await run(compile(), index));
    expect(new Set(isolatedResults).size).toBe(RUN_COUNT);
    const shared = compile();
    const sequentialResults: string[] = [];
    for (const index of indexes) sequentialResults.push(await run(shared, index));
    expect(sequentialResults).toEqual(isolatedResults);
    const asyncCallsBefore = asyncCallRuns.length;
    // A newly compiled executable, so that the runs together also fill its routes.
    const together = compile();
    expect(await Promise.all(indexes.map((index) => run(together, index)))).toEqual(isolatedResults);
    const order = asyncCallRuns.slice(asyncCallsBefore);
    const switches = order.filter((index, at) => at > 0 && index !== order[at - 1]).length;
    expect(switches).toBeGreaterThan(order.length / 2);
  });
});

/** A stylesheet whose public function reads an external one. */
const GREETING = new XsltCompiler().compile(
  stylesheet(`<xsl:function name="f:word" exemplar:external="yes"/>
    <xsl:function name="f:greet" visibility="public"><xsl:param name="who" as="xs:string"/>
      <xsl:sequence select="f:word() || ' ' || $who"/></xsl:function>`)
);

/** A stylesheet with entry points of each kind, some private. */
const ENTRY_POINTS = new XsltCompiler().compile(
  stylesheet(`<xsl:function name="f:greet" visibility="public"><xsl:sequence select="'hi'"/></xsl:function>
    <xsl:function name="f:hidden"><xsl:sequence select="1"/></xsl:function>
    <xsl:template match="*"><r applied="{name()}"/></xsl:template>
    <xsl:template name="xsl:initial-template"><r initial="yes"/></xsl:template>
    <xsl:template name="focus"><xsl:param name="p" select="'none'"/><r focus="{name()}" p="{$p}"/></xsl:template>
    <xsl:template name="hidden" visibility="private"><r/></xsl:template>`)
);

/** Options that bind `f:word` to give `hi` through a promise. */
const ASYNC_WORD_OPTIONS: TransformOptions = { externalFunctions: { 'Q{urn:f}word': () => Promise.resolve('hi') } };

/** The atomic values of a value, as strings. */
const stringsOf = (value: XdmValue): string[] => value.toArray().map((item) => String((item as XdmAtomicValue).value));

describe('a run given something other than XDM items', () => {
  /** Text given where a node or items are needed, as JavaScript allows. */
  const TEXT = '<doc/>' as unknown as XdmNode & Iterable<XdmNode>;

  it('raises InvalidArgumentError from every method, for the source and for items', () => {
    const runs = [
      () => ENTRY_POINTS.transform(TEXT),
      () => ENTRY_POINTS.transformToDocument(TEXT),
      () => ENTRY_POINTS.applyTemplates(TEXT),
      () => ENTRY_POINTS.applyTemplates(parse('<doc/>') as unknown as Iterable<XdmNode>),
      () => ENTRY_POINTS.transform(undefined, { initialMatchSelection: [TEXT] }),
      () => ENTRY_POINTS.callTemplate(undefined, { globalContextItem: TEXT }),
      () => GREETING.callFunction('Q{urn:f}greet', ['you'], { globalContextItem: TEXT }),
    ];
    for (const run of runs) expect(run).toThrow(InvalidArgumentError);
  });

  it('rejects the promise of an asynchronous method', async () => {
    await expect(ENTRY_POINTS.transformAsync(TEXT)).rejects.toThrow(InvalidArgumentError);
  });
});

describe('the asynchronous methods', () => {
  it('give what the synchronous methods give, with their arguments optional', async () => {
    const document = await ENTRY_POINTS.transformToDocumentAsync(parse('<doc/>'));
    const children = XdmValue.from(document.children());
    expect(attributesOf(children)).toBe('applied=doc');
    const selection = [elementA(parse('<d><a/></d>'))];
    expect(attributesOf(await ENTRY_POINTS.applyTemplatesAsync(selection))).toBe('applied=a');
    expect(attributesOf(await ENTRY_POINTS.callTemplateAsync())).toBe('initial=yes');
    expect(await codeOfAsync(() => ENTRY_POINTS.callFunctionAsync('Q{urn:f}hidden'))).toBe('XTDE0041');
  });

  it('await the promise of a function called directly', async () => {
    expect(stringsOf(await GREETING.callFunctionAsync('Q{urn:f}greet', ['you'], ASYNC_WORD_OPTIONS))).toEqual([
      'hi you',
    ]);
  });
});

describe('the initial named template (XSLT §2.3.4)', () => {
  it('has the source a run is given as its context item', () => {
    const source = elementA(parse('<d><a/></d>'));
    expect(ENTRY_POINTS.transform(source, { initialTemplate: 'focus' })).toBe('<r focus="a" p="none"/>');
  });

  it('ignores a parameter it does not declare', () => {
    const templateParameters = { p: 'given', undeclared: 'ignored' };
    const result = ENTRY_POINTS.callTemplate('focus', { globalContextItem: parse('<doc/>'), templateParameters });
    expect(attributesOf(result)).toBe('focus= p=given');
  });

  it('raises XTDE0040 saying what is missing for a run given no source by a stylesheet that has none', () => {
    const executable = new XsltCompiler().compile(stylesheet(rootTemplate('<r/>')));
    expect(errorOf(() => executable.transform())).toMatchObject({
      code: 'XTDE0040',
      description: 'There is no source to apply templates to, and no template named xsl:initial-template to start at',
    });
  });

  it('raises XTDE0040 for a template the stylesheet does not have, or one that is not public', () => {
    expect(codeOf(() => ENTRY_POINTS.callTemplate('missing'))).toBe('XTDE0040');
    const byDefault = errorOf(() => new XsltCompiler().compile(stylesheet('')).callTemplate());
    expect(byDefault?.description).toBe('There is no template named xsl:initial-template');
    expect(codeOf(() => ENTRY_POINTS.callTemplate('hidden'))).toBe('XTDE0040');
  });
});

describe('the initial mode of a run (XSLT §2.3.3)', () => {
  it('raises XTDE0045 for a mode the stylesheet does not have', () => {
    expect(codeOf(() => ENTRY_POINTS.transform(parse('<doc/>'), { initialMode: 'missing' }))).toBe('XTDE0045');
  });

  it("is checked before the global context item, so its error comes first (exemplar's choice)", () => {
    const executable = new XsltCompiler().compile(stylesheet('<xsl:global-context-item use="required"/>'));
    expect(codeOf(() => executable.transform(undefined, { initialMode: 'missing' }))).toBe('XTDE0045');
  });

  it('raises XTDE0044 when there is nothing to apply templates to', () => {
    expect(codeOf(() => ENTRY_POINTS.transform(undefined, { initialMode: '#default' }))).toBe('XTDE0044');
  });

  it('is the unnamed mode for #unnamed, when the default mode is another', () => {
    const executable = new XsltCompiler().compile(
      `<xsl:stylesheet version="3.0" default-mode="m" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
        <xsl:output method="text"/><xsl:template match="/" mode="#unnamed">unnamed</xsl:template>
        <xsl:template match="/">m</xsl:template></xsl:stylesheet>`
    );
    expect(executable.transform(parse('<doc/>'), { initialMode: '#unnamed' })).toBe('unnamed');
  });
});

describe('the global context item (XSLT §3.5.6)', () => {
  /** A stylesheet whose global context item is declared as written, and which writes its global variable. */
  const compileWithGlobalContextItem = (declaration: string) =>
    new XsltCompiler().compile(
      stylesheet(`<xsl:output method="text"/>${declaration}<xsl:variable name="v" select="string(.)"/>
        <xsl:template name="xsl:initial-template"><xsl:value-of select="$v"/></xsl:template>`)
    );

  it('is none for use="absent", whatever the run is given (exemplar\'s choice)', () => {
    const executable = compileWithGlobalContextItem('<xsl:global-context-item use="absent"/>');
    const run = () => executable.transform(undefined, { globalContextItem: parse('<d>x</d>') });
    expect(codeOf(run)).toBe('XPDY0002');
  });

  it('raises XTDE3086 for use="required" when the run has none', () => {
    expect(codeOf(() => compileWithGlobalContextItem('<xsl:global-context-item use="required"/>').transform())).toBe(
      'XTDE3086'
    );
  });

  it("raises XTTE0590 for a node where an atomic type is declared, as it is not atomized (exemplar's choice)", () => {
    const run = (type: string, xml: string) => () =>
      compileWithGlobalContextItem(`<xsl:global-context-item as="${type}"/>`).transform(undefined, {
        globalContextItem: parse(xml),
      });
    expect([codeOf(run('xs:string', '<d>x</d>')), codeOf(run('xs:integer', '<d>41</d>'))]).toEqual([
      'XTTE0590',
      'XTTE0590',
    ]);
  });
});

describe('stylesheet parameters (XSLT §9.5)', () => {
  it('raise XTDE0050 for a required one the run gives no value', () => {
    const executable = new XsltCompiler().compile(stylesheet('<xsl:param name="p" required="yes"/>'));
    expect(codeOf(() => executable.transform(parse('<doc/>')))).toBe('XTDE0050');
    expect(executable.transform(parse('<doc/>'), { parameters: { p: 1 } })).toBe('');
  });

  it('raise XTDE0050 for an implicitly mandatory one the run gives no value, though nothing reads it (XSLT §2.3.2)', () => {
    const declarations = '<xsl:param name="p" as="xs:integer"/><xsl:template match="/">x</xsl:template>';
    expect(codeOf(() => transform(declarations))).toBe('XTDE0050');
    expect(transform(declarations, '<doc/>', { parameters: { p: 1 } })).toBe('x');
  });

  it('raise nothing for an implicitly mandatory one that a declaration of higher precedence masks (XSLT §2.3.2)', () => {
    const result = transformModules('main.xsl', {
      'main.xsl': `<xsl:import href="imp.xsl"/><xsl:param name="p" select="1"/>
        <xsl:template match="/"><xsl:value-of select="$p"/></xsl:template>`,
      'imp.xsl': '<xsl:param name="p" as="xs:integer"/>',
    });
    expect(result).toBe('1');
  });
});

describe('the external functions a run is given', () => {
  it('raise one EXTERNAL_FUNCTIONS_NOT_BOUND naming those missing, those not declared and those not functions', () => {
    const options = { externalFunctions: { 'Q{urn:f}other': 1 } } as unknown as TransformOptions;
    const error = errorOf(() => GREETING.transform(parse('<doc/>'), options));
    expect(error?.code).toBe('EXTERNAL_FUNCTIONS_NOT_BOUND');
    expect(error?.message).toContain('no implementation was given for Q{urn:f}word');
    expect(error?.message).toContain('declares no external function Q{urn:f}other');
    expect(error?.message).toContain('not a function: Q{urn:f}other');
  });
});

/** A stylesheet whose public function `f:next` takes an integer. */
const NEXT = new XsltCompiler().compile(
  stylesheet('<xsl:function name="f:next" visibility="public"><xsl:param name="n" as="xs:integer"/></xsl:function>')
);

describe('the initial function (XSLT §2.3.5)', () => {
  it('raises XTDE0041 for a name in no namespace, or a function that is not public', () => {
    expect(codeOf(() => ENTRY_POINTS.callFunction('greet'))).toBe('XTDE0041');
    expect(codeOf(() => ENTRY_POINTS.callFunction('Q{urn:f}hidden'))).toBe('XTDE0041');
  });

  it('raises an XsltException naming the argument for text that is no value of its type, which reaches the listener', () => {
    const errors: XsltException[] = [];
    const listener = { error: (error: XsltException) => void errors.push(error) };
    const raised = errorOf(() => NEXT.callFunction('Q{urn:f}next', ['x'], { listener }));
    expect(raised).toMatchObject({
      name: 'XsltException',
      code: 'FORG0001',
      description: 'Argument 1 of Q{urn:f}next: "x" is not a valid xs:integer',
    });
    expect(errors).toEqual([raised]);
  });

  it('raises an XsltException for a node whose text is no value of the type', () => {
    expect(errorOf(() => NEXT.callFunction('Q{urn:f}next', [parse('<a>x</a>')]))).toMatchObject({
      name: 'XsltException',
      code: 'FORG0001',
    });
  });

  it('raises XPTY0004, naming the argument, for one its parameter type cannot take', () => {
    const call = () =>
      GREETING.callFunction('Q{urn:f}greet', [1], { externalFunctions: { 'Q{urn:f}word': () => 'hi' } });
    const error = errorOf(call);
    expect(error?.code).toBe('XPTY0004');
    expect(error?.message).toContain('Argument 1 of Q{urn:f}greet');
  });
});

describe('fn:transform (F&O §16.3.2)', () => {
  /** A stylesheet whose public function gives two elements. */
  const FUNCTION_STYLESHEET = stylesheet('<xsl:function name="f:two" visibility="public"><a/><b/></xsl:function>');

  it('gives the result of an initial function by the base output URI, else "output", serialized as asked', () => {
    const options = `, 'initial-function': QName('urn:f', 'two'), 'function-params': [],
      'delivery-format': 'serialized', 'serialization-params': map { 'item-separator': '|' }`;
    const run = (moreOptions: string) =>
      fnTransformExecutable(options + moreOptions).transform(undefined, { parameters: { inner: FUNCTION_STYLESHEET } });
    expect(run('')).toBe('output=<a/>|<b/>');
    expect(run(`, 'base-output-uri': '${BASE_URI}out.xml'`)).toBe(`${BASE_URI}out.xml=<a/>|<b/>`);
  });

  it("gives no principal result when the run wrote no items there but a secondary result (exemplar's choice)", () => {
    const inner = stylesheet(`<xsl:template name="xsl:initial-template">
      <xsl:result-document href="a.xml"><a/></xsl:result-document></xsl:template>`);
    const options = `, 'delivery-format': 'raw', 'base-output-uri': '${BASE_URI}out.xml'`;
    expect(fnTransformExecutable(options).transform(undefined, { parameters: { inner } })).toBe(
      `${BASE_URI}a.xml=<a/>`
    );
  });
});

describe('the yieldInterval option', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    [undefined, 49, 0],
    [undefined, 50, 1],
    [20, 19, 0],
    [20, 20, 1],
    [0, 1000, 0],
  ])('of %s yields to the event loop after %i ms %i times', async (yieldInterval, elapsed, yields) => {
    const loop = `<xsl:for-each select="1 to ${MORE_THAN_TICKS_PER_CLOCK_READ}"><xsl:if test=". lt 0"/></xsl:for-each>`;
    const executable = new XsltCompiler().compile(stylesheet(rootTemplate(loop)));
    const source = parse('<d/>');
    const immediate = vi.fn((resolve: () => void) => resolve());
    vi.stubGlobal('setImmediate', immediate);
    // The run starts at 0, and every later reading is the time elapsed.
    vi.spyOn(performance, 'now').mockReturnValue(elapsed).mockReturnValueOnce(0);
    await executable.transformAsync(source, yieldInterval === undefined ? {} : { yieldInterval });
    expect(immediate).toHaveBeenCalledTimes(yields);
  });
});
