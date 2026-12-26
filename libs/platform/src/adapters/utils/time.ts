import { BunRequiredError } from '../../errors/bun-required.error.ts';

type TimeSpan = Readonly<Partial<Record<'days' | 'hours' | 'minutes' | 'seconds', number>>>;

/** Lengths of time in milliseconds, as timers and options count them. */
export abstract class Time {
  public static readonly second: number = Time.toMs({ seconds: 1 });

  /** For constants: too slow for each request. */
  public static toMs(span: TimeSpan): number {
    // The first code that runs when the package is loaded, and Node.js knows no Temporal
    if (typeof Bun === 'undefined') throw new BunRequiredError();

    return Temporal.Duration.from(span).total('milliseconds');
  }
}
