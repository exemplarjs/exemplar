/** An error a rule of the specification raises. */
export class RuleError extends Error {
  override readonly name = 'RuleError';
  readonly code: string;

  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

/** What a rule gives, or the code of the error it raises. */
export function outcomeOf<T>(rule: () => T): T | string {
  try {
    return rule();
  } catch (error) {
    if (error instanceof RuleError) return error.code;
    throw error;
  }
}
