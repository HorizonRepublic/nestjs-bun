// oxlint-disable-next-line no-restricted-imports -- the page is about this server
import { Server } from 'node:http';

import { Logger } from '@nestjs/common';

import { RunningExample } from '../../support/running-example.ts';

// As the HTTP API of AWS sends it
const buildEvent = (method: string, path: string, body?: string): object => ({
  version: '2.0',
  rawPath: path,
  rawQueryString: '',
  headers: { host: 'cats.example.com', 'content-type': 'application/json' },
  requestContext: { http: { method, path, sourceIp: '203.0.113.7' } },
  body,
  isBase64Encoded: false,
});

describe('Recipes / Another server in front', () => {
  beforeAll(() => {
    Logger.overrideLogger(false);
  });

  it('answers from a function', async () => {
    const { handler } = await import('./lambda.ts');
    const found = await handler(buildEvent('GET', '/cats/Tom'), {});
    const created = await handler(
      buildEvent('POST', '/cats', '{"name":"Mia"}'),
      {},
    );

    expect(found).toMatchObject({
      statusCode: 200,
      body: '{"name":"Tom","breed":"Maine Coon"}',
    });
    expect(created).toMatchObject({ statusCode: 201, body: '{"name":"Mia"}' });
  });

  it('answers for two applications on one port', async () => {
    await using app = await RunningExample.start(
      'recipes/another-server-in-front/two-applications.ts',
    );

    expect(await (await app.fetch('/shop/cats/Tom')).json()).toMatchObject({
      name: 'Tom',
    });
    expect(await (await app.fetch('/admin/stats')).json()).toEqual({ cats: 2 });
    expect((await app.fetch('/stats')).status).toBe(404);
  });

  it('answers behind a server of node:http', async () => {
    const listen = Reflect.get(Server.prototype, 'listen');
    const listening = Promise.withResolvers<Server>();

    const spy = jest
      .spyOn(Server.prototype, 'listen')
      .mockImplementation(function listenAnywhere(this: Server) {
        return Reflect.apply(listen, this, [
          0,
          '127.0.0.1',
          (): void => {
            listening.resolve(this);
          },
        ]);
      });

    await import('./node-server.ts');

    const server = await listening.promise;
    const { port } = Object(server.address());
    const response = await fetch(`http://127.0.0.1:${port}/cats/Tom`);

    expect(spy).toHaveBeenCalledWith(3000);
    expect(response.headers.get('content-length')).toBeNull();
    expect(await response.json()).toEqual({ name: 'Tom', breed: 'Maine Coon' });

    spy.mockRestore();
    server.close();
  });
});
