import { types } from 'node:util';

import { HttpStatus, RequestMethod } from '@nestjs/common';
import type { CorsOptions } from '@nestjs/common';

import type { BunHttpRequest } from '../adapters/bun-http-request.ts';
import type { BunHttpResponse } from '../adapters/bun-http-response.ts';
import { CallbackOnce } from '../adapters/utils/callback-once.ts';
import { HttpHeader } from '../adapters/utils/http-header.ts';
import { OptionNames } from '../adapters/utils/option-names.ts';
import { VaryHeader } from '../adapters/utils/vary-header.ts';
import { InvalidAdapterOptionError } from '../errors/invalid-adapter-option.error.ts';
import type { Callback } from '../types/callback.ts';
import type { AllowedOrigin, FixedHeader, LegacyCorsOptions } from '../types/cors.ts';
import type { NextFunction } from '../types/route.ts';

/**
 * One set of CORS options, applied as the `cors` package does.
 *
 * Why: most headers are the same for every request, so they are worked out once.
 */
export class CorsPolicy {
  private static readonly anyOrigin = '*';
  private static readonly preflightMethod: string = RequestMethod[RequestMethod.OPTIONS];

  private static readonly defaults: CorsOptions = {
    origin: CorsPolicy.anyOrigin,
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE',
    optionsSuccessStatus: HttpStatus.NO_CONTENT,
  };

  private static readonly names = new OptionNames<CorsOptions & LegacyCorsOptions>('enableCors()', {
    origin: true,
    methods: true,
    allowedHeaders: true,
    headers: true,
    exposedHeaders: true,
    credentials: true,
    maxAge: true,
    preflightContinue: true,
    optionsSuccessStatus: true,
  });

  /** On every answer. */
  private readonly fixed: readonly FixedHeader[];

  /** On the answer to a preflight only. */
  private readonly fixedPreflight: readonly FixedHeader[];
  private readonly reflectsHeaders: boolean;
  private readonly preflightStatus: number;
  private readonly options: CorsOptions;

  public constructor(given?: CorsOptions | null) {
    CorsPolicy.assertObject(given);
    this.options = given ?? {};

    const { options } = this;

    // A mistyped "origin" would let in the pages of every site
    CorsPolicy.names.assertKnown(options);

    const { methods, optionsSuccessStatus } = { ...CorsPolicy.defaults, ...options };

    // The package still takes the older name, and ignoring it would allow every header
    const legacyHeaders = CorsPolicy.readLegacyHeaders(options);
    const allowedHeaders = [options.allowedHeaders, legacyHeaders].find(Boolean);

    this.reflectsHeaders = !allowedHeaders;
    this.preflightStatus = optionsSuccessStatus ?? HttpStatus.NO_CONTENT;

    this.fixed = CorsPolicy.listFixed([
      [HttpHeader.allowCredentials, options.credentials === true ? 'true' : ''],
      [HttpHeader.exposeHeaders, options.exposedHeaders],
    ]);

    this.fixedPreflight = CorsPolicy.listFixed([
      [HttpHeader.allowMethods, methods],
      [HttpHeader.allowHeaders, allowedHeaders],
      [HttpHeader.maxAge, CorsPolicy.readMaxAge(options.maxAge)],
    ]);
  }

  // The "cors" package takes true and false for no options, which lets in every origin
  private static assertObject(given: unknown): void {
    if (typeof given === 'object' || given === undefined) return;

    throw new InvalidAdapterOptionError('cors', given, 'an object, such as { origin: true }');
  }

  // Configuration often gives it as text
  private static readMaxAge(maxAge: unknown): string {
    return typeof maxAge === 'number' || typeof maxAge === 'string' ? String(maxAge) : '';
  }

  // In a list, also when nothing is left: an empty text would allow every header
  private static readLegacyHeaders(options: object): string[] | undefined {
    const headers: unknown = Reflect.get(options, 'headers');

    if (!headers) return undefined;
    if (Array.isArray(headers)) return [headers.join(',')];

    return [typeof headers === 'string' ? headers : ''];
  }

  private static listFixed(
    headers: readonly (readonly [string, string | string[] | undefined])[],
  ): FixedHeader[] {
    // False is what `isEnabled && [...]` leaves
    return headers
      .map(([name, value]): FixedHeader => [name, value ? String(value) : ''])
      .filter(([, value]) => value !== '');
  }

  public apply(request: BunHttpRequest, response: BunHttpResponse, next: NextFunction): void {
    // Read each time: an application may replace its list. Set to undefined, it turns CORS off
    const { origin } = Object.hasOwn(this.options, 'origin') ? this.options : CorsPolicy.defaults;

    if (typeof origin !== 'function') {
      this.answer(origin, request, response, next);

      return;
    }

    const answer: Callback<AllowedOrigin> = (error, allowed) => {
      if (error) next(error);
      else this.answer(allowed, request, response, next);
    };

    CallbackOnce.run(origin, request.headers[HttpHeader.origin], answer);
  }

  private answer(
    origin: AllowedOrigin | undefined,
    request: BunHttpRequest,
    response: BunHttpResponse,
    next: NextFunction,
  ): void {
    if (!origin) {
      next();

      return;
    }

    // oxlint-disable-next-line typescript/no-unnecessary-type-conversion -- the types know no String object
    const allowed = types.isStringObject(origin) ? String(origin) : origin;

    CorsPolicy.allowOrigin(allowed, request, response);

    CorsPolicy.setHeaders(response, this.fixed);

    if (request.method.toUpperCase() === CorsPolicy.preflightMethod) {
      this.answerPreflight(request, response, next);
    } else {
      next();
    }
  }

  private static allowOrigin(
    allowed: AllowedOrigin,
    request: BunHttpRequest,
    response: BunHttpResponse,
  ): void {
    if (allowed === CorsPolicy.anyOrigin) {
      response.setHeader(HttpHeader.allowOrigin, allowed);

      return;
    }

    const origin = request.headers[HttpHeader.origin];

    // One origin is named even to others: a browser compares it itself
    if (typeof allowed === 'string') {
      response.setHeader(HttpHeader.allowOrigin, allowed);
    } else if (origin !== undefined && origin !== '' && CorsPolicy.isAllowed(origin, allowed)) {
      response.setHeader(HttpHeader.allowOrigin, origin);
    }

    VaryHeader.add(response, 'Origin');
  }

  private static isAllowed(origin: string, allowed: AllowedOrigin): boolean {
    if (Array.isArray(allowed)) return allowed.some((one) => CorsPolicy.isAllowed(origin, one));

    // Not test(): with the "g" flag it would remember the last request
    if (allowed instanceof RegExp) return origin.search(allowed) !== -1;

    // Nothing but true: a String object would let everyone in
    return allowed === true || origin === allowed;
  }

  private static setHeaders(response: BunHttpResponse, headers: readonly FixedHeader[]): void {
    for (const [name, value] of headers) response.setHeader(name, value);
  }

  private answerPreflight(
    request: BunHttpRequest,
    response: BunHttpResponse,
    next: NextFunction,
  ): void {
    CorsPolicy.setHeaders(response, this.fixedPreflight);

    // Not set: whatever the browser asks for
    if (this.reflectsHeaders) {
      const asked = request.headers[HttpHeader.requestHeaders] ?? '';

      VaryHeader.add(response, 'Access-Control-Request-Headers');

      if (asked !== '') response.setHeader(HttpHeader.allowHeaders, asked);
    }

    if (this.options.preflightContinue) {
      next();

      return;
    }

    response.status(this.preflightStatus).end();
  }
}
