import { bench, do_not_optimize as doNotOptimize, run } from 'mitata';

import { MitataReport } from './mitata-report.ts';

/** What bench files call: mitata's `bench`, plus a report the runner can read. */
export abstract class MicroBench {
  /** Name of the empty benchmark that shows what the measuring loop itself costs. */
  public static readonly overheadName = 'noop (measuring loop)';

  public static readonly add: typeof bench = bench;

  /** Keeps a result alive, so the JIT cannot drop the code that made it. */
  public static readonly keep: typeof doNotOptimize = doNotOptimize;

  /** Runs every added benchmark and prints mitata's JSON report on stdout; call it last. */
  public static async emit(): Promise<void> {
    bench(MicroBench.overheadName, () => {
      doNotOptimize(0);
    });

    // The marker lets the runner find the report among anything else the file prints
    process.stdout.write(`\n${MitataReport.marker}\n`);

    await run({
      format: { json: { samples: false, debug: false } },
      print: (text: string) => process.stdout.write(text),
    });
  }
}
