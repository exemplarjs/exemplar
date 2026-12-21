import { END_OF_LINE } from '@test/helpers/patterns';
import { codeOf, compileCodeOf, parse, transform, transformModules } from '@test/helpers/transform';
import { describe, expect, it } from 'vitest';
import { XsltCompiler, type XsltPackage } from '@/index';

/** A template rule for `x` that writes its name, then the content given. */
function rule(name: string, attributes = '', content = ''): string {
  return `<xsl:template match="x" ${attributes}>${name} ${content}</xsl:template>`;
}

const APPLY_TO_X = '<xsl:template match="/"><xsl:apply-templates select="//x"/></xsl:template>';

/** What the rules give for the one `x` of a document. */
function resultOf(rules: string): string {
  return transform(APPLY_TO_X + rules, '<doc><x/></doc>').trim();
}

/** The import tree of XSLT §3.11's example, each module with those it imports, and the modules by ascending precedence. */
const IMPORTS: Readonly<Record<string, readonly string[]>> = { A: ['B', 'C'], B: ['D'], C: ['E'], D: [], E: [] };
const MODULES_BY_PRECEDENCE = ['D', 'B', 'E', 'C', 'A'];

const PRIORITIES = [undefined, '-1', '-0.5', '0', '0.5', '1'];

interface ImportTreeRule {
  readonly name: string;
  readonly module: string;
  readonly priority: string | undefined;
}

/** Two rules for `x` of each priority in each module of the tree. */
const RULES: readonly ImportTreeRule[] = Object.keys(IMPORTS).flatMap((module) =>
  PRIORITIES.flatMap((priority) =>
    [1, 2].map((order) => ({ name: `${module}:${priority ?? 'default'}:${order}`, module, priority }))
  )
);

/** The rules from the one chosen to the last: by import precedence, then priority, then the last written. */
function rankRules(rules: readonly ImportTreeRule[]): ImportTreeRule[] {
  const priorityOf = ({ priority }: ImportTreeRule): number => Number(priority ?? 0);
  return rules.toSorted(
    (first, second) =>
      MODULES_BY_PRECEDENCE.indexOf(second.module) - MODULES_BY_PRECEDENCE.indexOf(first.module) ||
      priorityOf(second) - priorityOf(first) ||
      rules.indexOf(second) - rules.indexOf(first)
  );
}

/**
 * What the import tree gives for `x` with each of some sets of the rules, each set in a mode of its own and each
 * rule writing the content given after its name.
 */
function resultsOfRuleSets(sets: readonly (readonly ImportTreeRule[])[], content = ''): string[] {
  const applyInEach = sets.map((_, index) => `<xsl:apply-templates select="//x" mode="m${index}"/>${END_OF_LINE}`);
  const modules = Object.entries(IMPORTS).map(([module, imports]) => {
    const own = sets.flatMap((rules, index) =>
      rules
        .filter((each) => each.module === module)
        .map(({ name, priority }) => {
          const priorityAttribute = priority === undefined ? '' : `priority="${priority}"`;
          return rule(name, `mode="m${index}" ${priorityAttribute}`, content);
        })
    );
    const imported = imports.map((href) => `<xsl:import href="${href}"/>`);
    const apply = module === 'A' ? `<xsl:template match="/">${applyInEach.join('')}</xsl:template>` : '';
    return [module, [...imported, ...own, apply].join('')] as const;
  });
  const lines = transformModules('A', Object.fromEntries(modules), '<doc><x/></doc>').split('\n');
  return lines.slice(0, sets.length).map((line) => line.trim());
}

/** What the import tree gives for `x` with some of the rules, each of which writes the content given after its name. */
function resultOfRuleSet(rules: readonly ImportTreeRule[], content = ''): string {
  return resultsOfRuleSets([rules], content)[0] as string;
}

describe('of the template rules that match (XSLT §6.4)', () => {
  const pairs = RULES.flatMap((first, index) => RULES.slice(index + 1).map((second) => [first, second]));

  it('the one of higher import precedence, then priority, then written last is chosen, of any two', () => {
    const results = resultsOfRuleSets(pairs);
    const wrong = pairs.filter((pair, index) => results[index] !== rankRules(pair)[0]?.name);
    expect(wrong).toEqual([]);
  });

  it('xsl:next-match goes through them all in that order', () => {
    const expected = rankRules(RULES).map(({ name }) => name);
    expect(resultOfRuleSet(RULES, '<xsl:next-match/>').split(' ')).toEqual(expected);
  });

  it.each([
    ['A', ['A', 'C', 'E']],
    ['B', ['B', 'D']],
    ['C', ['C', 'E']],
    ['D', ['D']],
    ['E', ['E']],
  ])('xsl:apply-imports goes on only to those its module imports, from module %s', (from, modules) => {
    const precedence = MODULES_BY_PRECEDENCE.indexOf(from);
    const rules = RULES.filter(({ module }) => MODULES_BY_PRECEDENCE.indexOf(module) <= precedence);
    const expected = modules.map((module) => rankRules(rules.filter((each) => each.module === module))[0]?.name);
    expect(resultOfRuleSet(rules, '<xsl:apply-imports/>').split(' ')).toEqual(expected);
  });

  it('a built-in rule is the last of all', () => {
    const last =
      '<xsl:template match="x" priority="-1000000"><xsl:text>lowest </xsl:text><xsl:next-match/></xsl:template>';
    expect(transform(last, '<x>built-in</x>')).toBe('lowest built-in');
  });

  it('a rule of another mode is no rival', () => {
    expect(resultOf(rule('own') + rule('other', 'mode="m" priority="9"'))).toBe('own');
  });

  it.each(['#all', '#unnamed', '#default', 'm #unnamed', '#default m'])('a rule of the modes %s is one', (modes) => {
    expect(resultOf(rule('other', `mode="${modes}"`) + rule('own'))).toBe('own');
    expect(resultOf(rule('own') + rule('other', `mode="${modes}"`))).toBe('other');
  });
});

