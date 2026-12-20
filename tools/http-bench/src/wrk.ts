import { WrkFailedError } from './errors/wrk-failed.error.ts';
import type { WrkOptions } from './types/config.ts';
import type { WrkResult } from './types/result.ts';

const patterns = {
  requestsPerSecond: /Requests\/sec:\s+([\d.]+)/,
  requests: /(\d+) requests in/,
  errorResponses: /Non-2xx or 3xx responses: (\d+)/,
  socketErrors: /Socket errors: connect (\d+), read (\d+), write (\d+), timeout (\d+)/,
  p50: /\s50%\s+([\d.]+)(us|ms|s)/,
  p99: /\s99%\s+([\d.]+)(us|ms|s)/,
};

const unitToUs: Record<string, number> = { us: 1, ms: 1000, s: 1_000_000 };

/** Runs wrk once; fails when wrk exits with an error or completes no requests. */
export const runWrk = async (options: WrkOptions): Promise<WrkResult> => {
  const loadArgs = [`-t${options.threads}`, `-c${options.connections}`, `-d${options.duration}`];
  const scriptArgs = options.script === undefined ? [] : ['-s', options.script];

  const run = await Bun.$`wrk ${loadArgs} --latency ${scriptArgs} ${options.url}`.nothrow().quiet();
  const output = run.text();
  const result = parseWrkOutput(output);

  if (run.exitCode !== 0 || !(result.requests > 0)) throw new WrkFailedError(options.url, output);

  return result;
};

/** Reads throughput, request count, failed requests and p50/p99 latency from wrk's text report. */
export const parseWrkOutput = (output: string): WrkResult => ({
  requestsPerSecond: readNumber(output, patterns.requestsPerSecond, Number.NaN),
  requests: readNumber(output, patterns.requests, Number.NaN),
  errorResponses: readNumber(output, patterns.errorResponses, 0) + countSocketErrors(output),
  p50Us: readLatencyUs(output, patterns.p50),
  p99Us: readLatencyUs(output, patterns.p99),
});

const readNumber = (output: string, pattern: RegExp, fallback: number): number => {
  const match = pattern.exec(output);
  const value = match?.[1];

  return value === undefined ? fallback : Number(value);
};

const countSocketErrors = (output: string): number => {
  const match = patterns.socketErrors.exec(output);
  const counts = match?.slice(1) ?? [];

  return counts.reduce((total, count) => total + Number(count), 0);
};

const readLatencyUs = (output: string, pattern: RegExp): number => {
  const match = pattern.exec(output);
  const [, value, unit] = match ?? [];

  if (value === undefined || unit === undefined) return Number.NaN;

  const unitFactor = unitToUs[unit] ?? Number.NaN;

  return Number(value) * unitFactor;
};
