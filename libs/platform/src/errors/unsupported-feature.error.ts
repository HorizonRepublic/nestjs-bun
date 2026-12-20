/** Thrown at startup when an application uses something BunAdapter does not implement yet. */
export class UnsupportedFeatureError extends Error {
  public override readonly name = 'UnsupportedFeatureError';

  public constructor(feature: string) {
    super(
      `${feature} is not supported by BunAdapter yet; remove it or use another platform adapter for now.`,
    );
  }
}
