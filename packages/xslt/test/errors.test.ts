import { describe, expect, it } from 'vitest';
import { Axis, XdmError, type XdmNode, XPathErrorCode } from '@exemplarjs/xdm';
import { InvalidArgumentError, type Location } from '@exemplarjs/xml';
import { XPathException } from '@exemplarjs/xpath';
import { sequenceTypeOf, stringResult, SYNCHRONOUS } from '@exemplarjs/xpath/internal';
import {
  type AttributeExpression,
  callListener,
  convertToType,
  createRecoveryWarning,
  describeAt,
  errorAtLocation,
  errorInAttribute,
  errorInExpression,
  failConversion,
  failPostProcessing,
  isCatchableError,
  isDynamicError,
  isRecoverableError,
  isStaticErrorCode,
  parameterFromJS,
  parameterRole,
  PLAIN_WARNING,
  RECOVERED_ERROR,
  runReportingErrors,
  TEXT_CONTENT,
  warningKey,
  XsltException,
} from '@/errors';
import { type LoadedModule, type ModuleReader, StylesheetLoader } from '@/stylesheet/loader';
import { errorOf, rootTemplate, causeStackOverflow, stylesheet } from './helpers/transform.ts';

/** What an error is given as its value. */
const VALUE = stringResult('value');

/** Where an element starts in a module with a system ID. */
const LOCATION = { line: 5, column: 3, offset: 40, systemId: 'urn:s' };

/** Where an element starts in a module with none. */
const LOCATION_WITHOUT_SYSTEM_ID = { line: 2, column: 7, offset: 10 };

/** The errors a step reports to a listener and the one it throws, run by `runReportingErrors`. */
function errorsOf(step: () => unknown): { reported: XsltException[]; thrown: unknown } {
  const reported: XsltException[] = [];
  const thrown = errorOf(() => runReportingErrors({ error: (error) => void reported.push(error) }, step));
  return { reported, thrown };
}

/** Creates a step that throws an error. */
function createThrower(error: unknown): () => never {
  return () => {
    throw error;
  };
}

/** A dynamic error of XPath with no location, raised outside any expression. */
const UNLOCATED = new XPathException('FOER0000', 'failed', undefined, undefined, VALUE);

describe('warningKey', () => {
  it('tells apart warnings at one location by their text', () => {
    expect(warningKey('W', 'one', LOCATION, 'match', PLAIN_WARNING)).not.toBe(
      warningKey('W', 'two', LOCATION, 'match', PLAIN_WARNING)
    );
  });

  it('gives recovered errors at one location with one code one key, whatever their text', () => {
    expect(warningKey('E', 'one', LOCATION, 'match', RECOVERED_ERROR)).toBe(
      warningKey('E', 'two', LOCATION, 'match', RECOVERED_ERROR)
    );
  });

  it('tells apart recovered errors with no location by their text', () => {
    expect(warningKey('E', 'one', undefined, undefined, RECOVERED_ERROR)).not.toBe(
      warningKey('E', 'two', undefined, undefined, RECOVERED_ERROR)
    );
  });
});

describe('the message of an XsltException', () => {
  it('names the location, the module and the character of the attribute value', () => {
    const error = new XsltException('XPST0003', 'bad', LOCATION, 'select', { line: 1, column: 6 });
    expect(error.message).toBe('XPST0003: bad at line 5, column 3 of urn:s, at character 6 of the select attribute');
  });

  it('gives the line and column in a value of several lines', () => {
    const error = new XsltException('XPST0003', 'bad', LOCATION_WITHOUT_SYSTEM_ID, 'select', { line: 2, column: 4 });
    expect(error.message).toBe('XPST0003: bad at line 2, column 7, at line 2, column 4 of the select attribute');
  });

  it('says only the attribute when the location in its value is not known', () => {
    expect(new XsltException('E', 'bad', LOCATION_WITHOUT_SYSTEM_ID, 'test').message).toBe(
      'E: bad at line 2, column 7, in the test attribute'
    );
  });

  it('names no attribute for a text value template, and no location when it has none', () => {
    const inText = new XsltException('E', 'bad', LOCATION_WITHOUT_SYSTEM_ID, TEXT_CONTENT, { line: 1, column: 2 });
    expect([inText.attribute, inText.message]).toEqual([undefined, 'E: bad at line 2, column 7']);
    const unlocated = new XsltException('E', 'bad');
    expect([unlocated.message, unlocated.location]).toEqual(['E: bad', undefined]);
  });
});

