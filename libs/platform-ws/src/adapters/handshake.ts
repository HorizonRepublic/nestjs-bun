import { STATUS_CODES } from 'node:http';

import { HttpStatus, Logger } from '@nestjs/common';

import type { BunHttpRequest } from '@nestjs-bun/platform';
import type { OriginPolicy } from '@nestjs-bun/platform/internal';

import type {
  BunGatewayOptions,
  HandshakeInfo,
  VerifyCallback,
  VerifyClient,
} from '../types/options.ts';
import type { Refusal } from '../types/upgrade.ts';

/** Decides who may connect to a gateway, and with which subprotocol. */
export class Handshake {
  private static readonly protocolSeparator = ',';
  private static readonly token = /^[\w!#$%&'*+.^`|~-]+$/;

  // What Bun answers with for no subprotocol; without a header it takes the first one offered
  private static readonly noProtocol = '';

  private static readonly lowestStatus: number = HttpStatus.OK;
  private static readonly unauthorized: Refusal = { status: HttpStatus.UNAUTHORIZED };

  private static readonly forbidden: Refusal = { status: HttpStatus.FORBIDDEN };

  private readonly logger = new Logger(Handshake.name);

  public constructor(
    private readonly options: Pick<BunGatewayOptions, 'handleProtocols' | 'verifyClient'>,
  ) {}

  /** Null for a client that may connect. */
  public async refuse(request: BunHttpRequest, origins: OriginPolicy): Promise<Refusal | null> {
    try {
      if (!(await origins.allows(request))) return Handshake.forbidden;

      return await this.verify(request);
    } catch (error) {
      this.logger.error(error);

      return { status: HttpStatus.INTERNAL_SERVER_ERROR };
    }
  }

  /** Null when the client asks in a way the standard does not allow. */
  public pickProtocol(request: BunHttpRequest): string | null {
    const header = request.headers['sec-websocket-protocol'];

    if (header === undefined) return Handshake.noProtocol;

    const offered = header.split(Handshake.protocolSeparator).map((protocol) => protocol.trim());
    const unique = new Set(offered);

    if (unique.size < offered.length || !offered.every((name) => Handshake.token.test(name))) {
      return null;
    }

    if (this.options.handleProtocols === undefined) return offered[0] ?? Handshake.noProtocol;

    return this.options.handleProtocols(unique, request) || Handshake.noProtocol;
  }

  public static answer({ status, message, headers }: Refusal): Response {
    return new Response(message ?? STATUS_CODES[status] ?? null, {
      status,
      ...(headers === undefined ? {} : { headers }),
    });
  }

  private async verify(request: BunHttpRequest): Promise<Refusal | null> {
    const { verifyClient } = this.options;

    if (verifyClient === undefined) return null;

    const info: HandshakeInfo = {
      origin: request.headers['origin'],
      secure: request.secure,
      req: request,
    };

    // The "ws" package tells the two forms apart the same way
    if (verifyClient.length === 2) return Handshake.waitForCallback(verifyClient, info);

    const isAllowed = await verifyClient(info, () => undefined);

    return isAllowed ? null : Handshake.unauthorized;
  }

  // Any other cannot be sent, and the client is refused whatever it says
  private static readStatus(status: unknown): number {
    const isKnown = typeof status === 'number' && Object.hasOwn(STATUS_CODES, status);

    return isKnown && status >= Handshake.lowestStatus ? status : HttpStatus.UNAUTHORIZED;
  }

  private static waitForCallback(
    verifyClient: VerifyClient,
    info: HandshakeInfo,
  ): Promise<Refusal | null> {
    return new Promise((resolve, reject) => {
      const answer: VerifyCallback = (isAllowed, givenStatus, message, headers) => {
        const status = Handshake.readStatus(givenStatus);

        resolve(isAllowed ? null : { status, message, headers });
      };

      // An async one may fail before it calls back
      Promise.resolve(verifyClient(info, answer)).catch(reject);
    });
  }
}
