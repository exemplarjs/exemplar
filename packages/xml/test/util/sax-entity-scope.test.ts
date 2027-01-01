import { describe, expect, it } from 'vitest';
import {
  ENCLOSING_BASE,
  type EnclosingBase,
  EXTERNAL_ENTITY,
  INSTRUCTION_ENTITY,
  PARSER_LINK,
  REPORTED_URI,
  START_TAG_SERIAL,
} from '@/cursor/internal';
import { ExternalEntity } from '@/entities/entity-stack';
import { SAXEntityScope } from '@/util/sax-entity-scope';
import { ParserLocator, type SAXAttributes, type SAXLocator } from '@/util/structure-check';

const DOCUMENT = 'file:///d.xml';
const ENTITY = 'file:///e.xml';
const OTHER = 'file:///f.xml';
/** Two entities, the first entered first. */
const entity = new ExternalEntity(ENTITY);
const other = new ExternalEntity(OTHER);

/** Attributes that say nothing of an entity, as a filter or another parser may give. */
const silent: SAXAttributes = {
  length: 0,
  uri: String,
  localName: String,
  qName: String,
  value: String,
  type: String,
  isSpecified: () => true,
};

/** A locator of another parser's or a filter's own. */
class OtherLocator implements SAXLocator {
  readonly lineNumber = 1;
  readonly columnNumber = 1;
  readonly xmlVersion = '1.0';
  systemId: string | undefined;

  constructor(systemId: string) {
    this.systemId = systemId;
  }
}

/** The parser's locator, which gives a file the URI that the locator asked of adds to. */
class StubParserLocator extends ParserLocator {
  readonly lineNumber = 1;
  readonly columnNumber = 1;
  readonly xmlVersion = '1.0';
  systemId: string | undefined = DOCUMENT;
  [EXTERNAL_ENTITY]: ExternalEntity | null | undefined = null;
  [ENCLOSING_BASE]: EnclosingBase | undefined = undefined;
  readonly [PARSER_LINK] = { locator: this as ParserLocator | undefined };
  #startTags = 0;

  [REPORTED_URI](uri: string | undefined, locator: SAXLocator): string | undefined {
    return locator === this ? uri : `${locator.systemId}?${uri}`;
  }

  /** The attributes of a new start tag, which say it is in an external entity, or with null in the document's own text. */
  saying(external: ExternalEntity | null): SAXAttributes {
    return {
      ...silent,
      [EXTERNAL_ENTITY]: external,
      [START_TAG_SERIAL]: ++this.#startTags,
      [PARSER_LINK]: this[PARSER_LINK],
    };
  }
}

/** A scope in a document that has started, with a locator. */
function started(locator: SAXLocator): SAXEntityScope {
  const scope = new SAXEntityScope();
  scope.setDocumentLocator(locator);
  scope.startDocument();
  return scope;
}

