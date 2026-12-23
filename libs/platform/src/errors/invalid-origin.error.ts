/** An allowed origin that no browser would ever send. */
export class InvalidOriginError extends Error {
  public override readonly name = 'InvalidOriginError';

  public constructor(origin: unknown) {
    super(
      `Invalid allowed origin "${String(origin)}": write it as browsers send it, like "https://app.example.com", without a path, or use a RegExp for several.`,
    );
  }
}
