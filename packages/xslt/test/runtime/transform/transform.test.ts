import { afterEach, describe, expect, it, vi } from 'vitest';
import type { XdmNode } from '@exemplarjs/xdm';
import { SingletonSequence } from '@exemplarjs/xdm/internal';
import { InvalidArgumentError } from '@exemplarjs/xml';
import { XPathException } from '@exemplarjs/xpath';
import { type Expression, type ResourcePool } from '@exemplarjs/xpath/internal';
import { type TransformOptions, XsltCompiler, type XsltException } from '@/index';
import type { SpaceRule } from '@/runtime/documents/strip-space';
import type { Output } from '@/runtime/output/output';
import { Mode } from '@/runtime/templates/modes';
import type { GlobalVariable } from '@/runtime/transform/global-variables';
import { forEachTickedIndex, Transform, type TransformSettings } from '@/runtime/transform/transform';
import {
  codeOf,
  codeOfAsync,
  createCollectingListener,
  documentElement,
  parse,
  MORE_THAN_TICKS_PER_CLOCK_READ,
  transform,
  transformAsync,
} from '../../helpers/transform.ts';

/** A global variable whose evaluation raises FORG0001. */
const FAILING_VARIABLE = `<xsl:variable name="v" select="xs:integer('x')"/>`;

describe('a global variable whose evaluation fails (XSLT §5.5.4, §9.11)', () => {
  const READ_IN_PATTERN = `${FAILING_VARIABLE}<xsl:template match="a[$v = 1]">A</xsl:template><xsl:template match="a"><plain/></xsl:template>
    <xsl:template match="/"><r><xsl:apply-templates select="//a"/></r></xsl:template>`;
  const READ_TWICE = `${FAILING_VARIABLE}<xsl:template match="/"><xsl:message select="$v"/><r><xsl:value-of select="$v"/></r></xsl:template>`;

  it('makes each item a pattern reading it is matched against not match', async () => {
    expect(transform(READ_IN_PATTERN, '<d><a/><a/></d>')).toBe('<r><plain/><plain/></r>');
    expect(await transformAsync(READ_IN_PATTERN, '<d><a/><a/></d>')).toBe('<r><plain/><plain/></r>');
  });

  it('raises its own error each time it is read, not a circularity', async () => {
    expect(codeOf(() => transform(READ_TWICE))).toBe('FORG0001');
    expect(await codeOfAsync(() => transformAsync(READ_TWICE))).toBe('FORG0001');
  });

  it('still raises XTDE0640 for one that depends on its own value', () => {
    const circular = `<xsl:variable name="c" select="f:c()"/><xsl:function name="f:c"><xsl:sequence select="$c"/></xsl:function>
      <xsl:template match="/"><xsl:value-of select="$c"/></xsl:template>`;
    expect(codeOf(() => transform(circular))).toBe('XTDE0640');
  });
});

/** Output that is a final result, where an async run may let the event loop run. */
const FINAL_OUTPUT = { mayYield: true } as Output;

/** A transform of no stylesheet, with the settings given over the defaults: no globals, no stripping, a silent listener. */
function createTransform(settings: Partial<TransformSettings> = {}): Transform {
  const mode = new Mode('#unnamed');
  return new Transform({
    baseOutputURI: undefined,
    spaceRules: [],
    tracksOutputState: false,
    globals: [],
    parameters: new Map(),
    converters: {},
    globalContextItem: undefined,
    mode,
    unnamedMode: mode,
    resources: {} as ResourcePool,
    externalFunctions: new Map(),
    isAsync: false,
    yieldInterval: 0,
    listener: {},
    temporal: undefined,
    ...settings,
  });
}

/** A global variable of a name with the properties given over the defaults: a variable, not a parameter. */
function globalVariable(name: string, properties: Partial<GlobalVariable> = {}): GlobalVariable {
  return {
    name,
    index: 0,
    isParameter: false,
    isStatic: false,
    isRequired: false,
    isInLibrary: false,
    isReplaced: false,
    type: undefined,
    select: {} as Expression,
    location: undefined,
    frameSize: 0,
    ...properties,
  };
}