describe('SAXEntityScope', () => {
  it('goes by what start tags’ attributes say, whatever entity the parser has reached', () => {
    const own = new StubParserLocator();
    const scope = started(own);
    own[EXTERNAL_ENTITY] = entity;
    expect(scope.enter(own.saying(null))).toBeUndefined();
    expect(scope.enter(own.saying(other))).toBe(OTHER);
    expect(scope.enter(own.saying(other))).toBeUndefined();
    scope.leave();
    expect(scope.enter(own.saying(null))).toBeUndefined();
    scope.leave();
    scope.leave();
    expect(scope.enter(own.saying(entity))).toBe(ENTITY);
  });

  it('goes by the external entities told to start in an element where attributes cannot say', () => {
    const own = new StubParserLocator();
    const scope = started(own);
    scope.enter(silent);
    scope.startEntity('i');
    expect(scope.enter(silent)).toBeUndefined();
    scope.leave();
    own[EXTERNAL_ENTITY] = entity;
    scope.startEntity('e');
    scope.startEntity('i');
    expect([scope.enter(silent), scope.enter(silent)]).toEqual([ENTITY, undefined]);
    scope.startEntity('i');
    expect(scope.enter(silent)).toBeUndefined();
    own[EXTERNAL_ENTITY] = other;
    scope.startEntity('f');
    expect(scope.enter(silent)).toBe(OTHER);
    for (let i = 0; i < 4; i++) scope.leave();
    for (let i = 0; i < 4; i++) scope.endEntity();
    expect(scope.enter(silent)).toBeUndefined();
  });

  it('takes an entity told where the parser is out of every external one to be internal', () => {
    const own = new StubParserLocator();
    const scope = started(own);
    own[EXTERNAL_ENTITY] = entity;
    scope.startEntity('e');
    scope.enter(silent);
    own[EXTERNAL_ENTITY] = null;
    scope.startEntity('i');
    expect(scope.enter(silent)).toBeUndefined();
  });

  it('forgets the entities a document declared or left open when the next starts', () => {
    const locator = new OtherLocator(DOCUMENT);
    const scope = started(locator);
    scope.declareExternal('e');
    scope.startEntity('e');
    scope.startDocument();
    locator.systemId = ENTITY;
    expect(scope.enter(silent)).toBeUndefined();
    scope.startEntity('e');
    expect(scope.enter(silent)).toBeUndefined();
  });

  it('takes the parser’s locator from attributes where the one given is not it, until its parse ends', () => {
    const own = new StubParserLocator();
    const scope = started(new OtherLocator('https://h/'));
    scope.enter(own.saying(null));
    expect(scope.parserLocator).toBe(own);
    expect(scope.enter(own.saying(entity))).toBe(`https://h/?${ENTITY}`);
    expect(started(new OtherLocator('https://h/')).enter(own.saying(entity))).toBe(`https://h/?${ENTITY}`);
    own[PARSER_LINK].locator = undefined;
    const next = started(new OtherLocator('https://h/'));
    expect([next.enter(own.saying(entity)), next.parserLocator]).toEqual([undefined, undefined]);
  });

  it('takes the locator’s URI in entities declared external where the parser’s own cannot be asked', () => {
    const locator = new OtherLocator(DOCUMENT);
    const scope = started(locator);
    scope.declareExternal('e');
    scope.enter(silent);
    scope.startEntity('e');
    locator.systemId = 'file:///moved.xml';
    expect([scope.instructionBase(), scope.enter(silent)]).toEqual(['file:///moved.xml', 'file:///moved.xml']);
    scope.startEntity('i');
    expect([scope.instructionBase(), scope.enter(silent)]).toEqual([undefined, undefined]);
  });

  it('takes the locator’s URI in an entity a filter tells of itself, as the parser says nothing of it', () => {
    const own = new StubParserLocator();
    const scope = started(own);
    const locator = new OtherLocator(DOCUMENT);
    scope.locator = locator;
    scope.declareExternal('e');
    scope.enter(own.saying(null));
    scope.startEntity('e');
    locator.systemId = ENTITY;
    expect([scope.instructionBase(), scope.enter(silent)]).toEqual([ENTITY, ENTITY]);
  });

  it('takes the locator’s URI in an entity a filter tells of inside one the parser is in', () => {
    const own = new StubParserLocator();
    const scope = started(own);
    const locator = new OtherLocator(ENTITY);
    scope.locator = locator;
    scope.declareExternal('f');
    own[EXTERNAL_ENTITY] = entity;
    scope.startEntity('e');
    locator.systemId = OTHER;
    scope.startEntity('f');
    expect(scope.enter(silent)).toBe(OTHER);
  });

  it('takes the URI the locator had as an entity was told to start, if it was in it then, and not one it has gone on to', () => {
    const locator = new OtherLocator(DOCUMENT);
    const scope = started(locator);
    scope.declareExternal('e');
    scope.declareExternal('f');
    locator.systemId = ENTITY;
    scope.startEntity('e');
    locator.systemId = 'file:///included.xml';
    expect(scope.enter(silent)).toBe(ENTITY);
    locator.systemId = OTHER;
    scope.startEntity('f');
    locator.systemId = 'file:///included.xml';
    expect(scope.enter(silent)).toBe(OTHER);
  });

  it('treats an entity as the enclosing one when the locator’s URI is still the same at its start', () => {
    const locator = new OtherLocator(DOCUMENT);
    const scope = started(locator);
    scope.declareExternal('e');
    locator.systemId = ENTITY;
    scope.startEntity('e');
    expect(scope.enter(silent)).toBe(ENTITY);
    scope.startEntity('e');
    locator.systemId = OTHER;
    expect(scope.enter(silent)).toBeUndefined();
  });

  it('uses the locator’s URI in each entity, even when the locator enters it only after its start', () => {
    const locator = new OtherLocator(DOCUMENT);
    const scope = started(locator);
    scope.declareExternal('e');
    scope.declareExternal('f');
    scope.startEntity('e');
    locator.systemId = ENTITY;
    expect(scope.enter(silent)).toBe(ENTITY);
    scope.startEntity('f');
    locator.systemId = OTHER;
    expect(scope.enter(silent)).toBe(OTHER);
  });

  it('gives an external entity its own base URI after the enclosing one is reported to start twice', () => {
    const own = new StubParserLocator();
    const scope = started(own);
    scope.declareExternal('e');
    const locator = new OtherLocator(ENTITY);
    scope.locator = locator;
    own[EXTERNAL_ENTITY] = entity;
    scope.startEntity('e');
    scope.startEntity('e');
    own[EXTERNAL_ENTITY] = other;
    scope.startEntity('f');
    expect(scope.enter(silent)).toBe(`${ENTITY}?${OTHER}`);
  });

  it('goes by the parser’s own locator for an entity with the name of an external one', () => {
    const own = new StubParserLocator();
    const scope = started(own);
    scope.declareExternal('e');
    scope.enter(own.saying(null));
    own.systemId = 'file:///included.xml';
    scope.startEntity('e');
    expect([scope.instructionBase(), scope.enter(silent)]).toEqual([undefined, undefined]);
  });

  it('ignores the entity in attributes reused from an earlier start tag', () => {
    const own = new StubParserLocator();
    const scope = started(own);
    const outer = own.saying(null);
    const inner = own.saying(entity);
    expect([scope.enter(outer), scope.enter(inner)]).toEqual([undefined, ENTITY]);
    expect([scope.enter(outer), scope.enter(inner)]).toEqual([undefined, undefined]);
    scope.startDocument();
    expect(scope.enter(inner)).toBe(ENTITY);
  });

  it('takes attributes of another parser’s to say nothing, and goes on comparing what its own says', () => {
    const own = new StubParserLocator();
    const scope = started(own);
    scope.enter(own.saying(null));
    expect(scope.enter(new StubParserLocator().saying(entity))).toBeUndefined();
    scope.leave();
    expect(scope.enter(own.saying(entity))).toBe(ENTITY);
  });

  it('compares what a parser says only with what it said itself', () => {
    const outer = new StubParserLocator();
    const inner = new StubParserLocator();
    const scope = started(outer);
    scope.enter(outer.saying(null));
    outer[EXTERNAL_ENTITY] = entity;
    outer.systemId = ENTITY;
    scope.startEntity('i');
    scope.startEntity('e');
    inner.systemId = OTHER;
    scope.setDocumentLocator(inner);
    expect([scope.enter(inner.saying(null)), scope.enter(inner.saying(null))]).toEqual([OTHER, undefined]);
    scope.leave();
    scope.leave();
    scope.setDocumentLocator(outer);
    expect(scope.enter(outer.saying(entity))).toBe(ENTITY);
  });

  it('compares what the inner of two parsers says from its first start tag on', () => {
    const outer = new StubParserLocator();
    const inner = new StubParserLocator();
    const scope = started(outer);
    scope.enter(outer.saying(null));
    scope.setDocumentLocator(inner);
    expect([scope.enter(inner.saying(null)), scope.enter(inner.saying(entity))]).toEqual([undefined, ENTITY]);
  });

  it('goes on comparing what a parser says when its locator is given again, or one of a filter’s', () => {
    const own = new StubParserLocator();
    for (const [locator, uri] of [
      [own, ENTITY],
      [new OtherLocator('https://h/'), `https://h/?${ENTITY}`],
    ] as const) {
      const scope = started(own);
      scope.enter(own.saying(null));
      scope.setDocumentLocator(locator);
      expect(scope.enter(own.saying(entity))).toBe(uri);
    }
  });

  it('starts in the entity the document is read from', () => {
    const own = new StubParserLocator();
    own[EXTERNAL_ENTITY] = entity;
    const scope = started(own);
    scope.startEntity('i');
    expect([scope.instructionBase(), scope.enter(silent)]).toEqual([undefined, undefined]);
    expect([scope.enter(own.saying(entity)), scope.instructionBase()]).toEqual([undefined, undefined]);
  });

  it('takes a node after an entity told late to be in the one the parser went back to', () => {
    const own = new StubParserLocator();
    const scope = started(own);
    scope.enter(own.saying(null));
    own[EXTERNAL_ENTITY] = other;
    scope.startEntity('e');
    own[EXTERNAL_ENTITY] = entity;
    expect([scope.instructionBase(), scope.enter(silent)]).toEqual([ENTITY, ENTITY]);
    scope.startEntity('i');
    expect(scope.enter(silent)).toBeUndefined();
    scope.leave();
    scope.leave();
    own[EXTERNAL_ENTITY] = null;
    expect([scope.instructionBase(), scope.enter(silent)]).toEqual([undefined, undefined]);
  });

  it('takes a node passed on late to be in the entity told, not in one inside it that the parser has entered', () => {
    const own = new StubParserLocator();
    const scope = started(own);
    scope.enter(own.saying(null));
    own[EXTERNAL_ENTITY] = entity;
    scope.startEntity('e');
    own[EXTERNAL_ENTITY] = other;
    expect([scope.instructionBase(), scope.enter(silent)]).toEqual([ENTITY, ENTITY]);
  });

  it('takes a processing instruction to be in the entity the parser is in only where that is told to be open', () => {
    const own = new StubParserLocator();
    const scope = started(own);
    own[EXTERNAL_ENTITY] = entity;
    scope.startEntity('e');
    scope.enter(own.saying(null));
    expect(scope.instructionBase()).toBe(ENTITY);
    scope.endEntity();
    expect(scope.instructionBase()).toBeUndefined();
  });

  it('goes by what a locator says of a processing instruction', () => {
    const own = new StubParserLocator();
    const scope = started(own);
    scope.enter(own.saying(null));
    Object.defineProperty(own, INSTRUCTION_ENTITY, { value: entity });
    expect(scope.instructionBase()).toBe(ENTITY);
  });

  it('starts each document with the locator it was given, whatever parser start tags have led to since', () => {
    const own = new StubParserLocator();
    own[ENCLOSING_BASE] = { startURI: ENTITY, references: ['x/'] };
    const scope = started(new OtherLocator(DOCUMENT));
    scope.enter(own.saying(null));
    expect(scope.parserLocator).toBe(own);
    expect(scope.startDocument()).toEqual({ startURI: DOCUMENT, references: [] });
    expect(scope.enter(new StubParserLocator().saying(entity))).toBe(`${DOCUMENT}?${ENTITY}`);
  });

  it('gives the base URI around a document the parser’s locator says, or its own URI', () => {
    const own = new StubParserLocator();
    const given = new OtherLocator('https://h/');
    const scope = started(own);
    expect(scope.startDocument()).toEqual({ startURI: DOCUMENT, references: [] });
    own[ENCLOSING_BASE] = { startURI: ENTITY, references: ['x/'] };
    expect(scope.startDocument()).toEqual({ startURI: ENTITY, references: ['x/'] });
    scope.setDocumentLocator(given);
    expect(scope.startDocument()).toEqual({ startURI: 'https://h/', references: [] });
    scope.setParserLocator(own);
    expect(scope.startDocument()).toEqual({ startURI: `https://h/?${ENTITY}`, references: ['x/'] });
  });

  it('gives no base URI without a locator, and passes over an entity’s end without its start', () => {
    const scope = new SAXEntityScope();
    scope.endEntity();
    expect(scope.instructionBase()).toBeUndefined();
    expect(scope.startDocument()).toEqual({ startURI: undefined, references: [] });
    expect(scope.enter(new StubParserLocator().saying(entity))).toBeUndefined();
    scope.setDocumentLocator(undefined as unknown as SAXLocator);
    expect(scope.startDocument()).toEqual({ startURI: undefined, references: [] });
  });

  it('does not treat a proxy of the parser’s locator as the parser’s own', () => {
    const own = new StubParserLocator();
    for (const locator of [new Proxy(own, {}), Object.create(own) as SAXLocator])
      expect(started(locator).parserLocator).toBeUndefined();
    expect(started(own).parserLocator).toBe(own);
  });
});
