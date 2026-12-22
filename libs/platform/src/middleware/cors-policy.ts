import { HttpStatus, RequestMethod } from '@nestjs/common';
import type { CorsOptions } from '@nestjs/common';

import type { BunHttpRequest } from '../adapters/bun-http-request.ts';
import type { BunHttpResponse } from '../adapters/bun-http-response.ts';
import { HttpHeader } from '../adapters/utils/http-header.ts';
import { VaryHeader } from '../adapters/utils/vary-header.ts';
import type { AllowedOrigin, CorsCallback, FixedHeader } from '../types/cors.ts';
import type { NextFunction } from '../types/route.ts';
import { CallbackOnce } from './callback-once.ts';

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

  private readonly options: CorsOptions;

  /** On every answer. */
  private readonly fixed: readonly FixedHeader[];

  /** On the answer to a preflight only. */
  private readonly fixedPreflight: readonly FixedHeader[];

  public constructor(options: CorsOptions = {}) {
    // An origin that is set to undefined turns CORS off, as in the package
    this.options = { ...CorsPolicy.defaults, ...options };

    const { credentials, exposedHeaders, methods, allowedHeaders, maxAge } = this.options;

    this.fixed = CorsPolicy.listFixed([
      [HttpHeader.allowCredentials, credentials === true ? 'true' : ''],
      [HttpHeader.exposeHeaders, exposedHeaders],
    ]);

    this.fixedPreflight = CorsPolicy.listFixed([
      [HttpHeader.allowMethods, methods],
      [HttpHeader.allowHeaders, allowedHeaders],
      [HttpHeader.maxAge, maxAge],
    ]);
  }

  private static listFixed(
    headers: readonly (readonly [string, string | string[] | number | undefined])[],
  ): FixedHeader[] {
    return headers
      .map(([name, value]): FixedHeader => [name, String(value ?? '')])
      .filter(([, value]) => value !== '');
  }

  public apply(request: BunHttpRequest, response: BunHttpResponse, next: NextFunction): void {
    const { origin } = this.options;

    if (typeof origin !== 'function') {
      this.answer(origin, request, response, next);

      return;
    }

    const answer: CorsCallback<AllowedOrigin> = (error, allowed) => {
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
    if (origin === undefined || origin === false || origin === '') {
      next();

      return;
    }

    CorsPolicy.allowOrigin(origin, request, response);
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

    return typeof allowed === 'string' ? origin === allowed : allowed;
  }

  private static setHeaders(response: BunHttpResponse, headers: readonly FixedHeader[]): void {
    for (const [name, value] of headers) response.setHeader(name, value);
  }

  private answerPreflight(
    request: BunHttpRequest,
    response: BunHttpResponse,
    next: NextFunction,
  ): void {
    const { allowedHeaders = '', preflightContinue, optionsSuccessStatus } = this.options;

    CorsPolicy.setHeaders(response, this.fixedPreflight);

    // Not set: whatever the browser asks for
    if (allowedHeaders === '') {
      const asked = request.headers[HttpHeader.requestHeaders] ?? '';

      VaryHeader.add(response, 'Access-Control-Request-Headers');

      if (asked !== '') response.setHeader(HttpHeader.allowHeaders, asked);
    }

    if (preflightContinue === true) {
      next();

      return;
    }

    response.status(optionsSuccessStatus ?? HttpStatus.NO_CONTENT).end();
  }
}
