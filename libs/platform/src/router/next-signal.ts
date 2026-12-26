/** What next() may be called with that is no error, as in Express. */
export abstract class NextSignal {
  /** Goes on as a plain next() does. */
  public static readonly route = 'route';

  /** Leaves out every other route. */
  public static readonly router = 'router';

  /** Whether it is one to answer. */
  public static isError(error: unknown): boolean {
    return !NextSignal.isPlain(error) && error !== NextSignal.router;
  }

  /** Callbacks pass on their null, so a falsy value is no error either. */
  public static isPlain(error: unknown): boolean {
    return !error || error === NextSignal.route;
  }
}
