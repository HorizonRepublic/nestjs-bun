import type { CorsOptions } from '@nestjs/common';

/** The older name of "allowedHeaders", which the `cors` package still takes. */
export interface LegacyCorsOptions {
  readonly headers?: string | string[];
}

/** What a request may come from: true for every origin. */
export type AllowedOrigin = Exclude<CorsOptions['origin'], undefined | ((...rest: never) => void)>;

/** One header that is the same for every request. */
export type FixedHeader = readonly [name: string, value: string];