describe('describeAt', () => {
  it('quotes the expression up to the error, its whitespace collapsed', () => {
    expect(describeAt('Bad', '1 +\n  2 +', 9)).toBe('Bad near "1 + 2 +"');
  });

  it('quotes only the last 24 characters of a long expression', () => {
    const text = 'for $x in (1, 2, 3) return $x + $y';
    expect(describeAt('Bad', text, text.length)).toBe('Bad near "…(1, 2, 3) return $x + $y"');
  });
});

describe('runReportingErrors', () => {
  it('reports an error of XPath to the listener and throws it to the caller as one XsltException, keeping its value and cause', () => {
    const cause = new Error('underneath');
    const { reported, thrown } = errorsOf(
      createThrower(new XPathException('FOER0000', 'failed', undefined, undefined, VALUE, cause))
    );
    expect(thrown).toBeInstanceOf(XsltException);
    expect(reported).toEqual([thrown]);
    expect(thrown).toMatchObject({ code: 'FOER0000', value: VALUE, cause });
  });

  it('reports the error a promise rejects with to the listener as it is raised', async () => {
    const reported: XsltException[] = [];
    const listener = { error: (error: XsltException) => void reported.push(error) };
    const result = runReportingErrors(listener, () => Promise.reject(UNLOCATED));
    await expect(result).rejects.toBeInstanceOf(XsltException);
    expect(reported.map((error) => error.code)).toEqual(['FOER0000']);
  });

  it('rethrows what a listener threw as it was thrown, and reports it to no listener', () => {
    const thrownByListener = new Error('listener failed');
    const { reported, thrown } = errorsOf(() => callListener(createThrower(thrownByListener)));
    expect([thrown, reported]).toEqual([thrownByListener, []]);
  });

  it('gives an error of XDM as an XsltException, whose cause it is', () => {
    const cause = new XdmError(XPathErrorCode.INVALID_VALUE_FOR_CAST, 'bad');
    const { reported, thrown } = errorsOf(createThrower(cause));
    expect(thrown).toMatchObject({ name: 'XsltException', code: 'FORG0001', description: 'bad', cause });
    expect(reported).toEqual([thrown]);
  });

  it('names a full call stack STACK_OVERFLOW, from the stylesheet or from a listener', () => {
    const fromStylesheet = errorsOf(createThrower(causeStackOverflow()));
    expect([fromStylesheet.reported.map((error) => error.code), (fromStylesheet.thrown as XsltException).code]).toEqual(
      [['STACK_OVERFLOW'], 'STACK_OVERFLOW']
    );
    const fromListener = errorsOf(() => callListener(createThrower(causeStackOverflow())));
    expect(fromListener.thrown).toMatchObject({ code: 'STACK_OVERFLOW' });
  });

  it('names a full call stack located in the stylesheet where it was first seen', () => {
    const located = errorAtLocation(causeStackOverflow(), LOCATION, 'select');
    const { thrown } = errorsOf(createThrower(located));
    expect(thrown).toMatchObject({ code: 'STACK_OVERFLOW', location: LOCATION, attribute: 'select' });
  });

  it('raises an error of post-processing as an XsltException that a run which started this one can catch', () => {
    const { thrown } = errorsOf(() => failPostProcessing('SENR0001', 'cannot serialize'));
    expect(thrown).toBeInstanceOf(XsltException);
    expect(isCatchableError(thrown)).toBe(true);
    const located = errorAtLocation(
      errorOf(() => failPostProcessing('SENR0001', 'cannot serialize')),
      LOCATION
    );
    const locatedThrown = errorsOf(createThrower(located)).thrown;
    expect(locatedThrown).toMatchObject({ location: LOCATION });
    expect((locatedThrown as Error).cause).toBe(undefined);
    expect(isCatchableError(locatedThrown)).toBe(true);
  });

  it('gives what an async step resolves to', async () => {
    await expect(runReportingErrors({}, () => Promise.resolve('done'))).resolves.toBe('done');
  });

  it('leaves an error with no code as it is, unreported', () => {
    const typeError = new TypeError('not a function');
    expect(errorsOf(createThrower(typeError))).toEqual({ reported: [], thrown: typeError });
  });
});

