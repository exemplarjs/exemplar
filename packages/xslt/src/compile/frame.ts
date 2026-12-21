import { type FunctionLibrary, type StaticType, StaticTypes, type VariableScope } from '@exemplarjs/xpath/internal';
import type { Template } from '@/runtime/templates/rules';
import type { GlobalVariable } from '@/runtime/transform/global-variables';
import type { Iteration } from './instructions/iteration.ts';

/** A point in a frame to go back to, when the variables declared since go out of scope. */
type FrameMark = Readonly<Pick<Frame, 'scope' | 'slotCount'>>;

/** The slots an `xsl:for-each-group` keeps its current group and grouping key in. */
export interface GroupSlots {
  readonly items: number;
  readonly key: number;
}

/**
 * What applies to the code being compiled at one point of a frame, beyond its variables. Each expression's host keeps
 * the region it is written in, so that what is compiled elsewhere meanwhile, in a frame of its own, never sees it. An
 * empty region is of code that may wait and runs, in no global variable or override.
 */
export interface CodeRegion {
  /** Whether the code never waits, as a pattern or a key: the globals and resources it reads are fetched before a run. */
  readonly isSynchronous?: boolean;
  /** The global variable whose value the code gives, which it cannot read; undefined for any other code. */
  readonly globalKey?: string;
  /** Whether the code is unreachable, as an `xsl:fallback` checked only for static errors: it adds no requirements. */
  readonly isUnreachable?: boolean;
  /** What `xsl:original` refers to in the body of an override; undefined in any other code. */
  readonly original?: Original | undefined;
  /** Whether the code is a static expression (§9.7), with fewer functions, the codepoint collation and no XPath 1.0 compatibility mode. */
  readonly isStatic?: boolean;
  /** The slots of the innermost `xsl:for-each-group` around the code, if any. */
  readonly groupSlots?: GroupSlots | undefined;
  /** The slot of the innermost `xsl:merge` around the code, if any, and the names of its merge sources. */
  readonly mergeSlots?: { readonly slot: number; readonly sourceNames: readonly string[] } | undefined;
  /** The `xsl:iterate` whose body the code is in, which `xsl:break` and `xsl:next-iteration` belong to. */
  readonly iteration?: Iteration;
}

/** The component an override replaces, which `xsl:original` in its body refers to (§3.5.3.4). */
export interface Original {
  /** For a function, the functions its expressions call, among them `xsl:original`. */
  readonly functions?: FunctionLibrary;
  /** For a named template, the template replaced. */
  readonly template?: Template;
  /** For a global variable or parameter, the one replaced. */
  readonly global?: GlobalVariable;
  /** For an attribute set, the key the sets replaced are kept under, as sets are found by key as they run. */
  readonly attributeSetKey?: string;
}

/** The change to a region for code that is never async, such as an instruction's attribute value template. */
export const SYNCHRONOUS_CODE: CodeRegion = { isSynchronous: true };
/** The change to a region for a static expression, such as a `use-when` condition. */
export const STATIC_EXPRESSION: CodeRegion = { isStatic: true };
/** The change to a region for a pattern, which is never async and sees no instructions around it. */
const PATTERN_CODE: CodeRegion = { ...SYNCHRONOUS_CODE, groupSlots: undefined, mergeSlots: undefined };
/** The change to a region for code that is unreachable. */
const UNREACHABLE: CodeRegion = { isUnreachable: true };

/** An `isInPattern` argument for a slot inside a pattern, where `current()` gives the item being matched. */
const IN_PATTERN = true;

/**
 * Where `current()` finds the item it gives: for an expression, a slot its start writes, chosen
 * once the expression has compiled and its own slots are known; in a pattern, the item being
 * matched. `isUsed` says whether any `current()` was compiled against it.
 */
export class CurrentSlot {
  readonly isInPattern: boolean;
  slot = -1;
  isUsed = false;

