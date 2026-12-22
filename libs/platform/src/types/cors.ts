import type { CorsOptions } from '@nestjs/common';

/** What a request may come from: true for every origin. */
export type AllowedOrigin = Exclude<CorsOptions['origin'], undefined | ((...rest: never) => void)>;

/** One header that is the same for every request. */
export type FixedHeader = readonly [name: string, value: string];