describe('error kinds', () => {
  it('the catchable ones are dynamic errors of XPath and XDM, but neither the run’s own nor those of post-processing', () => {
    expect(isCatchableError(UNLOCATED)).toBe(true);
    expect(isCatchableError(new XdmError(XPathErrorCode.INVALID_VALUE_FOR_CAST, 'bad'))).toBe(true);
    expect(isCatchableError(new XPathException('STACK_OVERFLOW', 'deep'))).toBe(false);
    expect(isCatchableError(new XPathException('PROMISE_NOT_AWAITED', 'waits'))).toBe(false);
    expect(isCatchableError(errorOf(() => failPostProcessing('SENR0001', 'cannot serialize')))).toBe(false);
    expect(isCatchableError(new Error('plain'))).toBe(false);
  });

  it('the dynamic ones compiling may find include no static error', () => {
    expect(isDynamicError(UNLOCATED)).toBe(true);
    expect(isDynamicError(new XPathException('XPST0017', 'no function'))).toBe(false);
    expect(isDynamicError(new XPathException('XTSE0010', 'not allowed'))).toBe(false);
    expect(isDynamicError(new XPathException('XQST0039', 'two parameters of one name'))).toBe(false);
  });

  it('the static error codes are those of XSLT, XPath and XQuery, and no other', () => {
    expect(['XTSE0010', 'XPST0008', 'XQST0070', 'XTDE0820', 'XPTY0004'].map((code) => isStaticErrorCode(code))).toEqual(
      [true, true, true, false, false]
    );
  });

  it('the recoverable ones include no circularity error (XSLT §9.11)', () => {
    expect(isRecoverableError(UNLOCATED)).toBe(true);
    expect(isRecoverableError(new XPathException('XTDE0640', 'circular'))).toBe(false);
    expect(isRecoverableError(new XPathException('XTDE3400', 'circular accumulator'))).toBe(false);
  });
});

describe('createRecoveryWarning', () => {
  it('says what was done instead, with the error as its cause, at the location of the recovery', () => {
    const recovery = { location: LOCATION, attribute: 'match', outcome: 'the pattern does not match' };
    const warning = createRecoveryWarning(UNLOCATED, recovery);
    expect(warning).toMatchObject({ code: 'FOER0000', location: LOCATION, attribute: 'match', cause: UNLOCATED });
    expect(warning.description).toBe('failed, so the pattern does not match');
  });
});

describe('a JavaScript value given for a parameter', () => {
  it("is converted to the parameter type, else raises XTTE0590 with its description, the value's error as its cause", () => {
    const integer = sequenceTypeOf('xs:integer');
    expect(parameterFromJS(['2'], integer, () => parameterRole('p'), {}).at(0)).toMatchObject({ value: 2n });
    const error = errorOf(() => parameterFromJS('x', integer, () => parameterRole('p'), {}));
    expect(error).toMatchObject({ code: 'XTTE0590', description: 'The parameter $p: "x" is not a valid xs:integer' });
    expect(error?.cause).toMatchObject({ code: 'FORG0001' });
  });

  it('raises an error of the API as it is', () => {
    expect(() => parameterFromJS(Symbol('s'), undefined, () => parameterRole('p'), {})).toThrow(InvalidArgumentError);
  });
});

describe('conversion to a declared type', () => {
  it('gives a type error the code of the declaration, named by its role', () => {
    const convert = () =>
      convertToType(stringResult('text'), sequenceTypeOf('xs:integer'), () => parameterRole('p'), 'XTTE0590');
    expect(errorOf(convert)).toMatchObject({ code: 'XTTE0590', message: expect.stringContaining('$p') });
  });

  it('takes the description of a type error, else its message, else none', () => {
    const fromDescription = errorOf(() => failConversion('XTTE0570', { code: 'XPTY0004', description: 'described' }));
    const fromMessage = errorOf(() => failConversion('XTTE0570', { code: 'FORG0001', message: 'messaged' }));
    const fromNeither = errorOf(() => failConversion('XTTE0570', { code: 'FORG0001' }));
    expect([fromDescription, fromMessage, fromNeither].map((error) => (error as XPathException).description)).toEqual([
      'described',
      'messaged',
      '',
    ]);
    expect((fromDescription as XPathException).code).toBe('XTTE0570');
  });

  it('raises any other error of a conversion as it is', () => {
    const overflow = new XdmError(XPathErrorCode.DATE_TIME_OVERFLOW, 'too far');
    expect(errorOf(() => failConversion('XTTE0570', overflow))).toBe(overflow);
  });
});