describe('included modules', () => {
  const included = rule('included', '', '<xsl:next-match/>');

  it('have the precedence of the module that includes them, their declarations in place of xsl:include', () => {
    const including = `${APPLY_TO_X}${rule('before', '', '<xsl:next-match/>')}<xsl:include href="m"/>`;
    expect(transformModules('top', { top: including, m: included }, '<doc><x/></doc>').trim()).toBe('included before');
    const after = `${including}${rule('after', '', '<xsl:next-match/>')}`;
    expect(transformModules('top', { top: after, m: included }, '<doc><x/></doc>').trim()).toBe(
      'after included before'
    );
  });

  it('import modules of a lower precedence than that of the module that includes them', () => {
    const modules = {
      top: `${APPLY_TO_X}${rule('top', 'priority="-1"', '<xsl:next-match/>')}<xsl:include href="m"/>`,
      m: `<xsl:import href="n"/>${rule('included', 'priority="-2"', '<xsl:next-match/>')}`,
      n: rule('imported', 'priority="9"', '<xsl:next-match/>'),
    };
    expect(transformModules('top', modules, '<doc><x/></doc>').trim()).toBe('top included imported');
  });

  it('that are imported by two modules have a precedence for each', () => {
    const modules = {
      top: `<xsl:import href="m"/><xsl:import href="n"/>${APPLY_TO_X}`,
      m: `<xsl:import href="shared"/>${rule('m', '', '<xsl:next-match/>')}`,
      n: `<xsl:import href="shared"/>${rule('n', '', '<xsl:next-match/>')}`,
      shared: rule('shared', '', '<xsl:next-match/>'),
    };
    expect(transformModules('top', modules, '<doc><x/></doc>').trim()).toBe('n shared m shared');
  });
});

describe('the priority attribute', () => {
  it.each([
    ['-1', -1],
    ['+1', 1],
    ['.5', 0.5],
    ['5.', 5],
    ['0.50', 0.5],
    [' 1 ', 1],
    ['0.1', 0.1],
    ['-0', 0],
  ])('%j is %d', (priority, value) => {
    const own = rule('own', `priority="${priority}"`);
    const rival = rule('rival', `priority="${value}"`);
    expect(resultOf(rival + own)).toBe('own');
    expect(resultOf(own + rival)).toBe('rival');
    expect(resultOf(own + rule('lower', `priority="${value - 1}"`))).toBe('own');
    expect(resultOf(rule('higher', `priority="${value + 1}"`) + own)).toBe('higher');
  });

  it.each(['', 'high', '1e0', 'INF', 'NaN', '1,5', '{1}', '- 1'])('%j raises XTSE0530', (priority) => {
    expect(compileCodeOf(rule('own', `priority="${priority}"`))).toBe('XTSE0530');
  });

  it('raises XTSE0500 on a template that has no match', () => {
    expect(compileCodeOf('<xsl:template name="t" priority="1"/>')).toBe('XTSE0500');
  });

  it('is that of every alternative of the pattern, which is then one rule', () => {
    const unionRuleDeclarations = (attributes: string): string =>
      `<xsl:template match="x | *" ${attributes}>own <xsl:next-match/></xsl:template>${rule('lower', 'priority="-9"')}`;
    expect(resultOf(unionRuleDeclarations('priority="1"'))).toBe('own lower');
    expect(resultOf(unionRuleDeclarations(''))).toBe('own own lower');
  });
});

