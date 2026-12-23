/** An answer to a client that may not connect. */
export interface Refusal {
  readonly status: number;
  readonly message?: string | undefined;
  readonly headers?: Record<string, string> | undefined;
}