describe('errorAtLocation', () => {
  it('locates an error of XPath or XDM that has no location, keeping its value', () => {
    expect(errorAtLocation(UNLOCATED, LOCATION, 'select')).toMatchObject({
      code: 'FOER0000',
      location: LOCATION,
      attribute: 'select',
      value: VALUE,
    });
    const xdmError = new XdmError(XPathErrorCode.INVALID_VALUE_FOR_CAST, 'bad');
    const located = errorAtLocation(xdmError, LOCATION);
    expect(located).toBeInstanceOf(XsltException);
    expect(located).toMatchObject({ code: xdmError.code, value: undefined });
  });

  it('leaves an error located already, one given no location, and one of another kind as they are', () => {
    const located = new XsltException('E', 'bad', LOCATION);
    expect(errorAtLocation(located, LOCATION_WITHOUT_SYSTEM_ID)).toBe(located);
    expect(errorAtLocation(UNLOCATED, undefined)).toBe(UNLOCATED);
    const typeError = new TypeError('bad');
    expect(errorAtLocation(typeError, LOCATION)).toBe(typeError);
  });

  it('locates a full call stack where it is first seen, and nowhere later', () => {
    const first = errorAtLocation(causeStackOverflow(), LOCATION);
    expect(errorAtLocation(first, LOCATION_WITHOUT_SYSTEM_ID)).toBe(first);
  });
});

/** An expression `$x + $y` written at character 3 of a select attribute's value. */
const EXPRESSION: AttributeExpression = {
  location: LOCATION,
  attribute: 'select',
  attributeValue: '( $x + $y )',
  reader: undefined,
  text: '$x + $y',
  textStart: 2,
};

describe('errorInExpression', () => {
  /** An error raised at the offset of `$y` in the expression. */
  const atY = new XPathException('XPST0008', 'no $y', { start: 5, end: 7 });

  it('locates an error at its character in the attribute value', () => {
    expect(errorInExpression(atY, EXPRESSION)).toMatchObject({
      location: LOCATION,
      valuePosition: { line: 1, column: 8 },
    });
  });

  it('locates at its element an error with no offset or own text, unless located already or the element is not', () => {
    expect(errorInExpression(UNLOCATED, EXPRESSION)).toMatchObject({ location: LOCATION, valuePosition: undefined });
    const ownText = new XPathException('XPST0008', 'no $y', { start: 5, end: 7 }, 'other');
    expect(errorInExpression(ownText, EXPRESSION)).toMatchObject({ location: LOCATION, valuePosition: undefined });
    expect(errorInExpression(atY, { ...EXPRESSION, location: undefined })).toBe(atY);
    const located = new XsltException('E', 'bad', LOCATION_WITHOUT_SYSTEM_ID);
    expect(errorInExpression(located, EXPRESSION)).toBe(located);
  });
});

/** A module whose `xsl:value-of` selects `( $x + $y )`, as text. */
const MODULE_TEXT = stylesheet(rootTemplate('<xsl:value-of select="( $x + $y )"/>'));

/** The reader of the module `MODULE_TEXT` loaded, and where its `xsl:value-of` starts. */
function valueOfInModule(): { reader: ModuleReader; start: Location } {
  const module = new StylesheetLoader(undefined).load(MODULE_TEXT, SYNCHRONOUS) as LoadedModule;
  const valueOf = [...module.document.axis(Axis.DESCENDANT)].find((node) => node.localName === 'value-of') as XdmNode;
  return { reader: module.reader as ModuleReader, start: module.locations[valueOf.index] as Location };
}

describe('errorInAttribute', () => {
  it('locates an error at the character the module reader finds for it', () => {
    const { reader, start } = valueOfInModule();
    const error = errorInAttribute('XPST0008', 'no $y', { ...EXPRESSION, location: start, reader }, 5);
    const lineText = MODULE_TEXT.split('\n')[start.line - 1] as string;
    expect(error).toMatchObject({ location: { line: start.line, column: lineText.indexOf('$y') + 1 } });
    expect(error.valuePosition).toEqual({ line: 1, column: 8 });
  });

  it('keeps the element location when the reader finds none, or there is none to look from', () => {
    const { reader, start } = valueOfInModule();
    const inAbsentAttribute = { ...EXPRESSION, location: start, reader, attribute: 'separator' };
    expect(errorInAttribute('E', 'bad', inAbsentAttribute, 0).location).toBe(start);
    expect(errorInAttribute('E', 'bad', { ...EXPRESSION, reader, location: undefined }, 0).location).toBe(undefined);
  });

  it('locates an error in a text value template in its expression alone', () => {
    const inText = { ...EXPRESSION, attribute: TEXT_CONTENT, attributeValue: undefined };
    const error = errorInAttribute('E', 'bad', inText, 5, VALUE, UNLOCATED);
    expect(error).toMatchObject({ attribute: undefined, valuePosition: { line: 1, column: 6 }, value: VALUE });
    expect(error.cause).toBe(UNLOCATED);
  });
});
