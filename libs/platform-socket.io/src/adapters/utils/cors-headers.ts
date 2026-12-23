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

  /** Only for a page whose origin was checked. */
  public static addTo(headers: Headers, request: BunHttpRequest, cors: ReadCors['headers']): void {
    if (cors === undefined || headers.has(CorsHeaders.allowOrigin)) return;

    const { origin } = request.headers;
    const isAny = cors.origin === CorsHeaders.anyOrigin;

    if (!isAny) headers.append('vary', 'Origin');
    if (origin === undefined) return;

    headers.set(CorsHeaders.allowOrigin, isAny ? CorsHeaders.anyOrigin : origin);

    if (cors.credentials) headers.set('access-control-allow-credentials', 'true');

    if (cors.exposedHeaders !== undefined) {
      headers.set('access-control-expose-headers', [cors.exposedHeaders].flat().join(','));
    }
  }
}
