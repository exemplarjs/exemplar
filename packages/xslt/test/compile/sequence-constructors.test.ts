import { describe, expect, it } from 'vitest';
import { XsltCompiler } from '@/index';
import {
  BASE_URI,
  codeOf,
  createAnyURIResolverOptions,
  createCollectingListener,
  createResultCollector,
  compileCodeOf,
  createModuleResolver,
  errorOf,
  lineOf,
  PAUSE_DECLARATIONS,
  parse,
  rootTemplate,
  stylesheet,
  transform,
  transformAsync,
  transformWithPromises,
  withAsyncResolver,
} from '../helpers/transform.ts';

/** A template rule for the document whose body is `body`, in a module that makes `e` an extension namespace. */
const extensionTemplate = (body: string, namespaceURI = 'urn:e') =>
  `<xsl:template match="/" extension-element-prefixes="e" xmlns:e="${namespaceURI}">${body}</xsl:template>`;
const EXSLT_COMMON_NAMESPACE = 'http://exslt.org/common';

describe('extension instructions (XSLT §24.2.1, §24.2.3)', () => {
  it('run the fallbacks of one this processor does not have', () => {
    expect(
      transform(
        extensionTemplate('<e:unknown>x<xsl:fallback>a</xsl:fallback><xsl:fallback>b</xsl:fallback></e:unknown>')
      )
    ).toBe('ab');
  });

  it('have exsl:document, which writes a secondary result', () => {
    const body = `<e:document href="${BASE_URI}a.txt" method="text">a</e:document>`;
    const { options, results } = createResultCollector();
    transform(extensionTemplate(body, EXSLT_COMMON_NAMESPACE), '<doc/>', options);
    expect(results).toEqual([`${BASE_URI}a.txt=a`]);
  });
});

describe('xsl:fork (XSLT §16.1)', () => {
  it('runs its children in turn', () => {
    const body = `<xsl:fork><xsl:sequence select="1"/><xsl:sequence select="2"/></xsl:fork>`;
    expect(transform(rootTemplate(body))).toBe('1 2');
  });
});

describe('fallbacks that are not run (XSLT §24.2.3)', () => {
  /** A template rule for the document that holds a known instruction with a fallback of `content`. */
  const fallbackTemplate = (content: string) =>
    rootTemplate(`<xsl:sequence select="'ok'"><xsl:fallback>${content}</xsl:fallback></xsl:sequence>`);

  it('raise their static errors', () => {
    expect(compileCodeOf(fallbackTemplate('<xsl:value-of select="1 +"/>'))).toBe('XPST0003');
    expect(compileCodeOf(fallbackTemplate('<xsl:sequence select="function($a, $a) { 1 }"/>'))).toBe('XQST0039');
  });

  it('raise no error that only running their content would raise, though compiling finds it (XSLT §2.14)', () => {
    expect(transform(fallbackTemplate('<xsl:element name="1x"/>'))).toBe('ok');
  });

  it('are checked once, where the content of the instruction holding them compiles them too', () => {
    const checked = '<xsl:if test="true()"><xsl:fallback><xsl:value-of select="1"/></xsl:fallback></xsl:if>';
    const failing = '<xsl:if test="true()"><xsl:fallback><xsl:value-of select="1 +"/></xsl:fallback></xsl:if>';
    expect(compileCodeOf(rootTemplate(checked + failing))).toBe('XPST0003');
  });

  it('do not count a variable they read as read, so an error in it is not raised (XSLT §9.11)', () => {
    const body = `<xsl:variable name="unread" select="error()"/><xsl:variable name="read" select="1"/><xsl:value-of select="$read"/>
      <xsl:sequence select="'ok'"><xsl:fallback><xsl:value-of select="$unread, $read"/></xsl:fallback></xsl:sequence>`;
    expect(transform(rootTemplate(body))).toBe('1ok');
  });

  /** A nested variable `v`, then an error only running would raise, which ends the compiling of the fallback around it. */
  const failingContent = `<xsl:variable name="v" select="7"/><xsl:value-of select="$v"/>
    <xsl:analyze-string select="'a'" regex="("><xsl:matching-substring/></xsl:analyze-string>`;

  it.each([
    ['the fallback itself', failingContent],
    ['a group', `<xsl:for-each-group select="1" group-by=".">${failingContent}</xsl:for-each-group>`],
    [
      'a merge action',
      `<xsl:merge><xsl:merge-source select="1"><xsl:merge-key select="."/></xsl:merge-source>
        <xsl:merge-action>${failingContent}</xsl:merge-action></xsl:merge>`,
    ],
  ])('leave no variable of theirs in scope after them, one declared in %s', (_, content) => {
    const body = `<xsl:variable name="v" select="1"/><xsl:sequence select="()"><xsl:fallback>${content}</xsl:fallback></xsl:sequence>
      <xsl:value-of select="$v"/>`;
    expect(transform(rootTemplate(body))).toBe('1');
  });

  it('raise the static errors of a fallback in an element whose content is not a sequence constructor', () => {
    const template =
      '<xsl:template name="t"><xsl:context-item use="optional"><xsl:fallback><xsl:value-of select="1 +"/></xsl:fallback></xsl:context-item></xsl:template>';
    expect(compileCodeOf(template)).toBe('XPST0003');
  });

  it('raise the static errors of a fallback of xsl:include, which no body compiles', () => {
    const uriResolver = createModuleResolver(stylesheet(''), `${BASE_URI}module.xsl`);
    const main = stylesheet(
      '<xsl:include href="module.xsl"><xsl:fallback><xsl:value-of select="1 +"/></xsl:fallback></xsl:include>'
    );
    expect(codeOf(() => new XsltCompiler({ resources: { uriResolver } }).compile(main))).toBe('XPST0003');
  });
});

