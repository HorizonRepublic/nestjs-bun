/** A connection that has carried its answer, and that somebody may still watch. */
export interface IdleConnection {
  /** Then nothing comes over it any more. */
  readonly hasServerStopped: boolean;

  /** Whether somebody still waits for its end. */
  readonly isAwaited: boolean;

  /** Nobody waits any more; it may be added again. */
  leaveIdle(): void;

  endIdle(): void;

  /** Runs outside the async context of the request. */
  runOutside(act: () => void): void;
}
