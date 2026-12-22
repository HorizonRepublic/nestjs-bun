/** Median time of one benchmark, measuring loop excluded. */
export interface MicroBenchRow {
  file: string;
  name: string;
  ns: number;
}

/** What the measuring loop itself cost in one bench file, subtracted from its rows. */
interface MeasuringOverhead {
  file: string;
  ns: number;
}

/** Rows of every bench file and the loop cost taken out of them. */
export interface MicroBenchResult {
  rows: MicroBenchRow[];
  overheads: MeasuringOverhead[];
}

/** Median nanoseconds per benchmark name, as one run of a bench file reports them. */
export type MedianByName = Map<string, number>;

/** Runs one bench file and gives its output; the real one spawns a process, tests pass a fake. */
export type BenchFileRunner = (file: string) => Promise<string>;

/** One benchmark of a bench file: its name and the function measured. */
export interface Benchmark {
  name: string;
  fn(this: void): unknown;
}
