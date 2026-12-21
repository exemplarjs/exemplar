import type { Location } from '@exemplarjs/xml';
import { dynamicError } from '@/errors';
import { Instruction } from './instruction.ts';

/** An instruction that raises a dynamic error known when it was compiled, as an unknown instruction or an abstract template does. */
export class FailingInstruction extends Instruction {
  readonly code: string;
  readonly message: string;

  constructor(location: Location | undefined, code: string, message: string) {
    super(location);
    this.code = code;
    this.message = message;
  }

  run(): never {
    return dynamicError(this.code, this.message);
  }
}
