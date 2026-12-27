/** Requests over connections that stay open. */
export interface HttpJob {
  readonly kind: 'http';
  readonly host: string;
  readonly port: number;

  /** The whole request as it goes over the wire. */
  readonly request: Uint8Array;
  readonly expectedStatus: number;

  /** The body as it was on the wire when the answer was checked. */
  readonly expectedBody: Uint8Array;
  readonly connections: number;
  readonly pipelining: number;

  /** Requests per second, or null for as many as possible. */
  readonly rate: number | null;
}

/** Counts of a latency histogram by the index of their bucket. */
export type HistogramCounts = readonly (readonly [bucket: number, count: number])[];

/** What one worker did in one phase. */
export interface WorkerCounts {
  readonly operations: number;
  readonly seconds: number;
  readonly errors: number;
  readonly problems: readonly string[];
  readonly histogram: HistogramCounts;
  readonly cpuSeconds: number;
}

export interface Percentiles {
  readonly p50: number;
  readonly p90: number;
  readonly p99: number;
  readonly p999: number;
}
