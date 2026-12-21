import { do_not_optimize as doNotOptimize, measure } from 'mitata';

import { MitataReport } from './mitata-report.ts';
import type { Benchmark } from './types/result.ts';

/** What bench files call: add benchmarks, then emit a report the runner can read. */
export abstract class MicroBench {
  /** Name of the empty benchmark that shows what the measuring loop itself costs. */
  public static readonly overheadName = 'noop (measuring loop)';

  /** Calls per benchmark before any is measured, so no slot measures a cold heap. */
  public static readonly warmupCalls = 5_000;

  /** Environment variable through which the runner sets the measuring time per benchmark. */
  public static readonly budgetVariable = 'MICRO_BENCH_BUDGET_MS';

  /** Measuring time per benchmark; mitata's 642 ms default made a full run take minutes. */
  public static readonly defaultBudgetMs = 200;

  /** Keeps a result alive, so the JIT cannot drop the code that made it. */
  public static readonly keep: typeof doNotOptimize = doNotOptimize;

  private static readonly nsPerMs = 1_000_000;
  private static readonly benchmarks: Benchmark[] = [];

  /** Adds a benchmark: a function without parameters, warmed by emit(); a promise is awaited. */
  public static add(name: string, fn: () => unknown): void {
    MicroBench.benchmarks.push({ name, fn });
  }

  /** Measuring time per benchmark: what the runner set, or the default. */
  public static readBudgetMs(): number {
    const budget = Number(process.env[MicroBench.budgetVariable]);

    return budget > 0 ? budget : MicroBench.defaultBudgetMs;
  }

  /** Warms and measures every added benchmark, then prints the JSON report; call it last. */
  public static async emit(): Promise<void> {
    await MicroBench.warm();

    const minCpuTime = MicroBench.readBudgetMs() * MicroBench.nsPerMs;

    const overhead: Benchmark = {
      name: MicroBench.overheadName,
      fn: () => {
        doNotOptimize(0);
      },
    };

    const benchmarks = [];

    for (const { name, fn } of [...MicroBench.benchmarks, overhead]) {
      // oxlint-disable-next-line no-await-in-loop -- one at a time, or they would skew each other
      const stats = await measure(fn, { min_cpu_time: minCpuTime, gc: false });

      benchmarks.push({ alias: name, runs: [{ stats: { p50: stats.p50 } }] });
    }

    // The marker goes right before the report, after anything the benchmarks printed
    process.stdout.write(`\n${MitataReport.marker}\n${JSON.stringify({ benchmarks })}`);
  }

  // Every benchmark runs before any is measured, so no slot measures a cold heap
  private static async warm(): Promise<void> {
    for (const { fn } of MicroBench.benchmarks) {
      // oxlint-disable-next-line no-await-in-loop -- one call at a time, as they are measured
      for (let call = 0; call < MicroBench.warmupCalls; call++) await fn();
    }
  }
}
