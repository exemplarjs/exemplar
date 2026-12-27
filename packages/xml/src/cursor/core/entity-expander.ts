import type { ResolvedOptions } from '@/config/options';
import * as EventCode from '@/cursor/event-codes';
import { EventType } from '@/cursor/event-type';
import { fail } from '@/cursor/internal';
import type { EntityDeclaration } from '@/dtd/declarations';
import { expandAttributeValue, type ExpansionContext, lookupGeneralEntity } from '@/entities/attribute-value';
import {
  ExternalEntityReader,
  ResolutionPendingError,
  createRequest,
  textDeclarationProblem,
} from '@/entities/external';
import { EntityCounter, type EntityProblem } from '@/entities/limits';
import { ErrorCode } from '@/errors/codes';
import type { DecoderRegistry } from '@/input/encodings/decoder-registry';
import { countedSource, stringSource } from '@/input/source';
import type { Tokenizer } from '@/tokenizer/tokenizer';
import type { EventCore } from './event-core.ts';

/** A reference that is never reported, before any other. */
const NO_REFERENCE = { name: '', text: '', offset: 0 };

/**
 * Expands entity references, in content and in attribute values.
 *
 * In content, a reference such as `&chapter;` is looked up in the DTD. If expansion is on, the
 * entity's text is read in place of the reference: an internal entity's text without markup
 * becomes one CHARACTERS event at once, and any other text gets a tokenizer of its own, pushed on
 * the entity stack, so its tags and text come out as ordinary events until it ends. An external
 * entity is fetched through the resolvers first. If expansion is off, or the entity can't be read,
 * the reference is reported as an ENTITY_REFERENCE event instead.
 *
 * Every expansion is counted against the entity limits, so that a document like the "billion
 * laughs" stops early. When references aren't replaced but a validator reads the document, an
 * entity is still expanded for the validator alone, and the caller sees only the reference.
 */
export class EntityExpander {
  readonly #core: EventCore;
  readonly #options: ResolvedOptions;
  readonly #registry: DecoderRegistry;
  #externalReader: ExternalEntityReader | undefined;
  #counter: EntityCounter | undefined;
  /** The entity name an ENTITY_REFERENCE event reports. */
  referenceName = '';
  /** The replacement text an ENTITY_REFERENCE event reports; empty for an external entity. */
  referenceText = '';
  /** The name of the markup-free entity whose text was the last event, while something listens for its end. */
  #textEntityName: string | undefined;
  /** The reference that started an expansion only the validator sees: the ENTITY_REFERENCE to report when it ends. */
  #pendingReference = NO_REFERENCE;

  constructor(core: EventCore, registry: DecoderRegistry) {
    this.#core = core;
    this.#options = core.options;
    this.#registry = registry;
  }

  /** What reads external entities, made when first needed. */
  get external(): ExternalEntityReader {
    this.#externalReader ??= new ExternalEntityReader(this.#options, this.#registry, this.#core.isAsync);
    return this.#externalReader;
  }

  /** What counts entity expansions against the limits, made when first needed. */
  get counter(): EntityCounter {
    this.#counter ??= new EntityCounter(this.#options.limits);
    return this.#counter;
  }

  /** Counts expansions from the start again, for a DTD read again from its start. */
  restartCounts(): void {
    this.#counter = undefined;
  }

  /** The resolver's answer an asynchronous reader waits for, no longer waited for once taken. */
  takePending(): Promise<void> | undefined {
    const external = this.#externalReader;
    const pending = external?.pending;
    if (external !== undefined) external.pending = undefined;
    return pending;
  }

  /** Counts an event read inside an entity against `entityReferenceNodes`. */
  countNode(): void {
    this.#failIf(this.counter.countEntityNode());
  }

