import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Controller, Get, Module, Req } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { UnsupportedFeatureError } from '../src/errors/unsupported-feature.error.ts';
import type { BunAdapterOptions, BunHttpRequest, NestBunApplication } from '../src/index.ts';
import { BunAdapter } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';

@Controller()
class ClientController {
  @Get()
  public show(@Req() { ip, hostname }: BunHttpRequest): object {
    return { ip: ip ?? null, hostname };
  }
}

@Module({ controllers: [ClientController] })
class ClientModule {}

const createApp = (options?: BunAdapterOptions): Promise<NestBunApplication> =>
  NestFactory.create<NestBunApplication>(ClientModule, new BunAdapter(options), {
    logger: false,
    abortOnError: false,
  });

const findSocket = (): string => join(tmpdir(), `${Bun.randomUUIDv7()}.sock`);

describe('app.listen() on BunAdapter', () => {
  let app: NestBunApplication;

  beforeEach(async () => {
    app = await createApp();
  });

  afterEach(async () => {
    await app.close();
  });

  it.each([
    ['a path', (socket: string): string => socket],
    ['an object', (socket: string): object => ({ path: socket })],
  ])('listens on a Unix socket given as %s, and removes it', async (_kind, build) => {
    // Given
    const socket = findSocket();

    // When
    await app.listen(build(socket));

    const response = await fetch('http://cats.example/', { unix: socket });
    const answer: unknown = await response.json();
    const url = await app.getUrl();

    await app.close();

    // Then
    expect(answer).toEqual({ ip: null, hostname: 'cats.example' });
    expect(url).toBe(`http+unix://${encodeURIComponent(socket)}`);
    expect(existsSync(socket)).toBe(false);
  });

  it.each([
    [true, '10.1.2.3'],
    ['loopback', null],
  ])('with trustProxy: %p takes %p for a client behind a Unix socket', async (trustProxy, ip) => {
    // Given
    const socket = findSocket();
    const sut = await createApp({ trustProxy });

    await sut.listen(socket);

    // When
    const response = await fetch('http://cats.example/', {
      unix: socket,
      headers: { 'x-forwarded-for': '10.1.2.3' },
    });

    // Then
    expect(await response.json()).toMatchObject({ ip });

    await sut.close();
  });

  it('listens as an object says', async () => {
    // When
    await app.listen({ port: '0', host: Loopback.host, backlog: 10 });

    // Then
    expect(await app.getUrl()).toStartWith(`http://${Loopback.host}:`);
  });

  it.each([
    [{ port: 0, host: Loopback.host, path: '' }],
    [{ host: Loopback.host, path: '' }],
    [{ port: 0, host: Loopback.host, path: '/tmp/unused.sock' }],
    [{ port: 0, host: Loopback.host, readableAll: undefined }],
  ])('listens on the host and port of %j', async (target) => {
    // When
    await app.listen(target);

    // Then
    expect(await app.getUrl()).toStartWith(`http://${Loopback.host}:`);
  });

  it('listens on any free port without a target, as a configuration may leave it', async () => {
    // Given
    const server = app.getHttpServer();

    // When
    // @ts-expect-error -- from code without types
    await app.listen(null);

    // Then
    expect(Loopback.readPort(server)).toBeGreaterThan(0);
  });

  it('answers IPv6 alone with ipv6Only', async () => {
    // Given
    await app.listen({ port: 0, host: '::', ipv6Only: true });

    const port = Loopback.readPort(app.getHttpServer());

    // When
    const [six, four] = await Promise.allSettled([
      fetch(`http://[::1]:${port}/`),
      fetch(`http://127.0.0.1:${port}/`),
    ]);

    // Then
    expect([six.status, four.status]).toEqual(['fulfilled', 'rejected']);
  });

  it('shares a port with reusePort alone', async () => {
    // Given
    const other = await createApp();
    const stranger = await createApp();

    await app.listen({ port: 0, host: Loopback.host, reusePort: true });

    const port = Loopback.readPort(app.getHttpServer());

    // When
    await other.listen({ port, host: Loopback.host, reusePort: true });

    const refusal = stranger.listen(port, Loopback.host);

    // Then
    await expect(refusal).rejects.toHaveProperty('code', 'EADDRINUSE');
    await other.close();
    await stranger.close();
  });

  it('refuses a socket another server listens on', async () => {
    // Given
    const socket = findSocket();
    const other = await createApp();

    await app.listen(socket);

    // When / Then
    await expect(other.listen(socket)).rejects.toHaveProperty('code', 'EADDRINUSE');
    await other.close();
  });

  it.each([['abc'], [''], [' '], [{ port: 0, readableAll: true }]])(
    'refuses %j',
    async (target) => {
      await expect(app.listen(target)).rejects.toBeInstanceOf(UnsupportedFeatureError);
    },
  );

  it('refuses a port out of range', async () => {
    await expect(app.listen({ port: 70_000 })).rejects.toBeInstanceOf(RangeError);
  });
});
