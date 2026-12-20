import { ServerAlreadyListeningError } from '../../errors/server-already-listening.error.ts';
import type { BunServeHandlers } from '../../types/http-server.ts';
import { BunHttpServer } from '../bun-http-server.ts';

const handlers: BunServeHandlers = {
  buildRoutes: () => ({}),
  fetch: () => Promise.resolve(new Response('fallback')),
};

const listen = (server: BunHttpServer, port: number): Promise<void> =>
  new Promise((resolve, reject) => {
    server.once('error', reject);

    server.listen(port, '127.0.0.1', () => {
      resolve();
    });
  });

const close = (server: BunHttpServer): Promise<void> =>
  new Promise((resolve) => {
    server.close(() => {
      resolve();
    });
  });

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
    await listen(sut, 0);

    // Then
    const address = sut.address();

    expect(sut.listening).toBe(true);
    expect(address).toMatchObject({ address: '127.0.0.1', family: 'IPv4' });
    expect(await (await fetch(`http://127.0.0.1:${address?.port}/`)).text()).toBe('fallback');

    await close(sut);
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

    await close(sut);
  });

  it('stops listening on close and emits "close"', async () => {
    // Given
    const sut = new BunHttpServer(handlers);
    const onClose = jest.fn();

    sut.on('close', onClose);
    await listen(sut, 0);

    // When
    await close(sut);

    // Then
    expect(sut.listening).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('calls back at once when closed without listening', async () => {
    await expect(close(new BunHttpServer(handlers))).resolves.toBeUndefined();
  });

  it('emits "error" when asked to listen again and keeps serving', async () => {
    // Given
    const sut = new BunHttpServer(handlers);

    await listen(sut, 0);

    const port = sut.address()?.port;

    // When
    const failure = listen(sut, 0);

    // Then
    await expect(failure).rejects.toThrow(ServerAlreadyListeningError);
    expect(sut.address()?.port).toBe(port);

    await close(sut);
  });

  it('emits "error" when the port is taken', async () => {
    // Given
    const first = new BunHttpServer(handlers);
    const second = new BunHttpServer(handlers);

    await listen(first, 0);

    // When
    const failure = listen(second, first.address()?.port ?? 0);

    // Then
    await expect(failure).rejects.toThrow(/in use/);
    expect(second.listening).toBe(false);

    await close(first);
  });
});
