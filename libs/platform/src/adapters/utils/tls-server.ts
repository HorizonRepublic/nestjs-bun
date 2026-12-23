import type { BunHttpServer } from '../bun-http-server.ts';

/**
 * Lets a server pass for one of `node:https`.
 *
 * Why: Nest and supertest pick "https" by `instanceof`, and inheriting would bring broken methods.
 */
export abstract class TlsServer {
  public static present(server: BunHttpServer): BunHttpServer {
    // Loaded here, as most applications serve plain HTTP
    const { Server } = process.getBuiltinModule('node:https');

    // oxlint-disable-next-line no-restricted-globals -- slow, but no request goes through it
    return new Proxy(server, { getPrototypeOf: () => Server.prototype });
  }
}
