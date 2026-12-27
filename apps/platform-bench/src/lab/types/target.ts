/** The HTTP adapters of Nest, by the names that `BenchAdapters` knows. */
export type NestPlatform = 'bun' | 'node' | 'express' | 'fastify';

type LabRuntime = 'bun' | 'node' | 'executable';

/** One server to measure: which file of the build runs on what. */
export interface LabTarget {
  readonly name: string;
  readonly about: string;
  readonly runtime: LabRuntime;
  readonly file: string;
  readonly platform?: NestPlatform;

  /** The applications it has; all of them when missing. */
  readonly apps?: readonly string[];
}
