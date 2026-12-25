import { UnknownOptionError } from '../../errors/unknown-option.error.ts';

/** The names of the options something takes, by which it refuses all others. */
export class OptionNames<Options extends object> {
  private readonly known: readonly string[];

  /** The record makes the compiler ask for each option of the type. */
  public constructor(
    private readonly owner: string,
    known: Readonly<Record<keyof Options, true>>,
    private readonly hints: Readonly<Record<string, string>> = {},
  ) {
    this.known = Object.keys(known);
  }

  /** Throws UnknownOptionError; an option that is undefined counts as not given. */
  public assertKnown(options: object): void {
    for (const [name, value] of Object.entries(options)) {
      if (value === undefined || this.known.includes(name)) continue;

      const hint = Object.hasOwn(this.hints, name) ? this.hints[name] : undefined;

      throw new UnknownOptionError(this.owner, name, this.known, hint);
    }
  }
}
