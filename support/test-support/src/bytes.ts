/** The bytes of a UTF-16 code unit, and of a UTF-32 one. */
const UNIT_BYTES = 2;
const UTF32_UNIT_BYTES = 4;

/** UTF-8 bytes of a string. */
export function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/** UTF-16 bytes of a string in one byte order, after a byte-order mark unless `bom` is false. */
export function utf16(text: string, littleEndian: boolean, bom = true): Uint8Array {
  const units = bom ? `\uFEFF${text}` : text;
  const out = new Uint8Array(units.length * UNIT_BYTES);
  const view = new DataView(out.buffer);
  // eslint-disable-next-line prefer-code-point -- UTF-16 is written in code units
  for (let i = 0; i < units.length; i++) view.setUint16(i * UNIT_BYTES, units.charCodeAt(i), littleEndian);
  return out;
}

/** UTF-32 bytes of a string, each character's in an order such as '1234' (big-endian), after a byte-order mark if asked. */
export function utf32(text: string, order: string, bom = false): Uint8Array {
  const characters = Array.from(bom ? `\uFEFF${text}` : text);
  const out = new Uint8Array(characters.length * UTF32_UNIT_BYTES);
  const bigEndian = new DataView(new ArrayBuffer(UTF32_UNIT_BYTES));
  for (const [i, character] of characters.entries()) {
    bigEndian.setUint32(0, character.codePointAt(0) as number);
    for (let k = 0; k < UTF32_UNIT_BYTES; k++) out[i * UTF32_UNIT_BYTES + k] = bigEndian.getUint8(Number(order[k]) - 1);
  }
  return out;
}

/** Bytes in chunks of one size. */
export function* chunks(bytes: Uint8Array, size: number): Generator<Uint8Array> {
  for (let i = 0; i < bytes.length; i += size) yield bytes.subarray(i, i + size);
}

/** A web stream giving bytes in chunks of one size. */
export function streamOf(bytes: Uint8Array, size: number): ReadableStream<Uint8Array> {
  const slices = chunks(bytes, size);
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      const result = slices.next();
      if (result.done === true) controller.close();
      else controller.enqueue(result.value.slice());
    },
  });
}

/** A web stream giving the UTF-8 bytes of each text as a chunk, then nothing more, though it does not end. */
export function stalledStreamOf(...texts: string[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const text of texts) controller.enqueue(utf8(text));
    },
  });
}

/** How long `withTimeout` allows a read, in milliseconds. */
const READ_TIMEOUT = 100;

/** What a read resolves to, or undefined when it is still pending after the timeout. */
export function withTimeout<T>(promise: Promise<T>): Promise<T | undefined> {
  return Promise.race([promise, new Promise<undefined>((resolve) => setTimeout(resolve, READ_TIMEOUT, undefined))]);
}

/** Waits until every promise already resolved has told those that wait for it. */
export function flushPromises(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Whether a promise has settled, once every promise already resolved has told those that wait for it. */
export function isSettled(promise: Promise<unknown>): Promise<boolean> {
  return Promise.race([promise.then(() => true), flushPromises().then(() => false)]);
}
