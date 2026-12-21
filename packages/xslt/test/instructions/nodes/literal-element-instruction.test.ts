import { describe, expect, it } from 'vitest';
import { SYNCHRONOUS } from '@exemplarjs/xpath/internal';
import { LiteralAttributesInstruction } from '@/instructions/nodes/literal-element-instruction';
import { createDynamicContext, DROPPING_OUTPUT, RecordingTemplate } from '../../helpers/expressions.ts';
import {
  WITHOUT_PROMISES,
  PAUSE_DECLARATIONS,
  rootTemplate,
  transform,
  transformWithPromises,
} from '../../helpers/transform.ts';

/** A template whose literal result element has an attribute with an async value. */
const ASYNC_ATTRIBUTE_TEMPLATE = rootTemplate('<e a="{w:wait(1)}" b="2"/>');

describe('a literal result element (XSLT §11.1)', () => {
  it('writes attributes with async values, in an async run and in a synchronous one', async () => {
    expect(await transformWithPromises(ASYNC_ATTRIBUTE_TEMPLATE)).toBe('<e a="1" b="2"/>');
    expect(transform(PAUSE_DECLARATIONS + ASYNC_ATTRIBUTE_TEMPLATE, '<doc/>', WITHOUT_PROMISES)).toBe(
      '<e a="1" b="2"/>'
    );
  });
});

describe('literal attributes in a synchronous run', () => {
  it('ask an async template for its text synchronously', async () => {
    const template = new RecordingTemplate();
    await new LiteralAttributesInstruction([{ name: 'a', uri: '', template }]).run(
      createDynamicContext(SYNCHRONOUS),
      DROPPING_OUTPUT
    );
    expect(template.calls).toEqual(['evaluateAsString']);
  });
});
