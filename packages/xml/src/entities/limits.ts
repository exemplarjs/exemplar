import type { Limits } from '@/config/options';
import { ErrorCode } from '@/errors/codes';

/** What an entity breaks, such as a limit it goes over: the fatal error's code and message. */
export interface EntityProblem {
  readonly code: ErrorCode;
  readonly message: string;
}

/**
 * Counts entity expansions in one document against the limits, as they happen and as the JDK counts
 * them. Entities can nest: in the "billion laughs" document each entity refers to ten copies of the
 * next, so a few hundred bytes expand to gigabytes. Counting every expansion and the characters each
 * adds stops such a document after at most the limits' worth of work.
 */
export class EntityCounter {
  readonly #limits: Limits;
  /** How many entities have been expanded. */
  #expansions = 0;
  /** How many characters expansions have added, in all. */
  #totalSize = 0;
  /** How many events have come from inside entities. */
  #entityNodes = 0;

  constructor(limits: Limits) {
    this.#limits = limits;
  }

  /** Records an expansion of an internal general entity of `size` characters; returns the limit it goes over. */
  countGeneralExpansion(size: number): EntityProblem | undefined {
    return this.countExpansion() ?? this.#checkEntitySize(size, false) ?? this.#addToTotal(size);
  }

  /** Records an expansion of an internal parameter entity; one inside a markup declaration doesn't count toward the total. */
  countParameterExpansion(size: number, countsTowardTotal: boolean): EntityProblem | undefined {
    return (
      this.countExpansion() ??
      this.#checkEntitySize(size, true) ??
      (countsTowardTotal ? this.#addToTotal(size) : undefined)
    );
  }

  /** Records `size` more characters read from an external general entity, `lengthSoFar` of it in all; returns the limit it goes over. */
  countExternalText(size: number, lengthSoFar: number): EntityProblem | undefined {
    return this.#checkEntitySize(lengthSoFar, false) ?? this.#addToTotal(size);
  }

  /** Records one more expansion, of an entity whose text is counted apart or not at all; returns the limit it goes over. */
  countExpansion(): EntityProblem | undefined {
    const code = ErrorCode.LIMIT_ENTITY_EXPANSIONS;
    return checkLimit(++this.#expansions, this.#limits.entityExpansions, code, 'More than # entity expansions');
  }

  /** Checks one entity, `length` characters long so far, against its kind's limit. */
  #checkEntitySize(length: number, isParameter: boolean): EntityProblem | undefined {
    const limit = isParameter ? this.#limits.parameterEntitySize : this.#limits.generalEntitySize;
    const code = isParameter ? ErrorCode.LIMIT_PARAMETER_ENTITY_SIZE : ErrorCode.LIMIT_GENERAL_ENTITY_SIZE;
    return checkLimit(length, limit, code, 'An entity is longer than # characters');
  }

  /** Adds `size` characters to the total; returns the limit it goes over. */
  #addToTotal(size: number): EntityProblem | undefined {
    this.#totalSize += size;
    const message = 'Entities expand to more than # characters in all';
    return checkLimit(this.#totalSize, this.#limits.totalEntitySize, ErrorCode.LIMIT_TOTAL_ENTITY_SIZE, message);
  }

  /** Records one node produced inside an entity; returns the limit it goes over. */
  countEntityNode(): EntityProblem | undefined {
    const limit = this.#limits.entityReferenceNodes;
    return checkLimit(
      ++this.#entityNodes,
      limit,
      ErrorCode.LIMIT_ENTITY_REPLACEMENT,
      'Entities produce more than # nodes'
    );
  }
}

/** The problem with an amount over its limit, which `#` stands for in the message; undefined within it. */
function checkLimit(amount: number, limit: number, code: ErrorCode, message: string): EntityProblem | undefined {
  return amount <= limit ? undefined : { code, message: message.replace('#', String(limit)) };
}