describe('sequence constructors (XSLT §5.7)', () => {
  it('take an xsl:sequence with neither a select attribute nor content as the empty sequence', () => {
    const declarations = `<xsl:function name="f:none"><xsl:sequence/></xsl:function>
      ${rootTemplate('<xsl:value-of select="count(f:none())"/>')}`;
    expect(transform(declarations)).toBe('0');
  });

  it('run xsl:on-empty only where the rest gives nothing, in a module with a base URI or without', () => {
    const declarations = rootTemplate('<r><xsl:sequence select="()"/><xsl:on-empty>empty</xsl:on-empty></r>');
    const executable = new XsltCompiler().compile({ text: stylesheet(declarations), systemId: `${BASE_URI}s.xsl` });
    expect(executable.transform(parse('<doc/>'))).toBe('<r>empty</r>');
    expect(transform(declarations)).toBe('<r>empty</r>');
  });

  it('write the content of a local variable to the variable, not to the result', () => {
    const body = '<xsl:variable name="v" as="element()"><e/></xsl:variable><r><xsl:copy-of select="$v, $v"/></r>';
    expect(transform(rootTemplate(body))).toBe('<r><e/><e/></r>');
  });
});

describe('a local variable (XSLT §9.11)', () => {
  const SOURCE = '<doc><x>1</x><x>2</x></doc>';
  const MARK = '<xsl:message>-</xsl:message>';
  /** A variable whose value writes its name as a message, and is its name after what `content` gives. */
  const variable = (name: string, content = '') =>
    `<xsl:variable name="${name}"><xsl:message>${name}</xsl:message>${content}<xsl:text>${name}</xsl:text></xsl:variable>`;
  const read = (name: string) => `<xsl:value-of select="$${name}"/>`;
  const when = (test: string, content: string) => `<xsl:if test="${test}">${content}</xsl:if>`;

  /** What a rule for the document writes, then the messages it writes, in order. */
  function outcomeOf(body: string, declarations = ''): string {
    const { listener, messages } = createCollectingListener();
    const result = transform(rootTemplate(body) + declarations, SOURCE, { listener });
    return `${result} ${messages.map((message) => message.text).join('')}`;
  }

  it('keeps the values its own uses apart from the variables declared after it', () => {
    const inner = [1, 2].map((n) => `<xsl:variable name="i${n}" select="string(/doc/x[${n}])"/>`).join('');
    const value = variable('v', `${inner}<xsl:value-of select="$i1, $i2, $i1, $i2"/>`);
    const body = `${value}<xsl:variable name="w" select="'w'"/>`;
    expect(outcomeOf(body + read('w') + read('v') + read('w'))).toBe('w1 2 1 2vw v');
  });

  it.each(['<xsl:message select="$v"/>', '<xsl:assert test="$v"/>'])(
    'has its errors raised where it is declared, not in %s, which recovers from them',
    (reading) => {
      const body = `<xsl:variable name="v" select="1 idiv 0"/>${reading}`;
      const run = () => transform(rootTemplate(body), SOURCE, { listener: {} }, { enableAssertions: true });
      expect(codeOf(run)).toBe('FOAR0001');
    }
  );

  it('has the output URI of its declaration, and writes its documents when it is not read', () => {
    const { options, results } = createResultCollector();
    const document = (name: string, content: string) => `<${name} href="${name.at(0)}.xml">${content}</${name}>`;
    const uri = (name: string) => `<xsl:variable name="${name}" select="current-output-uri()"/>`;
    const body = `${uri('r')}${document('xsl:result-document', read('r'))}${uri('e')}${document('e:document', read('e'))}
      <xsl:variable name="w">${document('e:document', 'w').replace('e.xml', 'w.xml')}</xsl:variable>${when('/none', read('w'))}`;
    transform(extensionTemplate(body, EXSLT_COMMON_NAMESPACE), SOURCE, {
      ...options,
      baseOutputURI: `${BASE_URI}out.xml`,
    });
    const outputURI = `${BASE_URI}out.xml`;
    expect(results).toEqual([`${BASE_URI}x.xml=${outputURI}`, `${BASE_URI}e.xml=${outputURI}`, `${BASE_URI}w.xml=w`]);
  });

  it('is evaluated where it is declared in a stylesheet with an xsl:try, which recovers from its errors until it writes', () => {
    const body = `<xsl:variable name="v" select="1 idiv 0"/><a/><xsl:value-of select="$v"/>`;
    const recovered = `<xsl:try rollback-output="no"><xsl:call-template name="t"/><xsl:catch>caught</xsl:catch></xsl:try>`;
    expect(outcomeOf(recovered, `<xsl:template name="t">${body}</xsl:template>`)).toBe('caught ');
  });

  it('may read the one before it in a chain longer than the stack is deep', () => {
    const chain = Array.from({ length: 5000 }, (_, i) => `<xsl:variable name="v${i + 1}" select="$v${i} + 1"/>`);
    expect(outcomeOf(`<xsl:variable name="v0" select="0"/>${chain.join('')}${read('v5000')}`)).toBe('5000 ');
  });

  it('takes no more than a little of the stack when a chain of variables calls a function that has one too', () => {
    const functionAt = (_: unknown, i: number) => {
      const chain = Array.from(
        { length: 20 },
        (__, j) => `<xsl:variable name="v${j + 1}"><xsl:value-of select="$v${j}"/></xsl:variable>`
      );
      const value = i === 200 ? '1' : `f:f${i + 1}()`;
      return `<xsl:function name="f:f${i}"><xsl:variable name="v0" select="${value}"/>${chain.join('')}<xsl:value-of select="$v20"/></xsl:function>`;
    };
    expect(outcomeOf('<xsl:value-of select="f:f0()"/>', Array.from({ length: 201 }, functionAt).join(''))).toBe('1 ');
  });

  /** What a body gives and the messages it writes in a run whose documents arrive by promises, where `v` reads the one at `uri`. */
  const outcomeOfAsync = async (body: string, { uri = 'urn:a', external = '' } = {}) => {
    const { listener, messages } = createCollectingListener();
    const value = variable('v', `<xsl:value-of select="doc('${uri}')"/>`);
    const declarations = `${external}<xsl:function name="f:read"><xsl:param name="x"/><xsl:sequence select="$x, doc('urn:b')"/></xsl:function>
      ${rootTemplate(value + body)}`;
    const options = withAsyncResolver(createAnyURIResolverOptions('<a>1</a>'));
    const result = await transformAsync(declarations, SOURCE, { ...options, listener });
    return `${result} ${messages.map((message) => message.text).join('')}`;
  };

  it.each([
    ['content', (name: string) => `<xsl:variable name="${name}"><${name}/></xsl:variable>`],
    [
      'content that waits',
      (name: string) => `<xsl:variable name="${name}"><${name}/><xsl:value-of select="doc('urn:a')"/></xsl:variable>`,
    ],
    ['a document it reads', (name: string) => `<xsl:variable name="${name}" select="doc('urn:${name}')"/>`],
  ])('holds nodes in the order of the declarations, whichever is read first, for %s', async (_, declare) => {
    const names = `<xsl:value-of select="($q | $p) ! (document-uri(), name(*))[1]"/>`;
    const body = `<xsl:for-each select="1, 2">${declare('p')}${declare('q')}${when('$q', '')}${names};</xsl:for-each>`;
    const options = createAnyURIResolverOptions('<a>1</a>');
    const sync = transform(rootTemplate(body), SOURCE, options).replaceAll('urn:', '');
    const async = await transformAsync(rootTemplate(body), SOURCE, withAsyncResolver(options));
    expect([sync, async.replaceAll('urn:', '')]).toEqual(['p q;p q;', 'p q;p q;']);
  });

  it.each([
    ['called', (json: string) => `parse-json(${json})`],
    ['named', (json: string) => `$named(${json})`],
    [
      'looked up',
      (json: string) => `function-lookup(QName('http://www.w3.org/2005/xpath-functions', 'parse-json'), 2)(${json})`,
    ],
    ['evaluated', (json: string) => `parse-json(${json})`],
  ])(
    'is evaluated where it is declared in an async run when a fallback function of parse-json, %s, may need the document it reads',
    async (kind, call) => {
      const external = `<xsl:function name="f:fallback" visibility="public"><xsl:param name="x"/><xsl:sequence select="string(doc('urn:a'))"/></xsl:function>${kind === 'named' ? '<xsl:variable name="named" select="parse-json#2"/>' : ''}`;
      const json = call(String.raw`'&quot;\uD800&quot;', map { 'fallback': f:fallback#1 }`);
      const reading =
        kind === 'evaluated'
          ? `<xsl:evaluate xpath="'${json.replaceAll("'", "''")}'"/>`
          : `<xsl:value-of select="${json}"/>`;
      expect(await outcomeOfAsync(MARK + reading + read('v'), { external })).toBe('11v v-');
    }
  );

  it('is evaluated where it is declared in an async run when code that never waits may need the document it reads', async () => {
    const body = `${MARK}<xsl:element name="{substring('ab', 1, count(f:read(())))}">${read('v')}</xsl:element>`;
    expect(await outcomeOfAsync(body, { uri: 'urn:b' })).toBe('<a>1v</a> v-');
  });

  it('is evaluated where it is declared in an async run when a key may need the document it reads', async () => {
    const external = `<xsl:key name="k" match="x"><xsl:call-template name="t"/></xsl:key><xsl:template name="t" as="item()"><xsl:sequence select="string(doc('urn:' || 'a'))"/></xsl:template>`;
    const body = `${MARK}<xsl:value-of select="count(key('k', '1'))"/>${read('v')}`;
    expect(await outcomeOfAsync(body, { external })).toMatch(/1v v-$/);
  });
});

