import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';
import { BunWsAdapter } from '@nestjs-bun/platform-ws';

import { RunningApp } from '../../support/running-app.ts';
import { RunningExample } from '../../support/running-example.ts';
import { useNestCopy } from '../support/nest-copy.ts';
import { WsClient } from '../support/ws-client.ts';
import { useCommands } from './message-parser.ts';

await useNestCopy();

const { AppModule } = await import('./app.module.ts');

const start = async (
  useAdapter: (app: Awaited<ReturnType<typeof NestFactory.create>>) => void = (
    app,
  ) => {
    app.useWebSocketAdapter(new BunWsAdapter(app));
  },
): Promise<RunningApp> => {
  const app = await NestFactory.create(AppModule, new BunAdapter(), {
    logger: false,
  });

  useAdapter(app);

  return RunningApp.start(app);
};

describe('WebSockets / Gateways', () => {
  it('answers with one event, with several, or with an error', async () => {
    await using app = await start();
    await using client = await WsClient.connect(`${app.url}/cats`);

    expect(await client.ask('find', 'Mia')).toEqual({
      event: 'cat',
      data: { name: 'Mia', breed: 'Siamese' },
    });
    expect(await client.ask('list')).toEqual({ event: 'cat', data: 'Tom' });
    expect(await client.next()).toEqual({ event: 'cat', data: 'Mia' });
    expect(await client.ask('find', 'Rex')).toEqual({
      event: 'exception',
      data: {
        status: 'error',
        message: 'No such cat',
        cause: { pattern: 'find', data: 'Rex' },
      },
    });
    expect(await client.ask('whoami')).toEqual({
      event: 'ip',
      data: '127.0.0.1',
    });
  });

  it('ignores what is no event, and an event without a handler', async () => {
    await using app = await start();
    await using client = await WsClient.connect(`${app.url}/cats`);

    client.sendText('meow');
    client.send('unknown');

    expect(await client.ask('find', 'Tom')).toMatchObject({ event: 'cat' });
  });

  it('serves a gateway on a port of its own', async () => {
    // Its port is opened first, so it is the one that the example tells
    await using app = await RunningExample.start(
      'websockets/gateways/own-port/main.ts',
    );
    await using client = await WsClient.connect(
      `${app.url}/dogs`.replace('localhost', '127.0.0.1'),
    );

    expect(await client.ask('bark')).toEqual({ event: 'bark', data: 'Woof' });
    expect((await fetch(`http://127.0.0.1:${app.port}/dogs`)).status).toBe(426);
  });

  it('reads a format of the application', async () => {
    await using app = await start(useCommands);
    await using client = await WsClient.connect(`${app.url}/cats`);

    client.sendText('find Mia');

    expect(await client.next()).toMatchObject({ data: { breed: 'Siamese' } });
  });
});
