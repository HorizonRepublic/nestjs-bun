import type { BunHttpServer } from '@nestjs-bun/platform';

/** Tells the HTTP server of BunAdapter from others, also when two copies of the package are installed. */
export abstract class BunServerGuard {
  public static accepts(server: unknown): server is BunHttpServer {
    return typeof server === 'object' && server !== null && 'handleGateways' in server;
  }
}
