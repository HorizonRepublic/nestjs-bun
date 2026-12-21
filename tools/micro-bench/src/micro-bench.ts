import { bench, do_not_optimize as doNotOptimize, run } from 'mitata';

import { MitataReport } from './mitata-report.ts';

/** What bench files call: mitata's `bench`, plus a report the runner can read. */
export abstract class MicroBench {
  /** Name of the empty benchmark that shows what the measuring loop itself costs. */
  public static readonly overheadName = 'noop (measuring loop)';

  /** Calls per benchmark before any is measured, so no slot measures a cold heap. */
  public static readonly warmupCalls = 5_000;

  /** Keeps a result alive, so the JIT cannot drop the code that made it. */
  public static readonly keep: typeof doNotOptimize = doNotOptimize;

  private static readonly warmups: (() => unknown)[] = [];

  /** Adds a benchmark: a synchronous function without parameters, warmed by emit(). */
  public static add(name: string, fn: () => unknown): ReturnType<typeof bench> {
    MicroBench.warmups.push(fn);

    return bench(name, fn);
  }

  /** Warms, runs every added benchmark and prints mitata's JSON report on stdout; call it last. */
  public static async emit(): Promise<void> {
    MicroBench.warm();

    bench(MicroBench.overheadName, () => {
      doNotOptimize(0);
    });

    await run({
      format: { json: { samples: false, debug: false } },

      // The marker goes right before the report, after anything the benchmarks printed
      print: (text: string) => process.stdout.write(`\n${MitataReport.marker}\n${text}`),
    });
  }

  // Every benchmark runs before any is measured, so no slot measures a cold heap
  private static warm(): void {
    for (const fn of MicroBench.warmups) {
      for (let call = 0; call < MicroBench.warmupCalls; call++) fn();
    }
  }
}
