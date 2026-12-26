import { Time } from '../adapters/utils/time.ts';

/** How much of a refused body is still read, so that its client gets the answer. */
export class DropLimit {
  public static readonly longest: number = Time.toMs({ seconds: 10 });

  // Below the 128 MB of Bun, which answers by itself
  private static readonly largest = 100 * 2 ** 20;

  private readonly since = performance.now();
  private size = 0;

  /** Counts a part that was dropped, and tells whether it was the last one to wait for. */
  public isReachedBy(part: Uint8Array): boolean {
    this.size += part.length;

    return this.size > DropLimit.largest || performance.now() - this.since > DropLimit.longest;
  }
}