describe('content that only selects a value (XSLT §5.7)', () => {
  /** `f:size`, whose variable is followed by a choice, as its value is needed in several forms. */
  const sizeFunction = `<xsl:function name="f:size" as="xs:string?">
      <xsl:param name="n"/>
      <xsl:variable name="half" select="$n div 2"/>
      <xsl:choose>
        <xsl:when test="$half gt 10"><xsl:sequence select="'large'"/></xsl:when>
        <xsl:when test="$half gt 1">
          <xsl:variable name="name" select="'medi'"/>
          <xsl:sequence select="$name || 'um'"/>
        </xsl:when>
        <xsl:otherwise><xsl:if test="$half gt 0"><xsl:sequence select="'small'"/></xsl:if></xsl:otherwise>
      </xsl:choose>
    </xsl:function>`;

  it('gives the value of the chosen branch, which may declare variables of its own', () => {
    const body = `<xsl:value-of select="(40, 4, 1, 0) ! (f:size(.), '-')[1]"/>`;
    expect(transform(sizeFunction + rootTemplate(body))).toBe('large medium small -');
  });

  it('gives its truth, its count and its string where a call needs only that', () => {
    const body = `<xsl:value-of select="if (f:size(4)) then count(f:size(0)) else 'none', string-length(f:size(1))"/>`;
    expect(transform(sizeFunction + rootTemplate(body))).toBe('0 5');
  });

  it('writes the nodes a branch makes, for a function with no declared type', () => {
    const declarations = `<xsl:function name="f:made"><xsl:param name="n"/><xsl:if test="$n"><xsl:sequence select="f:e()"/></xsl:if></xsl:function>
      <xsl:function name="f:e"><e/><e/></xsl:function>
      ${rootTemplate('<r><xsl:sequence select="f:made(true()), f:made(false())"/><xsl:sequence select="f:made(true())"/></r>')}`;
    expect(transform(declarations)).toBe('<r><e/><e/><e/><e/></r>');
  });

  it('compiles and runs a function whose untaken branch starts a cycle of thousands of calls', () => {
    const FUNCTION_COUNT = 2000;
    const functions = Array.from({ length: FUNCTION_COUNT }, (_, index) => {
      const next = `<xsl:sequence select="f:g${(index + 1) % FUNCTION_COUNT}($n)"/>`;
      return `<xsl:function name="f:g${index}"><xsl:param name="n"/><xsl:if test="$n">${next}</xsl:if></xsl:function>`;
    });
    expect(transform(functions.join('') + rootTemplate('<r><xsl:sequence select="f:g0(false())"/></r>'))).toBe('<r/>');
  });

  it('is checked against the declared type where no branch is taken', () => {
    const declarations = `<xsl:function name="f:none" as="xs:integer"><xsl:if test="false()"><xsl:sequence select="1"/></xsl:if></xsl:function>`;
    expect(codeOf(() => transform(declarations + rootTemplate('<xsl:value-of select="f:none()"/>')))).toBe('XTTE0780');
  });

  it('locates an error at the instruction that raises it', () => {
    const declarations = `<xsl:function name="f:fail">
        <xsl:param name="n"/>
        <xsl:variable name="v" select="if ($n = 1) then error() else 2"/>
        <xsl:choose>
          <xsl:when test="if ($n = 2) then error() else $v = 3"/>
          <xsl:otherwise><xsl:sequence select="error()"/></xsl:otherwise>
        </xsl:choose>
      </xsl:function>`;
    const lines = [1, 2, 3].map((n) => {
      const template = rootTemplate(`<xsl:sequence select="f:fail(${n})"/>`);
      return errorOf(() => transform(declarations + template))?.location?.line;
    });
    expect(lines).toEqual(
      ['<xsl:variable', '<xsl:when', '<xsl:otherwise'].map((element) => lineOf(declarations, element))
    );
  });

  it('writes temporary output in the variables before the value (XSLT §25.2)', () => {
    const body = `<xsl:variable name="v" as="item()*">
        <xsl:variable name="w"><xsl:result-document href="a.xml"/></xsl:variable>
        <xsl:sequence select="$w"/>
      </xsl:variable><xsl:sequence select="$v"/>`;
    expect(codeOf(() => transform(rootTemplate(body)))).toBe('XTDE1480');
  });

  it('awaits a test, a branch or a variable that may give a promise', async () => {
    const declarations = rootTemplate(`<xsl:variable name="tested" as="item()*">
        <xsl:choose><xsl:when test="w:wait(true())"><xsl:sequence select="1"/></xsl:when></xsl:choose>
      </xsl:variable>
      <xsl:variable name="selected" as="item()*">
        <xsl:if test="true()"><xsl:sequence select="w:wait(2)"/></xsl:if>
      </xsl:variable>
      <xsl:variable name="bound" as="item()*">
        <xsl:variable name="three" select="w:wait(3)"/><xsl:sequence select="$three"/>
      </xsl:variable>
      <xsl:value-of select="$tested, $selected, $bound"/>`);
    expect(await transformWithPromises(declarations)).toBe('1 2 3');
  });

  it('raises an error of content that may give a promise, with its location', async () => {
    const declarations = rootTemplate(`<xsl:variable name="v" as="item()*">
        <xsl:value-of select="error()"/><xsl:sequence select="w:wait(1)"/>
      </xsl:variable><xsl:value-of select="$v"/>`);
    const line = lineOf(PAUSE_DECLARATIONS + declarations, '<xsl:value-of select="error()"');
    await expect(transformWithPromises(declarations)).rejects.toMatchObject({ location: { line } });
  });
});
