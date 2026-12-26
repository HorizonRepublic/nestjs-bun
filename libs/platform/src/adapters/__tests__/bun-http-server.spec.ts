import { Logger } from '@nestjs/common';

import { ServerAlreadyListeningError } from '../../errors/server-already-listening.error.ts';
import { Loopback } from '../../testing/loopback.ts';
import type { BunServeHandlers, GatewayHandler } from '../../types/http-server.ts';
import { BunHttpServer } from '../bun-http-server.ts';
import { TimeLimits } from '../utils/time-limits.ts';

const handlers: BunServeHandlers = {
  readTls: () => null,
  limits: new TimeLimits(),
  shutdownTimeout: BunHttpServer.defaultShutdownTimeout,
  readMaxBodySize: () => 0,
  buildRoutes: () => ({}),
  fetch: () => Promise.resolve(new Response('fallback')),
};

describe('BunHttpServer', () => {
  it('has no address before it listens', () => {
    // Given
    const sut = new BunHttpServer(handlers);

    // Then
    expect(sut.listening).toBe(false);
    expect(sut.address()).toBeNull();
  });

  it('takes the timeouts by the names of Node', () => {
    // Given
    const sut = new BunHttpServer({ ...handlers, limits: new TimeLimits() });

    // When
    sut.keepAliveTimeout = 65_000;
    sut.requestTimeout = 0;

    // Then
    expect(sut.keepAliveTimeout).toBe(65_000);
    expect(sut.requestTimeout).toBe(0);

    expect(() => {
      sut.keepAliveTimeout = 256_000;
    }).toThrow('keepAliveTimeout');
  });

  it('refuses limits that Bun does not have, but for none', () => {
    // Given
    const sut = new BunHttpServer(handlers);

    // When
    Object.assign(sut, { maxConnections: Infinity, maxRequestsPerSocket: 0 });
    Object.assign(sut, { maxConnections: undefined, maxRequestsPerSocket: null });

    // Then
    expect([sut.maxConnections, sut.maxRequestsPerSocket]).toEqual([undefined, 0]);
    expect(() => Object.assign(sut, { maxConnections: 100 })).toThrow('maxConnections');
    expect(() => Object.assign(sut, { maxConnections: 0 })).toThrow('maxConnections');
    expect(() => Object.assign(sut, { maxRequestsPerSocket: 10 })).toThrow('maxRequestsPerSocket');
    expect(() => sut.setTimeout(NaN)).toThrow('timeout');
  });

  it('keeps the limit of silent connections whatever setTimeout() says', () => {
    // Given
    const sut = new BunHttpServer({ ...handlers, limits: new TimeLimits() });
    const before = [sut.keepAliveTimeout, sut.requestTimeout];

    // When
    sut.setTimeout(600_000);
    sut.timeout = 0;

    // Then
    expect([sut.keepAliveTimeout, sut.requestTimeout]).toEqual(before);
    expect(sut.timeout).toBe(0);
  });

  it('warns about a headersTimeout that is shorter than what Bun keeps', () => {
    // Given
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const sut = new BunHttpServer({ ...handlers, limits: new TimeLimits() });

    // When
    sut.headersTimeout = 60_000;
    const callsBefore = warn.mock.calls.length;

    sut.headersTimeout = 2000;

    const calls = warn.mock.calls.length;

    warn.mockRestore();

    // Then
    expect([callsBefore, calls]).toEqual([0, 1]);
    expect(sut.headersTimeout).toBe(sut.keepAliveTimeout);
  });

  it('warns whichever of the two limits comes first', () => {
    // Given
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const sut = new BunHttpServer({ ...handlers, limits: new TimeLimits() });

    // When
    sut.headersTimeout = 20_000;
    sut.keepAliveTimeout = 65_000;

    const calls = warn.mock.calls.length;

    warn.mockRestore();

    // Then
    expect(calls).toBe(1);
  });

  it('serves requests and reports its address once listening', async () => {
    // Given
    const sut = new BunHttpServer(handlers);

    // When
    await Loopback.listen(sut);

    // Then
    const address = sut.address();

    expect(sut.listening).toBe(true);
    expect(address).toMatchObject({ address: Loopback.host, family: 'IPv4' });
    expect(await (await fetch(Loopback.buildOrigin(sut))).text()).toBe('fallback');

    await Loopback.close(sut);
  });

  it('takes one gateway handler, and only before it listens', async () => {
    // Given
    const gateways: GatewayHandler = {
      websocket: {},
      owns: () => true,
      serves: () => true,
      handle: () => Promise.resolve(undefined),
    };

    const taken = new BunHttpServer(handlers);
    const listening = new BunHttpServer(handlers);

    taken.handleGateways(gateways);
    await Loopback.listen(listening);

    // Then
    expect(taken.gateways).toBe(gateways);

    expect(() => {
      taken.handleGateways(gateways);
    }).toThrow('second gateway handler');

    expect(() => {
      listening.handleGateways(gateways);
    }).toThrow(ServerAlreadyListeningError);

    await Loopback.close(listening);
  });

  it('accepts a callback without a hostname', async () => {
    // Given
    const sut = new BunHttpServer(handlers);

    // When
    await new Promise<void>((resolve) => {
      sut.listen(0, () => {
        resolve();
      });
    });

    // Then
    expect(sut.listening).toBe(true);

    await Loopback.close(sut);
  });

  it('stops listening on close and emits "close"', async () => {
    // Given
    const sut = new BunHttpServer(handlers);
    const onClose = jest.fn();

    sut.on('close', onClose);
    await Loopback.listen(sut);

    // When
    await Loopback.close(sut);

    // Then
    expect(sut.listening).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('calls back at once when closed without listening', async () => {
    await expect(Loopback.close(new BunHttpServer(handlers))).resolves.toBeUndefined();
  });

  it('emits "error" when asked to listen again and keeps serving', async () => {
    // Given
    const sut = new BunHttpServer(handlers);

    await Loopback.listen(sut);

    const port = Loopback.readPort(sut);

    // When
    const failure = Loopback.listen(sut);

    // Then
    await expect(failure).rejects.toThrow(ServerAlreadyListeningError);
    expect(Loopback.readPort(sut)).toBe(port);

    await Loopback.close(sut);
  });

  it('emits "error" when the port is taken', async () => {
    // Given
    const first = new BunHttpServer(handlers);
    const second = new BunHttpServer(handlers);

    await Loopback.listen(first);

    // When
    const failure = Loopback.listen(second, Loopback.readPort(first));

    // Then
    await expect(failure).rejects.toThrow(/in use/);
    expect(second.listening).toBe(false);

    await Loopback.close(first);
  });
});
