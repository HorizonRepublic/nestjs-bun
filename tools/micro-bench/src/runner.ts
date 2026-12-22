// oxlint-disable no-await-in-loop -- bench files run one at a time, or they would skew each other
import { basename, dirname } from 'node:path';

import { BenchFileFailedError } from './errors/bench-file-failed.error.ts';
import { InvalidBenchOutputError } from './errors/invalid-bench-output.error.ts';
import { MicroBench } from './micro-bench.ts';
import { MitataReport } from './mitata-report.ts';
import type { BenchFileRunner, MedianByName, MicroBenchResult } from './types/result.ts';

/** Runs bench files, each in a process of its own, and collects their medians. */
export abstract class MicroBenchRunner {
  public static async run(
    files: string[],
    runFile: BenchFileRunner = (file) => MicroBenchRunner.spawn(file),
  ): Promise<MicroBenchResult> {
    const result: MicroBenchResult = { rows: [], overheads: [] };

    for (const path of files) {
      const output = await runFile(path);
      const medians = MitataReport.readMedians(output);
      const overhead = MicroBenchRunner.takeOverhead(medians, output);
      const file = basename(path);

      result.overheads.push({ file, ns: overhead });

      for (const [name, ns] of medians) {
        // Noise can put a result under the loop cost; a time below zero means nothing
        result.rows.push({ file, name, ns: Math.max(ns - overhead, 0) });
      }
    }

    return result;
  }

  // The empty benchmark is the cost of the loop alone; it leaves the table and is taken out of every row
  private static takeOverhead(medians: MedianByName, output: string): number {
    const overhead = medians.get(MicroBench.overheadName);

    if (overhead === undefined) throw new InvalidBenchOutputError(output);

    medians.delete(MicroBench.overheadName);

    return overhead;
  }

  private static async spawn(file: string): Promise<string> {
    // Explicit, so a budget set after start reaches the bench process
    const run = await Bun.$`bun ${file}`
      .cwd(dirname(file))
      .env({ ...process.env })
      .nothrow()
      .quiet();

    const output = run.text();

    if (run.exitCode !== 0) {
      throw new BenchFileFailedError(file, `${output}${run.stderr.toString()}`);
    }

    return output;
  }
}
