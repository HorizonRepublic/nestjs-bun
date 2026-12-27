/** Limits of a child process; null for none. */
export interface ProcessLimits {
  /** A list of cores as taskset takes it, such as "0-1,4". */
  readonly cores: string | null;
  readonly nice: number | null;

  /** A process that takes more is killed, and the measurement is invalid. */
  readonly memoryMb: number | null;
}
