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

  /** Only for a page whose origin was checked; what middleware has set stays. */
  public static addTo(headers: Headers, request: BunHttpRequest, cors: ReadCors['headers']): void {
    if (cors === undefined) return;

    const { origin } = request.headers;
    const isAny = cors.origin === CorsHeaders.anyOrigin;

    if (!isAny) headers.append('vary', 'Origin');

    if (origin === undefined) return;

    const allowed = {
      [CorsHeaders.allowOrigin]: isAny ? CorsHeaders.anyOrigin : origin,
      ...(cors.credentials ? { 'access-control-allow-credentials': 'true' } : {}),
      ...(cors.exposedHeaders === undefined
        ? {}
        : { 'access-control-expose-headers': [cors.exposedHeaders].flat().join(',') }),
    };

    for (const [name, value] of Object.entries(allowed)) {
      if (!headers.has(name)) headers.set(name, value);
    }
  }
}
