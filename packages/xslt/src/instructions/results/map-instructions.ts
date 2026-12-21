import { isMap, type MapEntry, XdmMap, type XdmValue } from '@exemplarjs/xdm';
import { itemsOf, SingletonSequence } from '@exemplarjs/xdm/internal';
import type { Location } from '@exemplarjs/xml';
import {
  atomize,
  type Awaitable,
  type DynamicContext,
  type Expression,
  stringValueOf,
} from '@exemplarjs/xpath/internal';
import { dynamicError } from '@/errors';
import { evaluateAll, FINISHED } from '@/runtime/core';
import type { Output } from '@/runtime/output/output';
import { Instruction, SelectInstruction } from '../instruction.ts';

/** `xsl:map-entry`: a map of one entry, its key one value. */
export class MapEntryInstruction extends Instruction {
  readonly key: Expression;
  readonly value: Expression;
  readonly isAsync: boolean;

  constructor(location: Location | undefined, key: Expression, value: Expression) {
    super(location);
    this.key = key;
    this.value = value;
    this.isAsync = key.isAsync || value.isAsync;
  }

  run(context: DynamicContext, out: Output): Awaitable<void> {
    if (this.isAsync && context.environment.resources.isAsync)
      return evaluateAll([this.key, this.value], context, ([key, value]) =>
        this.append(key as XdmValue, value as XdmValue, out)
      );
    const key = this.key.evaluate(context);
    return this.append(key, this.value.evaluate(context), out);
  }

  /** Adds the map of the entry. */
  append(keyValue: XdmValue, value: XdmValue, out: Output): Awaitable<void> {
    const keys = atomize(keyValue);
    const [only] = keys;
    if (only === undefined || keys.length > 1) return dynamicError('XPTY0004', "A map entry's key must be one value");
    out.append(new SingletonSequence(XdmMap.of([[only, value]])));
    return FINISHED;
  }
}

/** Raises XTDE3365 for a key two of the maps merged by `xsl:map` hold. */
function failDuplicateKey(existing: MapEntry): MapEntry {
  return dynamicError('XTDE3365', `The key ${stringValueOf(existing[0])} is given twice in xsl:map`);
}

/** `xsl:map`: the maps its content makes, merged into one; XTDE3365 for a key given twice. */
export class MapInstruction extends SelectInstruction {
  consume(maps: XdmValue, _context: DynamicContext, out: Output): void {
    const entries: MapEntry[] = [];
    for (const item of itemsOf(maps)) {
      if (!isMap(item)) return dynamicError('XTTE3375', 'The content of xsl:map must be maps');
      for (const entry of item.entries()) entries.push(entry);
    }
    out.append(new SingletonSequence(XdmMap.of(entries, failDuplicateKey)));
  }
}
