import type { Location } from '@exemplarjs/xml';
import type { Expression, SequenceTypeMatcher } from '@exemplarjs/xpath/internal';

/** A global variable or stylesheet parameter. */
export interface GlobalVariable {
  readonly name: string;
  readonly index: number;
  readonly isParameter: boolean;
  /** Whether it is declared with `static="yes"`, its value known when the stylesheet is compiled. */
  readonly isStatic: boolean;
  /** Whether it is a parameter that must be given a value: with `required="yes"`, or no default its type takes. */
  readonly isRequired: boolean;
  /** Whether it is declared in a package another uses, where no global context item is seen. */
  readonly isInLibrary: boolean;
  /** Whether a declaration of higher import precedence, or a package's override, takes its place, so that it is never in force. */
  isReplaced: boolean;
  readonly type: SequenceTypeMatcher | undefined;
  /** Evaluates the variable's value, or a parameter's default; filled in once compiled. */
  select: Expression;
  /** Where the declaration starts, which errors raised while the value is evaluated are located at. */
  readonly location: Location | undefined;
  frameSize: number;
}
