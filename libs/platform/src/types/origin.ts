import type { BunHttpRequest } from '../adapters/bun-http-request.ts';

/** Decides about one origin; nothing but `true` lets it in. */
export type OriginCheck = (origin: string, request: BunHttpRequest) => boolean | Promise<boolean>;

/** Origins whose pages may connect besides those of the own host; "*" for every page. */
export type AllowedOrigins = string | RegExp | readonly (string | RegExp)[] | OriginCheck;
