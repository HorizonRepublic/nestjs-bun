// oxlint-disable no-await-in-loop -- bench files run one at a time, or they would skew each other
import { basename, dirname, join } from 'node:path';

import { BenchFileFailedError } from './errors/bench-file-failed.error.ts';
import { InvalidBenchOutputError } from './errors/invalid-bench-output.error.ts';
import { MicroBench } from './micro-bench.ts';
import { MitataReport } from './mitata-report.ts';
import type { BenchFileRunner, MedianByName, MicroBenchResult } from './types/result.ts';

/** Runs bench files under the JIT and as AOT executables, and lines up their medians. */
export abstract class MicroBenchRunner {
  /** Where the AOT executables of bench files are built. */
  public static readonly buildDirectory: string = join(
    import.meta.dir,
    '../../../node_modules/.cache/micro-bench',
  );

  public static async run(
    files: string[],
    runFile: BenchFileRunner = (file) => MicroBenchRunner.runBoth(file),
  ): Promise<MicroBenchResult> {
    const result: MicroBenchResult = { rows: [], overheads: [] };

    for (const file of files) {
      const output = await runFile(file);
      const jit = MitataReport.readMedians(output.jit);
      const aot = MitataReport.readMedians(output.aot);
      const name = basename(file);
      const jitOverhead = MicroBenchRunner.takeOverhead(jit, output.jit);
      const aotOverhead = MicroBenchRunner.takeOverhead(aot, output.aot);

      MicroBenchRunner.assertSameBenchmarks(jit, aot, output.aot);

      result.overheads.push({ file: name, jitNs: jitOverhead, aotNs: aotOverhead });

      for (const [benchmark, jitNs] of jit) {
        const aotNs = aot.get(benchmark) ?? Number.NaN;

        result.rows.push({
          file: name,
          name: benchmark,
          jitNs: MicroBenchRunner.subtract(jitNs, jitOverhead),
          aotNs: MicroBenchRunner.subtract(aotNs, aotOverhead),
        });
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

  // Both modes must report the same benchmarks, or a row would compare nothing
  private static assertSameBenchmarks(jit: MedianByName, aot: MedianByName, output: string): void {
    const sameNames = jit.size === aot.size && [...jit.keys()].every((name) => aot.has(name));

    if (!sameNames) throw new InvalidBenchOutputError(output);
  }

  // Noise can put a result under the loop cost; a time below zero means nothing
  private static subtract(ns: number, overhead: number): number {
    return Math.max(ns - overhead, 0);
  }

  private static async runBoth(file: string): Promise<{ jit: string; aot: string }> {
    const cwd = dirname(file);
    const executable = join(MicroBenchRunner.buildDirectory, basename(file, '.ts'));
    const jit = await MicroBenchRunner.exec(file, 'run', ['bun', file], cwd);

    await MicroBenchRunner.exec(
      file,
      'AOT build',
      ['bun', 'build', '--compile', '--aot', file, '--outfile', executable],
      cwd,
    );

    const aot = await MicroBenchRunner.exec(file, 'AOT run', [executable], cwd);

    return { jit, aot };
  }

  private static async exec(
    file: string,
    step: string,
    command: string[],
    cwd: string,
  ): Promise<string> {
    // Explicit, so a budget set after start reaches the bench process
    const run = await Bun.$`${command}`
      .cwd(cwd)
      .env({ ...process.env })
      .nothrow()
      .quiet();

    const output = run.text();

    if (run.exitCode !== 0) {
      throw new BenchFileFailedError(file, step, `${output}${run.stderr.toString()}`);
    }

    return output;
  }
}
