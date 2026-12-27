import type { ClientAction, ClientProtocol } from './scenario.ts';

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

/** Clients of WebSocket, Socket.IO or server-sent events. */
export interface ClientJob {
  readonly kind: 'clients';
  readonly host: string;
  readonly port: number;
  readonly protocol: ClientProtocol;
  readonly action: ClientAction;
  readonly clients: number;

  /** New connections in one phase at most: a closed one keeps its port for a while. */
  readonly maxConnections: number;
}

export type LoadJob = HttpJob | ClientJob;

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

/** What a generator did in one phase; latencies are in microseconds. */
export interface LoadOutcome {
  readonly operations: number;
  readonly seconds: number;
  readonly errors: number;
  readonly problems: readonly string[];
  readonly latency: Percentiles;
  readonly cpuSeconds: number;
  readonly threads: number;

  /** Bytes received, where the generator does not compare bodies itself. */
  readonly receivedBytes: number | null;
}

/** Load on one server, from the first connection to the last check. */
export interface LoadSession {
  open(): Promise<void>;
  run(durationMs: number): Promise<LoadOutcome>;

  /** Checks that need more traffic, such as a sign of life from quiet clients. */
  finish(): Promise<readonly string[]>;
  close(): Promise<void>;
}

/** Orders to a worker of the built-in generator. */
export type WorkerOrder =
  | { readonly type: 'open'; readonly job: LoadJob }
  | { readonly type: 'run'; readonly durationMs: number }
  | { readonly type: 'finish' };

export type WorkerReply =
  | { readonly type: 'ready' }
  | { readonly type: 'opened' }
  | { readonly type: 'counts'; readonly counts: WorkerCounts }
  | { readonly type: 'finished'; readonly problems: readonly string[] }
  | { readonly type: 'failed'; readonly reason: string };
