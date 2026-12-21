import type { XdmNode } from '@exemplarjs/xdm';
import { type Expression, type SequenceTypeMatcher, typeOfSequenceType } from '@exemplarjs/xpath/internal';
import type { ElementCompiler } from '@/compile/element-compiler';
import { compileConstructor, compileValue } from '@/compile/sequence-constructors';
import { needsValue } from '@/compile/template-declaration';
import { parameterRole } from '@/errors';
import {
  BreakInstruction,
  type IterationParameterValue,
  IterateInstruction,
  NextIterationInstruction,
} from '@/instructions/control/iterate-instruction';
import { type Instruction, NO_OP } from '@/instructions/instruction';
import { SequenceInstruction } from '@/instructions/values/sequence-instruction';
import { ConvertedValue } from '@/runtime/expressions/expressions';
import { isXslt } from '@/stylesheet/syntax';
import { compileVariableValue } from './control.ts';

/** A parameter of an `xsl:iterate`: its slot, and the type it declares, if any. */
interface IterationParameter {
  readonly slot: number;
  readonly type: SequenceTypeMatcher | undefined;
}

/** An `xsl:iterate` being compiled: its parameters by key, and the slot that says it has been left. */
export interface Iteration {
  readonly parameters: ReadonlyMap<string, IterationParameter>;
  readonly breakSlot: number;
}

/** `xsl:iterate`: the sequence constructor run for each selected item in turn, its parameters carried from one run to the next. */
export function compileIterate(compiler: ElementCompiler): Instruction {
  const { element, stylesheet, frame, location } = compiler;
  const select = compiler.compileRequiredExpression();
  const mark = frame.mark();
  const parameters = new Map<string, IterationParameter>();
  const initialValues: IterationParameterValue[] = [];
  // Each parameter has its key, its slot and type, and what gives its first value.
  for (const child of compiler.xsltChildCompilers('param')) {
    const key = stylesheet.declaredKey(child.element);
    const value = compileVariableValue(child, 'XTTE0590');
    const type = stylesheet.asType(child.element);
    if (needsValue(child.element, type))
      child.fail('XTSE3520', 'A parameter of xsl:iterate needs a value its type allows');
    const parameter = { type, slot: frame.declare(key, typeOfSequenceType(type)) };
    parameters.set(key, parameter);
    initialValues.push({ slot: parameter.slot, value });
  }
  const [completionCompiler] = compiler.xsltChildCompilers('on-completion');
  const bodyChildren = element.children().filter((child) => !isXslt(child, 'param') && !isXslt(child, 'on-completion'));
  const breakSlot = frame.reserve();
  const completion = completionCompiler === undefined ? NO_OP : compileSelectOrContent(completionCompiler);
  const body = frame.within({ iteration: { parameters, breakSlot } }, () => compileConstructor(compiler, bodyChildren));
  frame.release(mark);
  return new IterateInstruction(location, select, initialValues, breakSlot, body, completion);
}

/** The XSLT elements an `xsl:break` or `xsl:next-iteration` may be the last instruction of, on the way out to its `xsl:iterate`. */
const TAIL_PARENTS: ReadonlySet<string> = new Set(['if', 'when', 'otherwise', 'choose', 'try', 'catch', 'iterate']);

/** Whether an instruction is in a tail position of the `xsl:iterate` it is in: the last thing done, whichever branch is taken. */
function isInTailPosition(element: XdmNode): boolean {
  for (let each = element; !isXslt(each, 'iterate'); each = each.parent as XdmNode) {
    const parent = each.parent;
    if (parent === null || !isXslt(parent) || !TAIL_PARENTS.has(parent.localName)) return false;
    // Each branch of a choice is a tail of its own, as each xsl:catch of a try is.
    if (isXslt(parent, 'choose') || (isXslt(parent, 'try') && isXslt(each, 'catch'))) continue;
    const last = parent.children().findLast((child) => !isXslt(child, 'fallback') && !isXslt(child, 'catch'));
    if (last === undefined || !last.isSameNode(each)) return false;
  }
  return true;
}

/** An instruction that adds its `select` expression's items, or what its sequence constructor makes, located at it. */
function compileSelectOrContent(compiler: ElementCompiler): Instruction {
  const value = compileValue(compiler);
  return value === undefined ? NO_OP : new SequenceInstruction(compiler.location, value);
}

/** The `xsl:iterate` an `xsl:break` or `xsl:next-iteration` belongs to; XTSE0010 outside one, XTSE3120 where it is not the last thing done. */
function requireEnclosingIteration(compiler: ElementCompiler): Iteration {
  const { element } = compiler;
  const { iteration } = compiler.frame.region;
  if (iteration === undefined)
    return compiler.fail('XTSE0010', `xsl:${element.localName} must be within an xsl:iterate`);
  if (!isInTailPosition(element))
    return compiler.fail('XTSE3120', `xsl:${element.localName} must be the last thing an xsl:iterate does`);
  return iteration;
}

/** `xsl:break`: leaves the iteration, after adding what it selects or constructs. */
export function compileBreak(compiler: ElementCompiler): Instruction {
  const { breakSlot } = requireEnclosingIteration(compiler);
  return new BreakInstruction(compiler.location, compileSelectOrContent(compiler), breakSlot);
}

/** `xsl:next-iteration`: gives the iteration's parameters their values for the next item. */
export function compileNextIteration(compiler: ElementCompiler): Instruction {
  const { stylesheet } = compiler;
  const { parameters } = requireEnclosingIteration(compiler);
  const updates = compiler.xsltChildCompilers('with-param').map((child) => {
    const name = stylesheet.requiredAttribute(child.element, 'name');
    const { slot, type } =
      parameters.get(stylesheet.key(child.element, name, 'name')) ??
      child.fail('XTSE3130', `xsl:iterate has no parameter named ${name}`, 'name');
    const unconvertedValue = compileVariableValue(child, 'XTTE0590');
    // A value is converted to the type the parameter declares, as a template's is.
    const value: Expression =
      type === undefined
        ? unconvertedValue
        : new ConvertedValue(unconvertedValue, type, parameterRole(name), 'XTTE0590');
    return { slot, value };
  });
  return new NextIterationInstruction(compiler.location, updates);
}
