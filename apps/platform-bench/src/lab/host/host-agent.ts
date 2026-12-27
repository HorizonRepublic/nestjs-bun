import { timingSafeEqual } from 'node:crypto';

import type { Server } from 'bun';

import { HttpStatus } from '@nestjs/common';

import { InvalidLabOptionError } from '../errors/invalid-lab-option.error.ts';
import type { ServerHost, StartRequest } from '../types/host.ts';

/** Where an agent waits for orders, and what they have to carry. */
interface AgentOptions {
  readonly hostname: string;
  readonly port: number;
  readonly token: string;
}

/**
 * Lets the load side of another machine start, measure and stop servers here.
 *
 * It takes names of the catalog, never commands. When nobody asks for a while, it stops the
 * server, as the other side may be gone.
 */
export class HostAgent {
  /** The environment variable with the token, the same on both sides. */
  public static readonly tokenVariable = 'BENCH_AGENT_TOKEN';

  private static readonly shortestToken = 16;
  private static readonly leaseMs = 300_000;
  private static readonly loopback: readonly string[] = ['127.0.0.1', '::1', 'localhost'];

  private lease: NodeJS.Timeout | undefined;

  public constructor(private readonly host: ServerHost) {}

  /** Fails when the agent could be reached from outside with a token that is easy to guess. */
  public static checkToken({ hostname, token }: AgentOptions): void {
    const isLocal = HostAgent.loopback.includes(hostname);

    if (isLocal || token.length >= HostAgent.shortestToken) return;

    throw new InvalidLabOptionError(
      HostAgent.tokenVariable,
      'a value too short',
      `${HostAgent.shortestToken} characters or more, as the agent listens on ${hostname}`,
    );
  }

  public listen(options: AgentOptions): Server<undefined> {
    HostAgent.checkToken(options);

    const { hostname, port, token } = options;

    return Bun.serve({
      hostname,
      port,
      development: false,

      // Building the servers takes longer than the usual limit
      idleTimeout: 0,
      fetch: async (request) =>
        HostAgent.isAllowed(request, token)
          ? this.answer(request)
          : new Response('The token is wrong.', { status: HttpStatus.UNAUTHORIZED }),
    });
  }

  /** Without a space at the end when there is no token, as it would not arrive. */
  public static writeAuthorization(token: string): string {
    return `Bearer ${token}`.trim();
  }

  private static isAllowed(request: Request, token: string): boolean {
    const given = Buffer.from(request.headers.get('authorization') ?? '');
    const expected = Buffer.from(HostAgent.writeAuthorization(token));

    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  private async answer(request: Request): Promise<Response> {
    this.extendLease();

    try {
      const result = await this.carryOut(new URL(request.url).pathname, request);

      return Response.json(result ?? null);
    } catch (error) {
      return new Response(String(error), { status: HttpStatus.INTERNAL_SERVER_ERROR });
    }
  }

  private async carryOut(path: string, request: Request): Promise<unknown> {
    switch (path) {
      case '/describe':
        return this.host.describe();
      case '/prepare':
        return this.host.prepare();
      case '/free-memory':
        return this.host.readFreeMemoryMb();
      case '/start':
        // The host refuses names that it does not know
        return this.host.start(await HostAgent.readStart(request));
      case '/sample':
        return this.host.sample();
      case '/stop':
        return this.host.stop();
      default:
        throw new TypeError(`The agent has no order "${path}".`);
    }
  }

  private static async readStart(request: Request): Promise<StartRequest> {
    const order: StartRequest = JSON.parse(await request.text());

    return order;
  }

  private extendLease(): void {
    clearTimeout(this.lease);

    this.lease = setTimeout(() => {
      void this.host.stop();
    }, HostAgent.leaseMs);

    this.lease.unref();
  }
}
