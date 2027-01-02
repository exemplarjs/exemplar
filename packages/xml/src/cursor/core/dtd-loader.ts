import { type DtdContext, type LocatedText, subsetFrame } from '@/dtd/input';
import { DtdParser } from '@/dtd/parser';
import type { DeclarationStore } from '@/dtd/store';
import { createRequest } from '@/entities/external';
import type { InputSource } from '@/input/source';
import type { Tokenizer } from '@/tokenizer/tokenizer';
import { ErrorFactory } from '@/util/errors';
import { ResolutionPendingError } from './async-input.ts';
import type { EventCore } from './event-core.ts';

/**
 * Reads the DTD a DOCTYPE declares into a `DeclarationStore`: first the internal subset, between the
 * DOCTYPE's brackets, then the external subset its system id names, fetched through the resolvers.
 * The parser reads both; this class sets up their text, the access lists and the error reporting.
 *
 * An asynchronous reader may have to wait for a resolver. It then reads the DTD again from the start
 * once the answer has come, holding back the errors of the attempts that waited so that
 * each is reported once.
 */
export class DtdLoader {
  readonly #core: EventCore;
  /** The document's base URI, which the subsets' system ids resolve against. */
  readonly #baseURI: string | undefined;

  constructor(core: EventCore) {
    this.#core = core;
    this.#baseURI = core.inputSource.baseURI ?? core.inputSource.systemId;
  }

  /** Reads the DOCTYPE's DTD into `store`; returns false while a resolver has yet to answer, after which it is read again. */
  load(tokenizer: Tokenizer, store: DeclarationStore): boolean {
    const { errors, expander, input } = this.#core;
    // Read again from the start, the DTD's expansions are counted again too, and its errors found again.
    expander.restartCounts();
    if (input.isAsync) errors.deferErrors();
    try {
      this.#readSubsets(tokenizer, store);
      return true;
    } catch (error) {
      ErrorFactory.expect(error, ResolutionPendingError);
      errors.discardDeferredErrors();
      return false;
    } finally {
      errors.flushDeferredErrors();
    }
  }

  /** Reads the internal and external subsets of the DOCTYPE `tokenizer` holds into `store`. */
  #readSubsets(tokenizer: Tokenizer, store: DeclarationStore): void {
    store.hasDoctype = true;
    store.isStandalone = tokenizer.declaration?.standalone === true;
    const { systemId, subsetStart, subsetEnd } = tokenizer.doctype;
    store.hasExternalSubset = systemId !== undefined;
    const parser = new DtdParser(store, this.#context(store));
    if (subsetStart >= 0) {
      const locate = (index: number) => this.#core.entities.documentLocation(index);
      const document = { text: tokenizer.buffer, baseURI: this.#baseURI, locate };
      parser.parse(subsetFrame(document, false, subsetStart, subsetEnd));
    }
    const inputSource = this.#openExternalSubset(tokenizer, store);
    if (inputSource === undefined) return;
    store.hasExternalSubset = true;
    const externalSubset = this.#readText(inputSource, []);
    store.items.push({ kind: 'startEntity', name: '[dtd]' });
    parser.parse(subsetFrame(externalSubset, true));
    store.items.push({ kind: 'endEntity', name: '[dtd]' });
  }

  /** Opens the external subset the DOCTYPE names, or the one a resolver offers when it names none. */
  #openExternalSubset(tokenizer: Tokenizer, store: DeclarationStore): InputSource | undefined {
    const { options, expander, errors } = this.#core;
    const { publicId, systemId } = tokenizer.doctype;
    if (systemId === undefined) return expander.external.externalSubset(tokenizer.rawName(), this.#baseURI);
    let inputSource;
    try {
      const request = createRequest('[dtd]', { publicId, systemId, baseURI: this.#baseURI });
      inputSource = expander.external.resolve(request, options.accessExternalDTD);
    } catch (error) {
      errors.reportAccessRefused(error, this.#core.locationAt(tokenizer.tokenStart));
    }
    if (inputSource === undefined) store.hasUnreadDeclarations = true;
    return inputSource;
  }

  /** What the DTD parser needs: the declarations to fill, entity expansion, error reporting and parameter entities. */
  #context(store: DeclarationStore): DtdContext {
    const { options, expander, errors, version11 } = this.#core;
    return {
      store,
      configuredEntities: options.entities,
      counter: expander.counter,
      version11,
      namespaceAware: options.namespaceAware,
      errors,
      isValidating: options.validator !== undefined,
      readParameterEntity: (entity) => {
        const name = `%${entity.name}`;
        const parameterEntity = expander.external.resolve(createRequest(name, entity), options.accessExternalDTD);
        return parameterEntity && this.#readText(parameterEntity, [name]);
      },
      hasDeferredError: () => expander.external.hasDeferredError,
    };
  }

  /** Reads an external subset or parameter entity whole; its fatal errors name `entities` as the ones being read. */
  #readText(inputSource: InputSource, entities: string[]): LocatedText {
    const { errors, expander, version11 } = this.#core;
    return expander.external.readText(inputSource, version11, (code, message, location) =>
      errors.fatal(code, message, location, entities)
    );
  }
}
