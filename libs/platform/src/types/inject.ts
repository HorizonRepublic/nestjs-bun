import type { Readable } from 'node:stream';

import type { BunHttpHeaders, RequestServer } from './request.ts';

/**
 * A value of the query, or several under one name.
 *
 * @publicApi
 */
export type InjectQueryValue = string | number | boolean | readonly (string | number | boolean)[];

/**
 * Parameters of the query string, or the string itself.
 *
 * @publicApi
 */
export type InjectQuery = string | Readonly<Record<string, InjectQueryValue>>;

/**
 * A URL in parts, as `inject()` takes it.
 *
 * @publicApi
 */
export interface InjectUrl {
  readonly pathname: string;
  readonly protocol?: string;
  readonly hostname?: string;
  readonly port?: string | number;
  readonly search?: string;
  readonly query?: InjectQuery;
}

/**
 * Headers of an injected request, by name; a list sends one header several times.
 *
 * @publicApi
 */
export type InjectHeaders = Readonly<
  Record<string, string | number | readonly (string | number)[] | undefined>
>;

/**
 * A cookie to send; one with a path goes only to what is below it.
 *
 * @publicApi
 */
export interface InjectCookie {
  readonly name: string;
  readonly value: string | number;
  readonly path?: string | undefined;
}

/**
 * By name, or as the `cookies` of an earlier answer.
 *
 * @publicApi
 */
export type InjectCookies =
  | Readonly<Record<string, string | number | Omit<InjectCookie, 'name'>>>
  | readonly InjectCookie[];

/**
 * What `app.inject()` sends.
 *
 * @publicApi
 */
export interface InjectOptions {
  readonly url?: string | InjectUrl;

  /** Same as `url`. */
  readonly path?: string | InjectUrl;

  /** GET unless given. */
  readonly method?: string;

  /** Added to the query of the URL. */
  readonly query?: InjectQuery;
  readonly headers?: InjectHeaders;
  readonly cookies?: InjectCookies;

  /** Text, bytes, a stream, a `Blob` or `FormData`; anything else goes as JSON. */
  readonly payload?: unknown;

  /** Same as `payload`. */
  readonly body?: unknown;

  /** The Host header, unless `headers` have one. */
  readonly authority?: string;

  /** The address of the client; 127.0.0.1 unless given. */
  readonly remoteAddress?: string;

  /** False waits for `end()` or `await`. */
  readonly autoStart?: boolean;
}

/**
 * A cookie of an answer; attributes it was not sent with are missing.
 *
 * @publicApi
 */
export interface InjectedCookie {
  name: string;
  value: string;
  path?: string;
  domain?: string;
  expires?: Date;
  maxAge?: number;
  secure?: boolean;
  httpOnly?: boolean;
  partitioned?: boolean;
  sameSite?: string;
  priority?: string;
}

/**
 * What `app.inject()` answers with.
 *
 * @publicApi
 */
export interface InjectResponse {
  readonly statusCode: number;
  readonly statusMessage: string;
  readonly headers: BunHttpHeaders;

  /** The body as text. */
  readonly body: string;

  /** Same as `body`. */
  readonly payload: string;
  readonly rawPayload: Buffer;
  readonly cookies: InjectedCookie[];

  // oxlint-disable-next-line typescript/no-explicit-any, typescript/no-unnecessary-type-parameters -- as light-my-request types it
  json<T = any>(this: void): T;
  stream(this: void): Readable;
}

/** Hands an injected request to the adapter. */
export type InjectDispatch = (request: Request, server: RequestServer) => Promise<Response>;
