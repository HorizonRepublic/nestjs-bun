import type { SideReport } from './result.ts';

/** Limits of a child process; null for none. */
export interface ProcessLimits {
  /** A list of cores as taskset takes it, such as "0-1,4". */
  readonly cores: string | null;
  readonly nice: number | null;

  /** A process that takes more is killed, and the measurement is invalid. */
  readonly memoryMb: number | null;
}

/** Which server to start, by names, so that an agent runs nothing else. */
export interface StartRequest {
  readonly target: string;
  readonly app: string;

  /** The path that is asked until it is answered. */
  readonly probePath: string;
  readonly limits: ProcessLimits;
}

export interface StartedServer {
  readonly host: string;
  readonly port: number;

  /** From the start of the process to its first answer. */
  readonly startMs: number;
}

/** CPU time of a machine since its start, in seconds over all cores. */
export interface MachineCpu {
  readonly busy: number;
  readonly total: number;
  readonly steal: number | null;
}

/** The server and its machine at one moment. */
export interface HostSample {
  /** Why the server is gone, or null while it runs. */
  readonly exitReason: string | null;
  readonly cpuSeconds: number;
  readonly memoryMb: number;
  readonly peakMemoryMb: number;
  readonly machine: MachineCpu;
  readonly loadAverage: number;
}

/** The side that runs the servers: this machine, or another one through its agent. */
export interface ServerHost {
  describe(): Promise<SideReport>;

  /** Builds the servers. */
  prepare(): Promise<void>;

  /** Null where the system does not tell. */
  readFreeMemoryMb(): Promise<number | null>;
  start(request: StartRequest): Promise<StartedServer>;
  sample(): Promise<HostSample>;
  stop(): Promise<void>;
}
