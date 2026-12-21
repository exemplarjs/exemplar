import { isNode, type XdmNode, type XdmValue } from '@exemplarjs/xdm';
import { type Awaitable, type DynamicContext, locateRejection } from '@exemplarjs/xpath/internal';
import { dynamicError } from '@/errors';
import { FINISHED } from '@/runtime/core';
import type { Output } from '@/runtime/output/output';
import { transformOf } from '@/runtime/transform/transform';
import { errorAtInstruction, type Instruction } from './instruction.ts';

/** The slot `forEachItem` reads for no stop: it runs over every item. */
const NO_STOP_SLOT = -1;

/** Ends the element being written once `pending` has finished. */
export function endElementAfter(pending: Awaitable<void>, out: Output): Awaitable<void> {
  if (pending !== undefined) return pending.then(() => out.endElement());
  out.endElement();
  return FINISHED;
}

/**
 * Runs a body once for each item of a value from an index on, each run waited for before the next, moving one frame
 * from item to item: a run has written its result before the next starts. With a `stopSlot`, it stops once a run has
 * left a value in that slot.
 */
export function forEachItem(
  items: XdmValue,
  frame: DynamicContext,
  out: Output,
  body: Instruction,
  from = 0,
  stopSlot = NO_STOP_SLOT
): Awaitable<void> {
  const size = items.length;
  const transform = transformOf(frame);
  for (let index = from; index < size; index++) {
    if (stopSlot !== NO_STOP_SLOT && frame.variables[stopSlot] !== undefined) return FINISHED;
    const pendingYield = transform.tick(out);
    if (pendingYield !== undefined)
      return pendingYield.then(() => forEachItem(items, frame, out, body, index, stopSlot));
    frame.moveToItemIn(items, index, size);
    let pending: Awaitable<void>;
    try {
      pending = locateRejection(body.run(frame, out), errorAtInstruction, body);
    } catch (error) {
      throw errorAtInstruction(error, body);
    }
    if (pending !== undefined) return pending.then(() => forEachItem(items, frame, out, body, index + 1, stopSlot));
  }
  return FINISHED;
}

/** The one node a value holds; the error `code`, with `message`, for anything but one node. */
export function singleNodeOf(value: XdmValue, code: string, message: string): XdmNode {
  const item = value.at(0);
  if (value.length !== 1 || item === undefined || !isNode(item)) return dynamicError(code, message);
  return item;
}
