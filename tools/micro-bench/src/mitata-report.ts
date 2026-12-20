import { InvalidBenchOutputError } from './errors/invalid-bench-output.error.ts';
import type { MedianByName } from './types/result.ts';

/** Reads the JSON report that `MicroBench.emit()` prints. */
export abstract class MitataReport {
  /** The line `MicroBench.emit()` prints right before the report. */
  public static readonly marker = '--- micro-bench report ---';

  /** Median nanoseconds per benchmark name. */
  public static readMedians(output: string): MedianByName {
    const report: unknown = JSON.parse(MitataReport.extractJson(output));
    const benchmarks = MitataReport.isRecord(report) ? report['benchmarks'] : undefined;

    if (!Array.isArray(benchmarks)) throw new InvalidBenchOutputError(output);

    const medians: MedianByName = new Map();

    for (const benchmark of benchmarks) {
      const median = MitataReport.readMedian(benchmark);

      if (median === undefined) throw new InvalidBenchOutputError(output);

      medians.set(median.name, median.ns);
    }

    return medians;
  }

  private static extractJson(output: string): string {
    const markerAt = output.lastIndexOf(MitataReport.marker);

    if (markerAt === -1) throw new InvalidBenchOutputError(output);

    return output.slice(markerAt + MitataReport.marker.length);
  }

  private static readMedian(benchmark: unknown): { name: string; ns: number } | undefined {
    const name = MitataReport.isRecord(benchmark) ? benchmark['alias'] : undefined;
    const runs = MitataReport.isRecord(benchmark) ? benchmark['runs'] : undefined;
    const firstRun: unknown = Array.isArray(runs) ? runs[0] : undefined;
    const stats = MitataReport.isRecord(firstRun) ? firstRun['stats'] : undefined;
    const ns = MitataReport.isRecord(stats) ? stats['p50'] : undefined;

    return typeof name === 'string' && typeof ns === 'number' ? { name, ns } : undefined;
  }

  private static isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }
}
