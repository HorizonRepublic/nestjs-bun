type TimeSpan = Readonly<Partial<Record<'days' | 'hours' | 'minutes' | 'seconds', number>>>;

/** Lengths of time in milliseconds, as timers and options count them. */
export abstract class Time {
  public static readonly second: number = Time.toMs({ seconds: 1 });

  /** For constants: too slow for each request. */
  public static toMs(span: TimeSpan): number {
    return Temporal.Duration.from(span).total('milliseconds');
  }
}
