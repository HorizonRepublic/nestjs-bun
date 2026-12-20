/** An example server started by the e2e suite. */
export interface RunningExample {
  origin: string;
  pid: number;

  /** From spawning the process to its first answered request. */
  startupMs: number;

  stop(): Promise<void>;
}
