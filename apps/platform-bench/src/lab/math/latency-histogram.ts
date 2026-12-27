import type { HistogramCounts, Percentiles } from '../types/load.ts';

/**
 * Counts of latencies in microseconds, exact up to 2047 and within 0.1 % above.
 *
 * Why: millions of samples in a fixed space, and histograms of several workers add up,
 * which percentiles do not.
 */
export class LatencyHistogram {
  private static readonly bucketsPerPower = 1024;
  private static readonly exactLimit = 2048;
  private static readonly exactPower = 11;
  private static readonly powers = 26;

  private readonly counts = new Float64Array(
    LatencyHistogram.exactLimit + LatencyHistogram.powers * LatencyHistogram.bucketsPerPower,
  );

  private total = 0;

  public record(microseconds: number): void {
    const bucket = LatencyHistogram.findBucket(Math.max(0, Math.round(microseconds)));

    this.counts[bucket] = (this.counts[bucket] ?? 0) + 1;
    this.total++;
  }

  public add(counts: HistogramCounts): void {
    for (const [bucket, count] of counts) {
      this.counts[bucket] = (this.counts[bucket] ?? 0) + count;
      this.total += count;
    }
  }

  public export(): HistogramCounts {
    const filled: [number, number][] = [];

    for (const [bucket, count] of this.counts.entries()) {
      if (count > 0) filled.push([bucket, count]);
    }

    return filled;
  }

  public readPercentiles(): Percentiles {
    return {
      p50: this.findPercentile(0.5),
      p90: this.findPercentile(0.9),
      p99: this.findPercentile(0.99),
      p999: this.findPercentile(0.999),
    };
  }

  /** The smallest value that at least this share of all samples does not exceed. */
  private findPercentile(share: number): number {
    if (this.total === 0) return Number.NaN;

    const rank = Math.ceil(this.total * share);
    let seen = 0;

    for (const [bucket, count] of this.counts.entries()) {
      seen += count;

      if (seen >= rank) return LatencyHistogram.readBucketValue(bucket);
    }

    return Number.NaN;
  }

  private static findBucket(value: number): number {
    const { bucketsPerPower, exactLimit, exactPower, powers } = LatencyHistogram;

    if (value < exactLimit) return value;

    const power = Math.floor(Math.log2(value)) - exactPower;

    if (power >= powers) return exactLimit + powers * bucketsPerPower - 1;

    const step = 2 ** (power + 1);

    return exactLimit + power * bucketsPerPower + Math.floor(value / step) - bucketsPerPower;
  }

  /** The upper end of a bucket, so that no latency is reported better than it was. */
  private static readBucketValue(bucket: number): number {
    const { bucketsPerPower, exactLimit } = LatencyHistogram;

    if (bucket < exactLimit) return bucket;

    const power = Math.floor((bucket - exactLimit) / bucketsPerPower);
    const step = 2 ** (power + 1);
    const place = ((bucket - exactLimit) % bucketsPerPower) + bucketsPerPower;

    return (place + 1) * step - 1;
  }
}
