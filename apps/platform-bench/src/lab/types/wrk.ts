/** What wrk reports at its end, latencies in microseconds. */
export interface WrkSummary {
  readonly requests: number;
  readonly bytes: number;
  readonly microseconds: number;
  readonly socketErrors: number;
  readonly statusErrors: number;
  readonly p50: number;
  readonly p90: number;
  readonly p99: number;
  readonly p999: number;
}
