import type { BunHttpRequest } from '@nestjs-bun/platform';

import type { ReadCors } from '../../types/engine.ts';

/**
 * Tells a browser that its page may read an answer of middleware.
 *
 * Why: the engine does so for its own answers only, and a 401 would look like a broken network.
 */
export abstract class CorsHeaders {
  private static readonly anyOrigin = '*';
  private static readonly allowOrigin = 'access-control-allow-origin';
  private static readonly exposeHeaders = 'access-control-expose-headers';

  /** Only for a page whose origin was checked; what middleware has set stays. */
  public static addTo(headers: Headers, request: BunHttpRequest, cors: ReadCors['headers']): void {
    if (cors === undefined) return;

    if (cors.origin === CorsHeaders.anyOrigin) {
      CorsHeaders.allow(headers, CorsHeaders.anyOrigin, cors);

      return;
    }

    const { origin } = request.headers;

    if (!/\borigin\b/i.test(headers.get('vary') ?? '')) headers.append('vary', 'Origin');
    if (origin !== undefined) CorsHeaders.allow(headers, origin, cors);
  }

  private static allow(
    headers: Headers,
    origin: string,
    { credentials, exposedHeaders }: NonNullable<ReadCors['headers']>,
  ): void {
    if (!headers.has(CorsHeaders.allowOrigin)) headers.set(CorsHeaders.allowOrigin, origin);

    // Browsers refuse credentials next to another origin
    if (credentials && headers.get(CorsHeaders.allowOrigin) === origin) {
      headers.set('access-control-allow-credentials', 'true');
    }

    if (exposedHeaders !== undefined && !headers.has(CorsHeaders.exposeHeaders)) {
      headers.set(CorsHeaders.exposeHeaders, [exposedHeaders].flat().join(','));
    }
  }
}