describe('where more than one rule is left', () => {
  const FAIL_ON_MULTIPLE_MATCH = '<xsl:mode on-multiple-match="fail"/>';
  const twoRules = (first: string, second: string): string => rule('first', first) + rule('second', second);

  it.each(['', '<xsl:mode/>', '<xsl:mode on-multiple-match="use-last"/>'])('the last is chosen with %j', (mode) => {
    expect(resultOf(mode + twoRules('', ''))).toBe('second');
  });

  it('the mode may make it the error XTDE0540', () => {
    expect(codeOf(() => resultOf(FAIL_ON_MULTIPLE_MATCH + twoRules('', '')))).toBe('XTDE0540');
    expect(codeOf(() => resultOf(FAIL_ON_MULTIPLE_MATCH + twoRules('priority="0"', '')))).toBe('XTDE0540');
  });

  it('is no error when priority or precedence decides', () => {
    expect(resultOf(FAIL_ON_MULTIPLE_MATCH + twoRules('priority="1"', ''))).toBe('first');
    const modules = {
      top: `<xsl:import href="m"/>${FAIL_ON_MULTIPLE_MATCH}${APPLY_TO_X}${rule('top')}`,
      m: rule('imported'),
    };
    expect(transformModules('top', modules, '<doc><x/></doc>').trim()).toBe('top');
  });

  it('is no error for rules of which only a lower rank is shared', () => {
    expect(resultOf(FAIL_ON_MULTIPLE_MATCH + twoRules('', '') + rule('best', 'priority="1"'))).toBe('best');
  });

  it.each([
    ['* except y', '*'],
    ['x intersect *', 'x'],
    ['element(x)', 'x'],
    ['element(x, xs:untyped)', 'element(x, xs:anyType)'],
    ['element(*, xs:untyped)', 'x'],
    ['doc/x', 'x[true()]'],
  ])('%s and %s, of one default priority, are such rules', (first, second) => {
    const rules = [first, second].map((match) => `<xsl:template match="${match}">${match}</xsl:template>`).join('');
    expect(codeOf(() => transform(`${FAIL_ON_MULTIPLE_MATCH}${APPLY_TO_X}${rules}`, '<doc><x/></doc>'))).toBe(
      'XTDE0540'
    );
  });

  it('rules that do nothing are such rules too', () => {
    const empty = '<xsl:template match="x"/>';
    expect(codeOf(() => resultOf(FAIL_ON_MULTIPLE_MATCH + empty + empty))).toBe('XTDE0540');
  });

  it('the alternatives of one rule are not', () => {
    const rules = '<xsl:template match="x | *[true()] | doc/x">own</xsl:template>';
    expect(resultOf(FAIL_ON_MULTIPLE_MATCH + rules)).toBe('own');
  });

  it('the error can be caught around xsl:apply-templates', () => {
    const caught = `<xsl:template match="/"><xsl:try><xsl:apply-templates select="//x"/><xsl:catch errors="*:XTDE0540">caught</xsl:catch></xsl:try></xsl:template>`;
    expect(transform(FAIL_ON_MULTIPLE_MATCH + caught + twoRules('', ''), '<doc><x/></doc>')).toBe('caught');
  });
});

describe('a rule that overrides those of a package', () => {
  const xslPackage = (name: string, declarations: string): string =>
    `<xsl:package name="${name}" package-version="1.0" version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">${declarations}</xsl:package>`;
  const base: XsltPackage = new XsltCompiler().compilePackage(
    xslPackage(
      'urn:base',
      `<xsl:mode name="m" visibility="public"/>${rule('base:9', 'mode="m" priority="9"')}${rule('base', 'mode="m"', '<xsl:next-match/>')}`
    )
  );
  const resultOfOverrides = (rules: string): string => {
    const top = `<xsl:output method="text"/><xsl:mode/><xsl:use-package name="urn:base"><xsl:override>${rules}</xsl:override></xsl:use-package>
      <xsl:template match="/"><xsl:apply-templates select="//x" mode="m"/></xsl:template>`;
    return new XsltCompiler({ packages: [base] })
      .compile(xslPackage('urn:top', top))
      .transform(parse('<doc><x/></doc>'))
      .trim();
  };

  it('has a higher precedence than they have, whatever the priorities', () => {
    expect(resultOfOverrides(rule('override', 'mode="m" priority="-9"'))).toBe('override');
  });

  it('is ranked among the overrides by priority, then from the last, before those of the package', () => {
    const nextMatchInstruction = '<xsl:next-match/>';
    const rules =
      rule('first', 'mode="m"', nextMatchInstruction) +
      rule('lowest', 'mode="m" priority="-1"', nextMatchInstruction) +
      rule('last', 'mode="m"', nextMatchInstruction);
    expect(resultOfOverrides(rules)).toBe('last first lowest base:9');
  });
});

describe('rules of keys, modes, xsl:next-match and positions together', () => {
  it('choose the rule for each node', () => {
    const declarations = `<xsl:key name="by-id" match="item" use="@id"/>
      <xsl:template match="/"><xsl:apply-templates select="key('by-id', 'b')" mode="m"/><xsl:apply-templates select="//item[1]"/></xsl:template>
      <xsl:template match="item" mode="m">[<xsl:value-of select="."/>]</xsl:template>
      <xsl:template match="item[1]" priority="2">first:<xsl:next-match/></xsl:template>
      <xsl:template match="item">item(<xsl:value-of select="."/>)</xsl:template>`;
    expect(transform(declarations, '<l><item id="a">A</item><item id="b">B</item></l>')).toBe('[B]first:item(A)');
  });
});
