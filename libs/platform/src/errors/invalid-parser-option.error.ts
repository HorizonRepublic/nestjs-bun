import { InvalidAdapterOptionError } from './invalid-adapter-option.error.ts';

/** An option of `useBodyParser()` has a value the parser cannot use. */
export class InvalidParserOptionError extends InvalidAdapterOptionError {
  private static readonly owner = 'useBodyParser()';

  public constructor(option: string, value: unknown, expected: string) {
    super(option, value, expected, InvalidParserOptionError.owner);
  }
}
