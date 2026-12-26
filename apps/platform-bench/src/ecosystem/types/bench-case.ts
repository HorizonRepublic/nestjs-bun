import type { BenchRoute } from '@repo/http-bench';

/** The request that a package is measured with. */
export interface BenchCase {
  readonly route: Omit<BenchRoute, 'name'>;

  /** Loaded before the server, for a package that has to come first. */
  readonly preload?: string;
}
