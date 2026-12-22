import type { CorsOptions } from '@nestjs/common';

/** What a request may come from: true for every origin. */
export type AllowedOrigin = Exclude<CorsOptions['origin'], undefined | ((...rest: never) => void)>;

/** What an origin function or options delegate calls, once, with its answer. */
export type CorsCallback<Value> = (error: Error | null, value?: Value) => void;

/** One header that is the same for every request. */
export type FixedHeader = readonly [name: string, value: string];
