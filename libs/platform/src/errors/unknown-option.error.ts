/** An option nobody knows, mostly a typing error: ignored in silence it could leave a hole. */
export class UnknownOptionError extends Error {
  public override readonly name = 'UnknownOptionError';

  public constructor(owner: string, option: string, known: readonly string[], hint?: string) {
    const advice = hint ?? `it takes ${known.map((name) => `"${name}"`).join(', ')}`;

    super(`${owner} has no option "${option}"; ${advice}.`);
  }
}
