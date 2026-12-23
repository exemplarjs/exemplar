import { describe, expect, it } from 'vitest';
import type { ParameterValue } from '@exemplarjs/xpath/internal';
import {
  applyOutputChanges,
  buildsTree,
  type CharacterMap,
  type OutputFormat,
  setOutputParameter,
  usesSequenceOutput,
  withCharacterMap,
  XHTML_AS_XML,
} from '@/runtime/output/output-format';

/** An output definition with parameters, those given as text read as attributes write them. */
function formatOf(parameters: Record<string, ParameterValue>): OutputFormat {
  const format = new Map<string, ParameterValue>();
  for (const [name, value] of Object.entries(parameters)) setOutputParameter(format, name, value);
  return format;
}

describe('serialization parameters written as xsl:output attributes (XSLT §26)', () => {
  it.each([
    ['indent', ' yes ', true],
    ['indent', 'true', true],
    ['indent', '0', false],
    ['standalone', ' 1 ', true],
    ['standalone', 'no', false],
    ['encoding', ' UTF-16 ', 'UTF-16'],
    ['method', ' json ', 'json'],
    ['html-version', '4', '4'],
    ['doctype-system', ' a.dtd', ' a.dtd'],
    ['item-separator', ' ', ' '],
    ['item-separator', '#absent', '#absent'],
  ])('%s="%s" gives %j', (name, text, value) => {
    expect(formatOf({ [name]: text }).get(name)).toBe(value);
  });

  it('removes a parameter for a standalone of omit and for a zero-length identifier', () => {
    const output = new Map<string, ParameterValue>([
      ['standalone', true],
      ['doctype-system', 'a.dtd'],
      ['doctype-public', 'a'],
    ]);
    setOutputParameter(output, 'standalone', ' omit ');
    setOutputParameter(output, 'doctype-system', '');
    setOutputParameter(output, 'doctype-public', '');
    expect(output.size).toBe(0);
  });
});

describe('setting a parameter of an output definition (XSLT §26)', () => {
  it('adds element names and character maps to those listed, and replaces any other value', () => {
    const output = new Map<string, ParameterValue>([
      ['cdata-section-elements', ['{}a']],
      ['indent', false],
    ]);
    setOutputParameter(output, 'cdata-section-elements', ['{}b']);
    setOutputParameter(output, 'suppress-indentation', ['{}c']);
    setOutputParameter(output, 'indent', 'yes');
    setOutputParameter(output, 'item-separator', '');
    expect(Object.fromEntries(output)).toEqual({
      'cdata-section-elements': ['{}a', '{}b'],
      indent: true,
      'suppress-indentation': ['{}c'],
      'item-separator': '',
    });
  });

  it('takes one away for no value, element names too', () => {
    const output = new Map<string, ParameterValue>([['cdata-section-elements', ['{}a']]]);
    setOutputParameter(output, 'cdata-section-elements', undefined);
    expect(output.size).toBe(0);
  });
});

describe('serialization parameters given to a run', () => {
  it('leave the output definition as it is when there are none', () => {
    const format = formatOf({ method: 'xml' });
    expect(applyOutputChanges(format, undefined)).toBe(format);
  });

  it('change its parameters, and map characters after its own maps, keeping its XHTML rule', () => {
    const format = formatOf({
      method: 'xhtml',
      indent: 'no',
      'use-character-maps': new Map([
        ['a', 'A'],
        ['b', 'B'],
      ]),
      [XHTML_AS_XML]: true,
    });
    const changes = new Map<string, ParameterValue>([
      ['indent', 'yes'],
      ['method', undefined],
      ['use-character-maps', new Map([['b', 'b2']])],
    ]);
    expect(applyOutputChanges(format, changes)).toEqual(
      new Map<string, ParameterValue>([
        ['indent', true],
        [
          'use-character-maps',
          new Map([
            ['a', 'A'],
            ['b', 'b2'],
          ]),
        ],
        [XHTML_AS_XML, true],
      ])
    );
  });

  it('make an output definition where the stylesheet has none, with no character map when none maps', () => {
    expect(applyOutputChanges(undefined, new Map([['indent', 'yes']]))).toEqual(new Map([['indent', true]]));
  });
});

describe('character maps an output definition uses (XSLT §26.1)', () => {
  /** A map that includes another, both mapping `x`. */
  const maps: ReadonlyMap<string, CharacterMap> = new Map([
    ['Q{}outer', { uses: ['Q{}inner'], characters: new Map([['x', 'outer']]) }],
    [
      'Q{}inner',
      {
        uses: [],
        characters: new Map([
          ['x', 'inner'],
          ['y', 'inner'],
        ]),
      },
    ],
  ]);

  it('map what the maps they include map, the including map last, and pass over a map not found', () => {
    const format = withCharacterMap(formatOf({ 'use-character-maps': ['Q{}outer', 'Q{}missing'] }), maps);
    expect(format?.get('use-character-maps')).toEqual(
      new Map([
        ['x', 'outer'],
        ['y', 'inner'],
      ])
    );
  });

  it('leave a definition that uses none as it is', () => {
    const format = formatOf({ method: 'xml' });
    expect(withCharacterMap(format, maps)).toBe(format);
    expect(withCharacterMap(undefined, maps)).toBeUndefined();
  });
});

describe('whether a result is built into a tree (XSLT §26, build-tree)', () => {
  it.each([
    [undefined, true],
    [{ method: 'xml' }, true],
    [{ method: 'p:mine' }, true],
    [{ method: ' json ' }, false],
    [{ method: 'adaptive' }, false],
    [{ method: 'json', 'build-tree': ' yes ' }, true],
    [{ method: 'xml', 'build-tree': 'no' }, false],
  ])('%j builds a tree: %s', (attributes, builds) => {
    const format = attributes === undefined ? undefined : formatOf(attributes);
    expect(buildsTree(format)).toBe(builds);
    expect(usesSequenceOutput(format)).toBe(!builds);
  });

  it('keeps a result whose items are separated as a sequence, though it builds a tree', () => {
    expect(usesSequenceOutput(formatOf({ 'item-separator': '' }))).toBe(true);
  });
});
