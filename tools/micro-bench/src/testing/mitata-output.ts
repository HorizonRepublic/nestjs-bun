import { MitataReport } from '../mitata-report.ts';
import type { BenchFileRunner } from '../types/result.ts';

/** mitata JSON reports for tests, in the shape `MicroBench.emit()` prints. */
export abstract class MitataOutput {
  public static build(medians: Record<string, number>): string {
    const benchmarks = Object.entries(medians).map(([alias, p50]) => ({
      alias,
      runs: [{ stats: { p50 } }],
    }));

    return `${MitataReport.marker}\n${JSON.stringify({ layout: [], benchmarks })}`;
  }

  /** A runner that answers every bench file with the given medians, without spawning anything. */
  public static fakeRunner(
    jit: Record<string, number>,
    aot: Record<string, number>,
  ): BenchFileRunner {
    const output = { jit: MitataOutput.build(jit), aot: MitataOutput.build(aot) };

    return () => Promise.resolve(output);
  }
}