  /** The value of attribute `attributeIndex` of the current start tag, normalized with its entity references expanded (§3.3.3). */
  expandedAttributeValue(tagIndex: number): string {
    const { errors, store, tokenizer, version11 } = this.#core;
    const valueStart = tokenizer.attributeValueStart[tagIndex] as number;
    const context: ExpansionContext = {
      store,
      configuredEntities: this.#options.entities,
      counter: this.counter,
      version11,
      namespaceAware: this.#options.namespaceAware,
      fail: (code, message) => this.#fail(code, message, valueStart),
      error: (code, message) => errors.error(code, message, this.#core.locationAt(valueStart)),
    };
    return expandAttributeValue(
      tokenizer.buffer.slice(valueStart, tokenizer.attributeValueEnd[tagIndex]),
      context,
      tokenizer.isReplacementText
    );
  }

  /**
   * Expands the reference in content the core is at, following the Entity Declared rules
   * (§4.1). Returns ENTITY_REFERENCE when the reference is reported rather than expanded, CHARACTERS for
   * a markup-free entity, whose text is the core's `literalText`, NEED_INPUT while a resolver has yet to answer, or undefined
   * when the entity's own tokenizer now reads on.
   */
  expandReference(): EventType | undefined {
    const { store, tokenizer } = this.#core;
    if (this.#options.namespaceAware && tokenizer.nameColonCount > 0) {
      this.#fail(ErrorCode.NS_COLON, 'An entity name must not contain a colon', tokenizer.nameStart);
    }
    if (this.#core.elements.depth === 0) {
      this.#fail(ErrorCode.WF_CONTENT_OUTSIDE_ROOT, 'References are not allowed outside the root element');
    }
    const name = tokenizer.rawName();
    this.referenceName = name;
    this.referenceText = '';
    const found = lookupGeneralEntity(store, this.#options.entities, name);
    if (found === 'fatal') {
      this.#fail(ErrorCode.WF_UNDECLARED_ENTITY, `The entity ${name} is not declared`, tokenizer.nameStart);
    }
    if (found === 'undeclared') {
      const location = this.#core.locationAt(tokenizer.nameStart);
      this.#core.errors.error(ErrorCode.VC_ENTITY_DECLARED, `The entity ${name} is not declared`, location);
    }
    return typeof found === 'string' ? EventCode.ENTITY_REFERENCE : this.#expandEntity(found);
  }

  /** Expands a declared entity in content, or reports it when expansion is off or it is not read. */
  #expandEntity(entity: EntityDeclaration): EventType | undefined {
    const { name, value } = entity;
    if (entity.notation !== undefined) {
      this.#fail(ErrorCode.WF_UNPARSED_ENTITY, `The entity ${name} is unparsed and cannot be referred to`);
    }
    if (!this.#options.replaceEntityReferences) {
      this.referenceText = value ?? '';
      if (this.#options.validator === undefined) return EventCode.ENTITY_REFERENCE;
      if (this.#core.processing.validatorOnlyDepth === 0) return this.#expandForValidator(entity);
    }
    if (this.#core.entities.isOpen(name)) {
      this.#fail(ErrorCode.WF_RECURSIVE_ENTITY, `The entity ${name} refers to itself`);
    }
    return this.#expandReplacement(entity);
  }

  /** Expands an entity's replacement text, which an internal one declares and an external one is read for. */
  #expandReplacement(entity: EntityDeclaration): EventType | undefined {
    const { name, value } = entity;
    return value === undefined ? this.#expandExternal(entity) : this.#expandInternal(name, value);
  }

  /** Expands an entity for the validator alone; the caller sees the reference once the expansion ends (§3). */
  #expandForValidator(entity: EntityDeclaration): EventType | undefined {
    const { entities, processing } = this.#core;
    const depth = entities.depth;
    processing.validatorOnlyDepth = depth + 1;
    this.#pendingReference = { name: this.referenceName, text: this.referenceText, offset: this.#core.offset };
    const event = this.#expandReplacement(entity);
    // An entity that is not read, or waits for a resolver, opened no expansion.
    if (entities.depth === depth) processing.validatorOnlyDepth = 0;
    return event;
  }

  /** Expands an internal entity: text without markup becomes one CHARACTERS event, anything else is tokenized. */
  #expandInternal(name: string, value: string): EventType | undefined {
    this.#failIf(this.counter.countGeneralExpansion(value.length));
    const { entities, processing } = this.#core;
    if (processing.validatorOnlyDepth === 0 && !value.includes('<') && !value.includes('&')) {
      if (value.includes(']]>')) this.#fail(ErrorCode.WF_CDATA_END_IN_TEXT, ']]> is not allowed in character data');
      processing.entityStarted(name);
      processing.validator?.entity(name);
      if (value === '') {
        processing.entityEnded(name);
        return undefined;
      }
      this.countNode();
      this.#core.literalText = value;
      if (processing.reportsEntityBoundaries) this.#textEntityName = name;
      return EventCode.CHARACTERS;
    }
    const source = stringSource(value);
    const tokenizer =
      entities.tokenizerPool.pop()?.reset(source) ??
      this.#core.createTokenizer(source, { replacementText: true, version11: this.#core.version11 });
    this.#enter(name, tokenizer, undefined);
    tokenizer.readDeclaration();
    return undefined;
  }

