import type { AsyncLocalStorage } from 'node:async_hooks';

/** An answer to a client that may not connect. */
export interface Refusal {
  readonly status: number;
  readonly message?: string | undefined;
  readonly headers?: Record<string, string> | undefined;
}

/** What the check of a handshake has come to. */
export interface Verdict {
  /** Null for a client that may connect. */
  readonly refusal: Refusal | null;

  /** Runs in the async context in which the application has let the client in. */
  readonly runInScope: ReturnType<typeof AsyncLocalStorage.snapshot>;
}
