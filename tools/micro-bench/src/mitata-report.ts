import { InvalidBenchOutputError } from './errors/invalid-bench-output.error.ts';
import type { MedianByName } from './types/result.ts';

/** Reads the JSON report that `MicroBench.emit()` prints. */
export abstract class MitataReport {
  /** The line `MicroBench.emit()` prints right before the report. */
  public static readonly marker = '--- micro-bench report ---';

  /** Median nanoseconds per benchmark name. */
  public static readMedians(output: string): MedianByName {
    const report = MitataReport.parseJson(MitataReport.extractJson(output), output);
    const benchmarks = MitataReport.isRecord(report) ? report['benchmarks'] : undefined;

    if (!Array.isArray(benchmarks)) throw new InvalidBenchOutputError(output);

    const medians: MedianByName = new Map();

    for (const benchmark of benchmarks) {
      const median = MitataReport.readMedian(benchmark);

      // A repeated name would silently keep only its last result
      if (median === undefined || medians.has(median.name)) {
        throw new InvalidBenchOutputError(output);
      }

      medians.set(median.name, median.ns);
    }

    return medians;
  }

  // A JSON string cannot hold a raw newline, so a benchmark name cannot fake this boundary
  private static extractJson(output: string): string {
    const boundary = `\n${MitataReport.marker}\n`;
    const boundaryAt = output.lastIndexOf(boundary);

    if (boundaryAt === -1) throw new InvalidBenchOutputError(output);

    return output.slice(boundaryAt + boundary.length);
  }

  private static parseJson(json: string, output: string): unknown {
    try {
      return JSON.parse(json);
    } catch {
      throw new InvalidBenchOutputError(output);
    }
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