  /** Expands an external parsed entity a resolver supplies; one that is not read is reported as a skipped entity. */
  #expandExternal(entity: EntityDeclaration): EventType | undefined {
    if (!this.#options.supportExternalEntities) return EventCode.ENTITY_REFERENCE;
    const { errors, tokenizer, version11 } = this.#core;
    let inputSource;
    try {
      inputSource = this.external.resolve(createRequest(entity.name, entity), this.#options.accessExternalEntities);
    } catch (error) {
      if (error instanceof ResolutionPendingError) return EventCode.NEED_INPUT;
      errors.reportAccessRefused(error, this.#core.locationAt(tokenizer.tokenStart));
    }
    if (inputSource === undefined) return EventCode.ENTITY_REFERENCE;
    this.#failIf(this.counter.countExpansion());
    // Its size is known only as it is read, so it is counted then, as the JDK counts it.
    const text = countedSource(inputSource.text, (size, length) =>
      this.#failIf(this.counter.countExternalText(size, length))
    );
    const entityTokenizer = this.#core.createTokenizer(text, { externalEntity: true, version11 });
    this.#enter(entity.name, entityTokenizer, inputSource.systemId);
    entityTokenizer.readDeclaration();
    const { declaration } = entityTokenizer;
    const { detection } = inputSource.text;
    this.#failIf(textDeclarationProblem(declaration, detection, version11), 0);
    const { listener } = this.#core.processing;
    listener?.externalEntity?.(entity.name, detection?.decoderName, declaration?.encoding, declaration?.version);
    return undefined;
  }

  /** Starts reading an entity's text with `tokenizer`, in place of the current text. */
  #enter(name: string, tokenizer: Tokenizer, systemId: string | undefined): void {
    const { elements, entities, offset, processing } = this.#core;
    const parent = entities.current;
    // The open elements' names point into the text being left, so slice them first.
    elements.sliceNamesBefore(parent, Number.POSITIVE_INFINITY);
    entities.enter(name, tokenizer, offset - parent.bufferOffset, elements.depth, systemId);
    // Listeners and the validator hear of it at the start of its text.
    this.#core.tokenizer = tokenizer;
    this.#core.offset = 0;
    processing.entityStarted(name);
    // The validator hears of an expansion it alone sees from the reference that ends it.
    if (entities.depth !== processing.validatorOnlyDepth) processing.validator?.entity(name);
  }

  /** Closes the innermost entity, whose text has ended; returns ENTITY_REFERENCE when only the validator saw it expand, else undefined. */
  endEntity(): EventType | undefined {
    const { entities, processing } = this.#core;
    const hidden = entities.depth === processing.validatorOnlyDepth;
    const { entityName, parent } = entities.checkEntityEnd(this.#core.elements.depth);
    try {
      // Listeners hear of it at the end of its text, before the core goes back to the text around it.
      processing.entityEnded(entityName, parent, entities.depth - 1);
    } finally {
      entities.leave();
      this.#core.tokenizer = parent;
    }
    if (!hidden) return undefined;
    processing.validatorOnlyDepth = 0;
    ({ name: this.referenceName, text: this.referenceText, offset: this.#core.offset } = this.#pendingReference);
    return EventCode.ENTITY_REFERENCE;
  }

  /** Ends the markup-free entity whose text was the last event, telling anything that listens for entity ends. */
  endTextEntity(): void {
    const name = this.#textEntityName;
    if (name === undefined) return;
    this.#textEntityName = undefined;
    this.#core.processing.entityEnded(name);
  }

  /** Throws a fatal error for a problem with an entity, such as a limit it goes over, if there is one. */
  #failIf(problem: EntityProblem | undefined, index?: number): void {
    if (problem) this.#fail(problem.code, problem.message, index);
  }

  /** Throws a fatal error at an index in the current text, the current token's start by default. */
  #fail(code: ErrorCode, message: string, index?: number): never {
    return fail(this.#core.entities.current, code, message, index);
  }
}
