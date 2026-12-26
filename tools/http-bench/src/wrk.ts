import { WrkFailedError } from './errors/wrk-failed.error.ts';
import type { WrkOptions } from './types/config.ts';
import type { WrkResult } from './types/result.ts';

/** The wrk load generator: runs it and reads its text report. */
export abstract class Wrk {
  private static readonly patterns = {
    requestsPerSecond: /Requests\/sec:\s+([\d.]+)/,
    requests: /(\d+) requests in/,
    errorResponses: /Non-2xx or 3xx responses: (\d+)/,
    socketErrors: /Socket errors: connect (\d+), read (\d+), write (\d+), timeout (\d+)/,
    p50: /\s50%\s+([\d.]+)(us|ms|s)/,
    p99: /\s99%\s+([\d.]+)(us|ms|s)/,
  };

  private static readonly unitToUs: Record<string, number> = { us: 1, ms: 1000, s: 1_000_000 };

  /** Runs wrk once; fails when wrk exits with an error or completes no requests. */
  public static async run(options: WrkOptions): Promise<WrkResult> {
    const loadArgs = [`-t${options.threads}`, `-c${options.connections}`, `-d${options.duration}`];
    const scriptArgs = options.script === undefined ? [] : ['-s', options.script];

    const headerArgs = Object.entries(options.headers).flatMap(([name, value]) => [
      '-H',
      `${name}: ${value}`,
    ]);

    const run = await Bun.$`wrk ${loadArgs} --latency ${headerArgs} ${scriptArgs} ${options.url}`
      .nothrow()
      .quiet();

    const output = run.text();
    const result = Wrk.parse(output);

    if (run.exitCode !== 0 || !(result.requests > 0)) {
      // wrk names the reason on stderr
      throw new WrkFailedError(options.url, `${output}${run.stderr.toString()}`);
    }

    return result;
  }

  /** Throughput, request count, failed requests and p50/p99 latency from wrk's text report. */
  public static parse(output: string): WrkResult {
    const { patterns } = Wrk;

    return {
      requestsPerSecond: Wrk.readNumber(output, patterns.requestsPerSecond, Number.NaN),
      requests: Wrk.readNumber(output, patterns.requests, Number.NaN),
      errorResponses:
        Wrk.readNumber(output, patterns.errorResponses, 0) + Wrk.countSocketErrors(output),
      p50Us: Wrk.readLatencyUs(output, patterns.p50),
      p99Us: Wrk.readLatencyUs(output, patterns.p99),
    };
  }

  private static readNumber(output: string, pattern: RegExp, fallback: number): number {
    const match = pattern.exec(output);
    const value = match?.[1];

    return value === undefined ? fallback : Number(value);
  }

  private static countSocketErrors(output: string): number {
    const match = Wrk.patterns.socketErrors.exec(output);
    const counts = match?.slice(1) ?? [];

    return counts.reduce((total, count) => total + Number(count), 0);
  }

  private static readLatencyUs(output: string, pattern: RegExp): number {
    const match = pattern.exec(output);
    const [, value, unit] = match ?? [];

    if (value === undefined || unit === undefined) return Number.NaN;

    const unitFactor = Wrk.unitToUs[unit] ?? Number.NaN;

    return Number(value) * unitFactor;
  }
}
