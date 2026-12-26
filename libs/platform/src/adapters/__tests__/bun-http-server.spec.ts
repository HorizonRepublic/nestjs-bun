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
      sut.keepAliveTimeout = -1;
    }).toThrow('keepAliveTimeout');
  });

  it.each<[string, (sut: BunHttpServer) => void, [idle: number, body: number]]>([
    [
      'a time that Bun cannot count, for connections and for bodies',
      (sut): void => {
        Object.assign(sut, { keepAliveTimeout: 620_000, requestTimeout: 300_000 });
      },
      [0, 255_000],
    ],
    [
      'setTimeout() for both',
      (sut): void => {
        sut.setTimeout(60_000);
      },
      [60_000, 60_000],
    ],
    [
      'a timeout of 0 for none',
      (sut): void => {
        sut.timeout = 0;
      },
      [0, 0],
    ],
    [
      'a longer headersTimeout',
      (sut): void => {
        Object.assign(sut, { keepAliveTimeout: 61_000, headersTimeout: 65_000 });
      },
      [65_000, 60_000],
    ],
    [
      'a shorter headersTimeout, which counts for less',
      (sut): void => {
        Object.assign(sut, { keepAliveTimeout: 61_000, headersTimeout: 5000 });
      },
      [61_000, 60_000],
    ],
  ])('takes %s', (_what, act, expected) => {
    // Given
    const sut = new BunHttpServer({ ...handlers, limits: new TimeLimits() });

    // When
    act(sut);

    // Then
    expect([sut.keepAliveTimeout, sut.requestTimeout]).toEqual(expected);
    expect([sut.timeout, sut.headersTimeout]).toEqual([sut.keepAliveTimeout, sut.keepAliveTimeout]);
  });

  it('refuses limits that Bun does not have, but for none', () => {
    // Given
    const sut = new BunHttpServer(handlers);

    // Then
    expect(() => Object.assign(sut, { maxConnections: 100 })).toThrow('maxConnections');
    expect(() => Object.assign(sut, { maxRequestsPerSocket: 10 })).toThrow('maxRequestsPerSocket');
    expect(() => sut.setTimeout(1000, () => undefined)).toThrow('callback');

    Object.assign(sut, { maxConnections: Infinity, maxRequestsPerSocket: 0 });
    expect([sut.maxConnections, sut.maxRequestsPerSocket]).toEqual([undefined, 0]);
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
