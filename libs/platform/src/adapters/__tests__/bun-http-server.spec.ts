import { ServerAlreadyListeningError } from '../../errors/server-already-listening.error.ts';
import { Loopback } from '../../testing/loopback.ts';
import type { BunServeHandlers } from '../../types/http-server.ts';
import { BunHttpServer } from '../bun-http-server.ts';

const handlers: BunServeHandlers = {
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

    const port = sut.address()?.port;

    // When
    const failure = Loopback.listen(sut);

    // Then
    await expect(failure).rejects.toThrow(ServerAlreadyListeningError);
    expect(sut.address()?.port).toBe(port);

    await Loopback.close(sut);
  });

  it('emits "error" when the port is taken', async () => {
    // Given
    const first = new BunHttpServer(handlers);
    const second = new BunHttpServer(handlers);

    await Loopback.listen(first);

    // When
    const failure = Loopback.listen(second, first.address()?.port ?? 0);

    // Then
    await expect(failure).rejects.toThrow(/in use/);
    expect(second.listening).toBe(false);

    await Loopback.close(first);
  });
});
