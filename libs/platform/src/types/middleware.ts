/** How a request leaves the middleware. */
export interface MiddlewareExits {
  /** Every middleware called next(). */
  pass(): void;

  /** One called next() with an error or with "router". */
  stop(error: unknown): void;

  /** One threw or rejected. */
  fail(error: unknown): void;
}