  constructor(isInPattern = false) {
    this.isInPattern = isInPattern;
  }
}

/**
 * The local variables of one template, function or global variable while it compiles: which are
 * in scope, the slot each has, and how many slots a call needs. Slots are reused once the
 * variables that had them go out of scope.
 *
 * Its region also says where the instructions around the code being compiled keep what XSLT makes
 * current for their content: the current group and the merge group. Code written in that content
 * reads them from slots of the frame; a called template, with a frame of its own, finds the
 * current group on its template call, and no merge group.
 */
export class Frame {
  scope: VariableScope | undefined;
  slotCount = 0;
  /** How many slots a call needs: the most in use at once, by variables and inside expressions. */
  size = 0;
  /**
   * Whether what is compiled in it may be async; false where the declaration it belongs to cannot be. Code that is
   * never async is a region's `isSynchronous`, which also has what it reads fetched before a run.
   */
  readonly isAsync: boolean;
  /** What applies to the code being compiled now; an instruction changes it for what it contains with `within`. */
  region: CodeRegion;

  constructor(isAsync = true, region: CodeRegion = {}) {
    this.isAsync = isAsync;
    this.region = region;
  }

  /** Compiles code in a region changed by `changes`, as an attribute value template is never async; then the region is as it was. */
  within<Result>(changes: CodeRegion, compile: () => Result): Result {
    const { region } = this;
    this.region = { ...region, ...changes };
    try {
      return compile();
    } finally {
      this.region = region;
    }
  }

  /** Brings a variable into scope and returns its slot, a new one unless given; `type` is what is known of all its values. */
  declare(key: string, type: StaticType = StaticTypes.ANY_ITEMS, slot = this.reserve()): number {
    this.scope = { key, slot, type, outer: this.scope };
    return slot;
  }

  /** A slot of its own for a value no expression names. */
  reserve(): number {
    const slot = this.slotCount++;
    this.ensureSize(this.slotCount);
    return slot;
  }

  /** Notes that so many slots are in use. */
  ensureSize(slotCount: number): void {
    if (slotCount > this.size) this.size = slotCount;
  }

  /**
   * Compiles unreachable code: the variables it reads stay unread, those it declares go out of scope even when it
   * fails, the slots it takes are not counted, and it adds no requirements of a run.
   */
  compileUnreachable(compile: () => void): void {
    const unusedScopes: VariableScope[] = [];
    for (let scope = this.scope; scope !== undefined; scope = scope.outer)
      if (scope.used !== true) unusedScopes.push(scope);
    const { size } = this;
    const mark = this.mark();
    try {
      this.within(UNREACHABLE, compile);
    } finally {
      for (const scope of unusedScopes) scope.used = false;
      this.release(mark);
      this.size = size;
    }
  }

  /** The point the frame is at, to release back to. */
  mark(): FrameMark {
    return { scope: this.scope, slotCount: this.slotCount };
  }

  /** Takes the variables declared since a mark out of scope. */
  release(mark: FrameMark): void {
    this.scope = mark.scope;
    this.slotCount = mark.slotCount;
  }
}

/**
 * What surrounds an expression as it is compiled: its `current()` slot and the region of code it is written in. Each
 * expression has its own; the expressions of a pattern share one.
 */
export class ExpressionHost {
  /** Where `current()` in the expression or pattern finds its item. */
  readonly currentSlot: CurrentSlot;
  /** The region of code the expression is written in. */
  readonly region: CodeRegion;

  /** The host of code in a region; an expression has a `current()` slot of its own. */
  constructor(region: CodeRegion, currentSlot = new CurrentSlot()) {
    this.region = region;
    this.currentSlot = currentSlot;
  }

  /** The host the expressions of one pattern in a frame share, where `current()` gives the item being matched. */
  static forPattern(frame: Frame): ExpressionHost {
    return new ExpressionHost({ ...frame.region, ...PATTERN_CODE }, new CurrentSlot(IN_PATTERN));
  }
}
