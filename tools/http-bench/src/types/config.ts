import type { WrkResult } from './result.ts';

/** One server to measure: a name for the report and the command that starts it. */
export interface BenchTarget {
  name: string;
  command: string[];
}

/** One request to load-test; `script` is a wrk Lua script for requests with a body. */
export interface BenchRoute {
  name: string;
  path: string;
  headers?: Readonly<Record<string, string>>;
  script?: string;
}

/** Everything a benchmark run needs; targets are measured one at a time on `host`:`port`. */
export interface BenchConfig {
  host: string;
  port: number;
  workingDirectory: string;
  targets: BenchTarget[];
  routes: BenchRoute[];
  baseline: string;
  rounds: number;
  warmup: string;
  duration: string;
  threads: number;
  connections: number;
}

/** Options of one wrk run. */
export interface WrkOptions {
  url: string;
  duration: string;
  threads: number;
  connections: number;
  headers: Readonly<Record<string, string>>;
  script: string | undefined;
}

/** Puts load on a URL and reports what it measured; wrk by default. */
export type LoadGenerator = (options: WrkOptions) => Promise<WrkResult>;
