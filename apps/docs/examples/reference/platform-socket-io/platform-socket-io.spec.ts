import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { io } from 'socket.io-client';

import { BunAdapter } from '@nestjs-bun/platform';
import { BunIoAdapter, GatewayPortError } from '@nestjs-bun/platform-socket.io';
import type { BunIoAdapterOptions } from '@nestjs-bun/platform-socket.io';

import { RunningExample } from '../../support/running-example.ts';

@Module({})
class EmptyModule {}

const create = (options?: BunIoAdapterOptions): BunIoAdapter =>
  new BunIoAdapter(undefined, options);
const poll = '/socket.io/?EIO=4&transport=polling';

describe('Reference / platform-socket.io', () => {
  it('shows a gateway that works', async () => {
    await using example = await RunningExample.start(
      'reference/platform-socket-io/main.ts',
    );

    const socket = io(example.url, { transports: ['websocket'] });

    expect(await socket.emitWithAck('follow', 'Tom')).toBe('You follow Tom');

    const meow = Promise.withResolvers<unknown>();

    socket.on('meow', meow.resolve);
    socket.emit('feed', 'Tom');
    expect(await meow.promise).toBe('Tom');

    const refused = Promise.withResolvers<unknown>();

    socket.on('exception', refused.resolve);
    socket.emit('follow', 'the id of another client');
    expect(await refused.promise).toMatchObject({
      cause: { pattern: 'follow' },
    });
    socket.close();
  });

  it('tells the defaults of a gateway, and lets in only pages that are listed', async () => {
    await using example = await RunningExample.start(
      'reference/platform-socket-io/main.ts',
    );

    const text = await (await example.fetch(poll)).text();

    expect(JSON.parse(text.slice(1))).toEqual({
      sid: expect.any(String),
      upgrades: ['websocket'],
      pingInterval: 25_000,
      pingTimeout: 20_000,
      maxPayload: 1_000_000,
    });

    const ask = async (origin: string): Promise<number> =>
      (await example.fetch(poll, { headers: { origin } })).status;

    expect(await ask('https://cats.example.com')).toBe(200);
    expect(await ask('https://evil.example')).toBe(403);
  });

  it.each<[BunIoAdapterOptions, string]>([
    [{ maxSendBufferSize: 0 }, 'a number above 0, up to 2147483647'],
    [{ stalledTimeout: 500 }, 'milliseconds from 1000, or 0'],
    [Object({ cors: true }), 'it is an option of the gateway'],
    [Object({ allowedOrigins: '*' }), 'set "cors" of the gateway'],
  ])('stops the start for %j', (options, message) => {
    expect(() => create(options)).toThrow(message);
  });

  it.each([
    [{ allowEIO3: true }, 'clients need version 3 or newer'],
    [{ serveClient: true }, 'serve the client with your pages'],
    [{ httpCompression: true }, 'not supported by BunIoAdapter'],
    [
      { perMessageDeflate: { concurrencyLimit: 1 } },
      'perMessageDeflate.concurrencyLimit',
    ],
    [{ cors: { preflightContinue: true } }, 'cors.preflightContinue'],
    [{ transports: ['webtransport'] }, 'a list of "polling" and "websocket"'],
    [{ pingInterval: 0 }, 'a number above 0'],
  ])('refuses the option %j of a gateway', (options, message) => {
    expect(() => create().createIOServer(undefined, Object(options))).toThrow(
      message,
    );
  });

  it('refuses a second server on a path, and a port that is taken', async () => {
    const app = await NestFactory.create(EmptyModule, new BunAdapter(), {
      logger: false,
    });
    const adapter = new BunIoAdapter(app);
    const taken = Bun.serve({ port: 0, fetch: () => new Response() });

    adapter.createIOServer(0);
    expect(() => adapter.createIOServer(0)).toThrow(
      'Two Socket.IO servers on the path',
    );
    expect(() => adapter.createIOServer(Number(taken.port))).toThrow(
      GatewayPortError,
    );

    await taken.stop(true);
    await app.close();
  });
});
