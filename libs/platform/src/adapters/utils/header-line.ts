import { InvalidHeaderValueError } from '../../errors/invalid-header-value.error.ts';

/** One line of the headers of an answer. */
export abstract class HeaderLine {
  // Bun lets most control characters through; Node refuses them
  private static readonly forbidden = /[^\t\x20-\x7e\x80-\xff]/;

  /** The text of a value; throws for one that would break the headers. */
  public static read(name: string, value: string | number | undefined): string {
    // A typo would otherwise send the text "undefined"
    if (value === undefined) throw new InvalidHeaderValueError(name, true);

    const line = String(value);

    if (HeaderLine.forbidden.test(line)) throw new InvalidHeaderValueError(name);

    return line;
  }
}
