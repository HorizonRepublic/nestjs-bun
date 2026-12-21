/** Median time of one benchmark, measuring loop excluded, under the JIT and in an AOT executable. */
export interface MicroBenchRow {
  file: string;
  name: string;
  jitNs: number;
  aotNs: number;
}

/** What the measuring loop itself cost in one bench file, subtracted from its rows. */
export interface MeasuringOverhead {
  file: string;
  jitNs: number;
  aotNs: number;
}

/** Rows of every bench file and the loop cost taken out of them. */
export interface MicroBenchResult {
  rows: MicroBenchRow[];
  overheads: MeasuringOverhead[];
}

/** Median nanoseconds per benchmark name, as one run of a bench file reports them. */
export type MedianByName = Map<string, number>;

/** Runs one bench file in both modes; the real one spawns processes, tests pass a fake. */
export type BenchFileRunner = (file: string) => Promise<{ jit: string; aot: string }>;

/** One benchmark of a bench file: its name and the function measured. */
export interface Benchmark {
  name: string;
  fn(this: void): unknown;
}
