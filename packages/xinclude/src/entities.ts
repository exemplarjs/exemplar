import { EventType, type Location } from '@exemplarjs/xml';
import type { EntityListener, StreamReader } from '@exemplarjs/xml/internal';
import type { EntityBoundary } from './splice.ts';

/** An open entity, as a listener is told of it. */
interface OpenEntity {
  readonly name: string;
  readonly isIncluded: boolean;
  /** Where its START_ENTITY event is, if that is held back. */
  readonly location: Location | undefined;
}

/** An entity listener that is also given the location of a start that was deferred. */
interface LocatedEntityListener extends EntityListener {
  startEntity(name: string, isIncluded: boolean, location?: Location): void;
}

/**
 * Passes on to a listener, in pairs, the entities whose content, or part of it, is reported. The start of one in
 * skipped content is deferred until `flush()`. What `accept()` accepts is left to its caller to report, and the
 * listener told only of the rest.
 */
export class EntityFilter implements EntityListener {
  readonly listener: LocatedEntityListener;
  /** Whether what is read now is reported, rather than skipped. */
  readonly #isContentReported: () => boolean;
  /** Whether an entity that starts now is not the listener's document's own as a whole. */
  readonly #isIncluded: () => boolean;
  /** The open entities, outermost first. */
  readonly #openEntities: OpenEntity[] = [];
  /** How many of the open entities, from the outermost, have had their start reported. */
  #reportedCount = 0;

  constructor(listener: LocatedEntityListener, isContentReported: () => boolean, isIncluded: () => boolean) {
    this.listener = listener;
    this.#isContentReported = isContentReported;
    this.#isIncluded = isIncluded;
  }

  /** Whether merged text is split at entities, for the listener to hear of each in its place. */
  get splitsText(): boolean {
    return this.listener.splitsText === true;
  }

  /** Notes an entity's start, which the listener hears of now if its content is reported, or else before the first that is. */
  startEntity(name: string, isIncluded = false): void {
    this.#openEntities.push({ name, isIncluded: isIncluded || this.#isIncluded(), location: undefined });
    if (this.#isContentReported()) this.flush();
  }

  /** Notes the innermost entity's end, which the listener hears of if it heard of the start. */
  endEntity(): void {
    const name = this.#leave();
    if (name !== undefined) this.listener.endEntity(name);
  }

  /** Records the START_ENTITY or END_ENTITY event a reader is at; returns whether it is to be reported there. */
  accept(reader: StreamReader, type: EntityBoundary['type']): boolean {
    if (type === EventType.END_ENTITY) return this.#leave() !== undefined;
    const isContentReported = this.#isContentReported();
    const location = isContentReported ? undefined : reader.location();
    this.#openEntities.push({ name: reader.name(), isIncluded: false, location });
    if (isContentReported) this.#reportedCount++;
    return isContentReported;
  }

  /** Leaves the innermost entity; returns its name, or undefined when its start was not reported. */
  #leave(): string | undefined {
    const entity = this.#openEntities.pop() as OpenEntity;
    if (this.#reportedCount <= this.#openEntities.length) return undefined;
    this.#reportedCount--;
    return entity.name;
  }

  /** Passes on how an external entity was read, for the entities of the listener's own document. */
  externalEntity(name: string, inputEncoding?: string, xmlEncoding?: string, xmlVersion?: string): void {
    if (!this.#isIncluded()) this.listener.externalEntity?.(name, inputEncoding, xmlEncoding, xmlVersion);
  }

  /** Reports the deferred starts of the open entities, as what follows in them is reported. */
  flush(): void {
    while (this.#reportedCount < this.#openEntities.length) {
      const { name, isIncluded, location } = this.#openEntities[this.#reportedCount++] as OpenEntity;
      this.listener.startEntity(name, isIncluded, location);
    }
  }

  /** Ends the open entities, innermost first, as nothing more in them is read. */
  endAll(): void {
    while (this.#openEntities.length > 0) this.endEntity();
  }
}

/** Where entity starts and ends are queued to be reported as events. */
export interface BoundarySink {
  push(boundary: EntityBoundary): void;
}

/** Creates a listener that queues entity starts and ends as events; an end is located where the reader is. */
export function createBoundaryListener(reader: StreamReader, queue: BoundarySink): LocatedEntityListener {
  return {
    startEntity(name, _isIncluded, location) {
      queue.push({ type: EventType.START_ENTITY, name, location: location as Location });
    },
    endEntity(name) {
      queue.push({ type: EventType.END_ENTITY, name, location: reader.location() });
    },
  };
}
