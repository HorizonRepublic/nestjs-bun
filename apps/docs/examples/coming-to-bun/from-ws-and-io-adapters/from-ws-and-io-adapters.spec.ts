import type { INestApplication, Type, WebSocketAdapter } from '@nestjs/common';
import { Module } from '@nestjs/common';
import type { AbstractHttpAdapter } from '@nestjs/core';
import { NestFactory } from '@nestjs/core';
import { ExpressAdapter } from '@nestjs/platform-express';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { WsAdapter } from '@nestjs/platform-ws';
import { WebSocketGateway } from '@nestjs/websockets';

import { io } from 'socket.io-client';

import { BunAdapter } from '@nestjs-bun/platform';
import { BunIoAdapter } from '@nestjs-bun/platform-socket.io';
import { BunWsAdapter } from '@nestjs-bun/platform-ws';

import { RunningApp } from '../../support/running-app.ts';
import { RunningExample } from '../../support/running-example.ts';
import { CatsGateway } from './cats.gateway.ts';
import { CatsGateway as SocketIoGateway } from './socket-io/cats.gateway.ts';

const folder = 'coming-to-bun/from-ws-and-io-adapters';
const known = 'https://app.example.com';
const foreign = 'https://evil.example';

const serve = async (
  gateway: Type,
  http: AbstractHttpAdapter,
  build: (app: INestApplication) => WebSocketAdapter,
): Promise<RunningApp> => {
  @Module({ providers: [gateway] })
  class TestModule {}

  const options = { logger: false, abortOnError: false } as const;
  const app = await NestFactory.create(TestModule, http, options);

  app.useWebSocketAdapter(build(app));

  return RunningApp.start(app);
};

const onNode = async (gateway: Type): Promise<RunningApp> =>
  serve(gateway, new ExpressAdapter(), (app) => new WsAdapter(app));

const onBun = async (gateway: Type): Promise<RunningApp> =>
  serve(gateway, new BunAdapter(), (app) => new BunWsAdapter(app));

const connect = async (
  url: string,
  origin: string,
): Promise<'open' | 'refused'> => {
  const { promise, resolve } = Promise.withResolvers<'open' | 'refused'>();
  const socket = new WebSocket(url.replace('http', 'ws'), {
    headers: { Origin: origin },
  });

  socket.addEventListener('open', () => {
    resolve('open');
    socket.close();
  });

  socket.addEventListener('error', () => {
    resolve('refused');
  });

  return promise;
};

const feedByWs = async (url: string): Promise<unknown> => {
  const { promise, resolve } = Promise.withResolvers<unknown>();
  const socket = new WebSocket(url.replace('http', 'ws'));

  socket.addEventListener('open', () => {
    socket.send(JSON.stringify({ event: 'feed', data: 'Tom' }));
  });

  socket.addEventListener('message', ({ data }) => {
    resolve(JSON.parse(String(data)));
    socket.close();
  });

  return promise;
};

const connectByIo = async (
  url: string,
  origin: string,
): Promise<'open' | 'refused'> => {
  const { promise, resolve } = Promise.withResolvers<'open' | 'refused'>();
  const extraHeaders = { Origin: origin };
  const socket = io(url, {
    transports: ['websocket'],
    reconnection: false,
    extraHeaders,
  });

  socket.once('connect', () => {
    resolve('open');
  });

  socket.once('connect_error', () => {
    resolve('refused');
  });

  const outcome = await promise;

  socket.disconnect();

  return outcome;
};

describe('Coming to Bun / From WsAdapter and IoAdapter', () => {
  it.each(['ws/on-any-port.ts', 'main.ts'])(
    'answers the same message with %s',
    async (main) => {
      await using app = await RunningExample.start(`${folder}/${main}`);

      expect(await feedByWs(`${app.url}/cats`)).toEqual({
        event: 'fed',
        data: 'Tom',
      });
    },
  );

  it('lets in the pages that are listed', async () => {
    await using app = await RunningExample.start(`${folder}/main.ts`);

    expect(await connect(`${app.url}/cats`, known)).toBe('open');
    expect(await connect(`${app.url}/cats`, foreign)).toBe('refused');
  });

  it('refuses pages of other hosts, which WsAdapter lets in', async () => {
    await using node = await onNode(CatsGateway);
    await using bun = await onBun(CatsGateway);

    expect(await connect(`${node.url}/cats`, foreign)).toBe('open');
    expect(await connect(`${bun.url}/cats`, foreign)).toBe('refused');
  });

  it.each(['cors', 'perMessageDeflate'])(
    'refuses the option %s of a gateway',
    async (option) => {
      @WebSocketGateway({ path: '/cats', [option]: true })
      class OptionGateway {}

      // oxlint-disable-next-line typescript/await-thenable -- a promise for the test runner
      await expect(onBun(OptionGateway)).rejects.toThrow(
        `The gateway option "${option}" is not supported by BunWsAdapter`,
      );
    },
  );

  it('serves Socket.IO to the pages in cors, over both transports', async () => {
    await using app = await RunningExample.start(`${folder}/socket-io/main.ts`);

    const poll = `${app.url}/socket.io/?EIO=4&transport=polling`;

    expect(await connectByIo(app.url, known)).toBe('open');
    expect(await connectByIo(app.url, foreign)).toBe('refused');
    expect((await fetch(poll, { headers: { Origin: known } })).status).toBe(200);
    expect((await fetch(poll, { headers: { Origin: foreign } })).status).toBe(
      403,
    );
    expect((await fetch(`${app.url}/socket.io/socket.io.js`)).status).toBe(404);
  });

  it('refuses a WebSocket that IoAdapter lets past cors', async () => {
    await using node = await serve(
      SocketIoGateway,
      new ExpressAdapter(),
      (app) => new IoAdapter(app),
    );

    expect(await connectByIo(node.url, foreign)).toBe('open');
  });

  it.each(['allowEIO3', 'serveClient'])(
    'refuses the option %s of Socket.IO',
    async (option) => {
      @WebSocketGateway({ [option]: true })
      class OptionGateway {}

      // oxlint-disable-next-line typescript/await-thenable -- a promise for the test runner
      await expect(
        serve(OptionGateway, new BunAdapter(), (app) => new BunIoAdapter(app)),
      ).rejects.toThrow(
        `The gateway option "${option}" is not supported by BunIoAdapter`,
      );
    },
  );
});
