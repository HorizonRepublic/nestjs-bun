import type { NestExpressApplication } from '@nestjs/platform-express';
import { ExpressAdapter } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';

import type { NestBunApplication } from '@nestjs-bun/platform';
import { BunIoAdapter } from '@nestjs-bun/platform-socket.io';
import { BunWsAdapter } from '@nestjs-bun/platform-ws';

import { RunningApp } from '../../support/running-app.ts';
import { CatsGateway } from '../from-ws-and-io-adapters/cats.gateway.ts';
import { AppModule } from './app.module.ts';
import { createAdapter, setUp } from './setup.ts';

const createOnExpress = async (): Promise<NestExpressApplication> => {
  const module = await Test.createTestingModule({
    imports: [AppModule],
    providers: [CatsGateway],
  }).compile();

  return module.createNestApplication(new ExpressAdapter(), { logger: false });
};

const sendForm = async (app: RunningApp): Promise<unknown> => {
  const body = new URLSearchParams({ 'owner[name]': 'Ann' });

  return (await app.fetch('/cats', { method: 'POST', body })).json();
};

describe('Coming to Bun / From Express: tests and going back', () => {
  it('sets a test up as main.ts does', async () => {
    const builder = Test.createTestingModule({ imports: [AppModule] });
    const module = await builder.compile();
    const app = module.createNestApplication<NestBunApplication>(createAdapter());

    setUp(app);
    await app.init();

    const response = await app.inject({
      method: 'POST',
      url: '/cats',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'owner[name]=Ann',
    });

    expect(response.json()).toEqual({ owner: { name: 'Ann' } });
    await app.close();
  });

  it('flattens forms on Express when the line of the parser stays', async () => {
    const app = await createOnExpress();

    app.useBodyParser('urlencoded', Object({ parser: () => ({}) }));

    await using left = await RunningApp.start(app);
    await using removed = await RunningApp.start(await createOnExpress());

    expect(await sendForm(left)).toEqual({ 'owner[name]': 'Ann' });
    expect(await sendForm(removed)).toEqual({ owner: { name: 'Ann' } });
  });

  it.each([BunIoAdapter, BunWsAdapter])(
    'needs another adapter for gateways than %p',
    async (Adapter) => {
      const app = await createOnExpress();

      app.useWebSocketAdapter(new Adapter(app));

      await expect(app.listen(0)).rejects.toThrow('needs an application on');
      await app.close();
    },
  );
});
