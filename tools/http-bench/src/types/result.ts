/** What one wrk run reports. Latencies are in microseconds. */
export interface WrkResult {
  requestsPerSecond: number;
  requests: number;
  errorResponses: number;
  p50Us: number;
  p99Us: number;
}

/** One measured route of one target in one round. */
export interface BenchSample extends WrkResult {
  cpuUsPerRequest: number;
  rssMb: number;
}

/** Samples of one target and route across rounds. */
export type BenchSamples = Map<string, Map<string, BenchSample[]>>;

/** One line of the report: medians across rounds. */
export interface ReportRow {
  target: string;
  route: string;
  requestsPerSecond: number;
  relativeToBaseline: number;
  p50Us: number;
  p99Us: number;
  cpuUsPerRequest: number;
  rssMb: number;
  errorResponses: number;
}