describe('stylesheet parameters (XSLT §9.5)', () => {
  /** The result of some declarations run with the stylesheet parameters given. */
  const runWith = (declarations: string, parameters: NonNullable<TransformOptions['parameters']>): string =>
    transform(`<xsl:output method="text"/>${declarations}`, '<doc/>', { parameters });

  it('take a supplied value converted to their type, or as it is without one', () => {
    const declarations = `<xsl:param name="p" as="xs:double"/><xsl:param name="q"/>
      <xsl:template match="/"><xsl:value-of select="$p instance of xs:double, $q"/></xsl:template>`;
    expect(runWith(declarations, { p: 4, q: 'given' })).toBe('true given');
  });

  it('raise XTTE0590 for a supplied value their type cannot take', () => {
    const declarations = `<xsl:param name="p" as="xs:integer"/><xsl:template match="/"><xsl:value-of select="$p"/></xsl:template>`;
    expect(codeOf(() => runWith(declarations, { p: 'x' }))).toBe('XTTE0590');
  });

  it('are the only global variables a supplied value sets', () => {
    const declarations = `<xsl:variable name="p" select="'declared'"/><xsl:template match="/"><xsl:value-of select="$p"/></xsl:template>`;
    expect(runWith(declarations, { p: 'supplied' })).toBe('declared');
  });

  it('raise XTDE0050 for a required one read before the run checks it', () => {
    const required = globalVariable('Q{}p', { isParameter: true, isRequired: true });
    expect(codeOf(() => createTransform({ globals: [required] }).globalValue(0))).toBe('XTDE0050');
  });
});

describe('a global variable whose evaluation throws (XSLT §9.5)', () => {
  it('raises what was thrown as it is, even no error object, and raises it again when read again', () => {
    const evaluate = (): never => {
      // eslint-disable-next-line typescript/only-throw-error -- a value that is no error object, as foreign code may throw
      throw 'thrown';
    };
    const select = { isAsync: false, evaluate } as unknown as Expression;
    const run = createTransform({ globals: [globalVariable('Q{}g', { select })] });
    expect(() => run.globalValue(0)).toThrow('thrown');
    expect(() => run.globalValue(0)).toThrow('thrown');
  });
});

describe('the context item of global variables (XSLT §9.5)', () => {
  it('is the global context item, in its tree stripped by the stylesheet', () => {
    const declarations = `<xsl:output method="text"/><xsl:strip-space elements="*"/>
      <xsl:variable name="g" select="count(/*/node())"/><xsl:template match="/"><xsl:value-of select="$g, $g"/></xsl:template>`;
    expect(transform(declarations, '<doc> <a/> </doc>')).toBe('1 1');
  });

  it('is absent for a variable of a library package', () => {
    const library = new XsltCompiler().compilePackage(`<xsl:package name="urn:lib" package-version="1" version="3.0"
      xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:p="urn:p">
      <xsl:variable name="p:name" select="name(*)" visibility="public"/></xsl:package>`);
    const top = `<xsl:package name="urn:top" version="3.0" declared-modes="no" xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:p="urn:p">
      <xsl:use-package name="urn:lib"/><xsl:output method="text"/>
      <xsl:template match="/"><xsl:value-of select="$p:name"/></xsl:template></xsl:package>`;
    const executable = new XsltCompiler({ packages: [library] }).compile(top);
    expect(codeOf(() => executable.transform(parse('<doc/>')))).toBe('XPDY0002');
  });

  it('is absent when it is a node stripping removes', () => {
    const declarations = `<xsl:output method="text"/><xsl:strip-space elements="*"/>
      <xsl:variable name="g" select="exists(.)"/><xsl:template match="/"><xsl:value-of select="$g"/></xsl:template>`;
    const space = documentElement('<doc> <a/> </doc>').children()[0] as XdmNode;
    expect(codeOf(() => transform(declarations, '<doc/>', { globalContextItem: space }))).toBe('XPDY0002');
  });
});

describe('the run’s current date and time (F&O §15.3)', () => {
  it('stay the same throughout the run, with the implicit timezone their own', () => {
    const declarations = `<xsl:output method="text"/><xsl:variable name="g" select="current-dateTime()"/>
      <xsl:template match="/"><xsl:value-of select="current-dateTime() eq $g, implicit-timezone() eq timezone-from-dateTime($g)"/></xsl:template>`;
    expect(transform(declarations)).toBe('true true');
  });

  it('are those the run is given', () => {
    const currentDateTime = new Date('2024-02-29T12:00:00Z');
    const run = createTransform({ temporal: { currentDateTime, implicitTimezone: '+01:00' } });
    expect([run.currentDateTime, run.implicitTimezone]).toEqual([currentDateTime, 60]);
  });

  it("are the clock's when the run is given none", () => {
    const before = Date.now();
    const run = createTransform({ temporal: {} });
    expect(run.currentDateTime.getTime()).toBeGreaterThanOrEqual(before);
    expect(run.currentDateTime.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('raise InvalidArgumentError for an invalid date when the run starts', () => {
    expect(() => createTransform({ temporal: { currentDateTime: new Date('junk') } })).toThrow(InvalidArgumentError);
  });
});

describe('Transform.tick', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('never reads the clock in a run that never yields, counting its ticks from the start again', () => {
    // Starts with the short count of a run that yields, so the run soon reaches the end of its ticks.
    const run = createTransform({ yieldInterval: 1 });
    Object.assign(run.settings, { yieldInterval: 0 });
    const now = vi.spyOn(performance, 'now');
    for (let tick = 0; tick < MORE_THAN_TICKS_PER_CLOCK_READ; tick++) expect(run.tick(FINAL_OUTPUT)).toBeUndefined();
    expect(now).not.toHaveBeenCalled();
  });

  it('yields once the yield interval has passed, by setImmediate where there is one', async () => {
    const immediate = vi.fn((resolve: () => void) => resolve());
    vi.stubGlobal('setImmediate', immediate);
    const run = createTransform({ yieldInterval: Number.MIN_VALUE });
    let pendingYield: Promise<void> | undefined;
    while (pendingYield === undefined) pendingYield = run.tick(FINAL_OUTPUT);
    await pendingYield;
    expect(immediate).toHaveBeenCalledOnce();
  });

  it('yields by a message where there is no setImmediate, not by the scheduler, which runs it before queued tasks', async () => {
    const yielded = vi.fn(() => Promise.resolve());
    vi.stubGlobal('setImmediate', undefined);
    vi.stubGlobal('scheduler', { yield: yielded });
    const run = createTransform({ yieldInterval: Number.MIN_VALUE });
    let pendingYield: Promise<void> | undefined;
    while (pendingYield === undefined) pendingYield = run.tick(FINAL_OUTPUT);
    await expect(pendingYield).resolves.toBeUndefined();
    expect(yielded).not.toHaveBeenCalled();
  });

  it('does not yield for output that is not a final result', () => {
    const run = createTransform({ yieldInterval: Number.MIN_VALUE });
    const temporary = { mayYield: false } as Output;
    for (let tick = 0; tick < MORE_THAN_TICKS_PER_CLOCK_READ; tick++) expect(run.tick(temporary)).toBeUndefined();
  });
});

describe('forEachTickedIndex', () => {
  it('awaits an async step, and yields to the event loop when the yield interval has passed', async () => {
    const run = createTransform({ yieldInterval: Number.MIN_VALUE });
    const visited: number[] = [];
    const step = (index: number) => {
      visited.push(index);
      return index === 1 ? Promise.resolve() : undefined;
    };
    await forEachTickedIndex(MORE_THAN_TICKS_PER_CLOCK_READ, FINAL_OUTPUT, run, step);
    expect(visited).toEqual(Array.from({ length: MORE_THAN_TICKS_PER_CLOCK_READ }, (_, index) => index));
  });
});

describe('warnings of a run (XSLT §2.14)', () => {
  it('are given once for each distinct text, and passed on from another run once too', () => {
    const { listener, warnings } = createCollectingListener();
    const run = createTransform({ listener });
    run.warn('W1', 'one');
    run.warn('W1', 'one');
    const passed = {
      code: 'W2',
      description: 'two',
      location: undefined,
      attribute: undefined,
      cause: undefined,
    } as XsltException;
    run.passOnWarning(passed);
    run.passOnWarning(passed);
    expect(warnings.map((warning) => warning.code)).toEqual(['W1', 'W2']);
  });

  it('are not made when no warning listener is set', () => {
    const run = createTransform();
    expect(run.hasWarningListener).toBe(false);
    run.warn('W1', 'one');
    expect(
      run.recoverFrom(
        new XPathException('FORG0001', 'bad'),
        { location: undefined, attribute: undefined, outcome: 'x' },
        'fallback'
      )
    ).toBe('fallback');
  });
});

describe('Transform.recoverFrom (XSLT §2.14)', () => {
  it('gives the fallback for a recoverable error, warning once for each location and code', () => {
    const { listener, warnings } = createCollectingListener();
    const run = createTransform({ listener });
    const recovery = { location: undefined, attribute: 'match', outcome: 'the pattern does not match' };
    expect(run.recoverFrom(new XPathException('FORG0001', 'bad'), recovery, false)).toBe(false);
    expect(run.recoverFrom(new XPathException('FORG0001', 'bad'), recovery, false)).toBe(false);
    expect(warnings.map((warning) => warning.code)).toEqual(['FORG0001']);
  });

  it('raises any other error again', () => {
    const failure = new TypeError('not recoverable');
    expect(() =>
      createTransform().recoverFrom(failure, { location: undefined, attribute: undefined, outcome: '' }, 0)
    ).toThrow(failure);
  });
});

describe('Transform.computeOncePerTree', () => {
  const tree = parse('<doc/>').tree;
  /** What raises the error for a computation that asks for itself. */
  const failCycle = (): never => {
    throw new Error('cycle');
  };

  it('computes a value once for each tree and key', () => {
    const run = createTransform();
    const key = {};
    let calls = 0;
    const compute = () => ++calls;
    expect(run.computeOncePerTree(key, tree, compute, failCycle)).toBe(1);
    expect(run.computeOncePerTree(key, tree, compute, failCycle)).toBe(1);
  });

  it('raises the cycle error for a computation that asks for itself', () => {
    const run = createTransform();
    const key = {};
    const compute = (): number => run.computeOncePerTree(key, tree, compute, failCycle);
    expect(() => run.computeOncePerTree(key, tree, compute, failCycle)).toThrow('cycle');
  });

  it('computes again after a computation fails', () => {
    const run = createTransform();
    const key = {};
    let calls = 0;
    const compute = (): number => {
      calls++;
      if (calls === 1) throw new Error('failed');
      return calls;
    };
    expect(() => run.computeOncePerTree(key, tree, compute, failCycle)).toThrow('failed');
    expect(run.computeOncePerTree(key, tree, compute, failCycle)).toBe(2);
  });
});

describe('Transform.strippedSelection (XSLT §4.4.2)', () => {
  it('gives items as they are when no rule strips, and nodes in their stripped tree when one does', () => {
    const items = new SingletonSequence(parse('<doc> <a/> </doc>'));
    expect(createTransform().strippedSelection(items)).toBe(items);
    const stripsAll: SpaceRule = {
      strips: true,
      namespaceURI: undefined,
      localName: undefined,
      precedence: 0,
      priority: 0,
    };
    const [stripped] = createTransform({ spaceRules: [stripsAll] })
      .strippedSelection(items)
      .toArray();
    expect((stripped as XdmNode).children()[0]?.children()).toHaveLength(1);
  });
});
