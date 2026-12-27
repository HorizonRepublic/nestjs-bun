import { io } from 'socket.io-client';
import type { ManagerOptions, Socket, SocketOptions } from 'socket.io-client';

import { RunningExample } from '../../support/running-example.ts';
import { runClient } from '../support/run-client.ts';
import { WsClient } from '../support/ws-client.ts';

// CI has one; without it only that test is left out
const { REDIS_URL = '' } = process.env;

const connect = (
  url: string,
  options: Partial<ManagerOptions & SocketOptions> = {},
): Socket & Disposable => {
  const socket = io(url, { forceNew: true, reconnection: false, ...options });

  return Object.assign(socket, {
    [Symbol.dispose]: () => {
      socket.disconnect();
    },
  });
};

const waitFor = (socket: Socket, event: string): Promise<unknown> =>
  new Promise((resolve) => {
    socket.once(event, resolve);
  });

describe('WebSockets / Socket.IO', () => {
  it('acknowledges a message', async () => {
    await using app = await RunningExample.start('websockets/socket-io/main.ts');

    expect(await runClient('websockets/socket-io/client.ts', app.port)).toBe(
      '{\n  name: "Mia",\n  breed: "Siamese",\n}',
    );
  });

  it('checks the page and the user', async () => {
    await using app = await RunningExample.start(
      'websockets/socket-io/users/main.ts',
    );
    const Cookie = 'session=a1b2c3';

    using ann = connect(app.url, { extraHeaders: { Cookie } });
    using stranger = connect(app.url);
    const refusal = waitFor(stranger, 'connect_error');

    expect(await ann.emitWithAck('whoami')).toEqual({ name: 'Ann' });
    expect(await refusal).toHaveProperty('message', 'Sign in first');

    const ask = async (Origin: string): Promise<Response> =>
      app.fetch('/socket.io/?EIO=4&transport=polling', {
        headers: { Cookie, Origin },
      });

    const allowed = await ask('https://app.example.com');

    expect(allowed.status).toBe(200);
    expect(allowed.headers.get('access-control-allow-credentials')).toBe('true');
    expect((await ask('https://evil.example')).status).toBe(403);
  });

  it('reads the session that a controller has filled', async () => {
    await using app = await RunningExample.start(
      'websockets/socket-io/sessions/main.ts',
      {
        SESSION_SECRET: Bun.randomUUIDv7(),
      },
    );

    const { headers } = await app.fetch('/sign-in', { method: 'POST' });
    const Cookie = headers.getSetCookie()[0]?.split(';')[0] ?? '';

    using ann = connect(app.url, { extraHeaders: { Cookie } });
    using stranger = connect(app.url);

    expect(await ann.emitWithAck('whoami')).toBe('Ann');
    expect(await stranger.emitWithAck('whoami')).toBe('nobody');
  });

  it('serves plain WebSocket next to it', async () => {
    await using app = await RunningExample.start(
      'websockets/socket-io/both/main.ts',
    );
    await using cat = await WsClient.connect(`${app.url}/cats`);

    expect(await cat.ask('call')).toEqual({ event: 'answer', data: 'Meow' });

    for (const transport of ['websocket', 'polling']) {
      using dog = connect(`${app.url}/dogs`, { transports: [transport] });
      const answer = waitFor(dog, 'answer');

      dog.emit('call');

      // oxlint-disable-next-line no-await-in-loop -- one after the other
      expect(await answer).toBe('Woof');
    }
  });

  describe.skipIf(REDIS_URL === '')('with Redis', () => {
    it('reaches a room in another process', async () => {
      await using one = await RunningExample.start(
        'websockets/socket-io/redis/main.ts',
      );
      await using other = await RunningExample.start(
        'websockets/socket-io/redis/main.ts',
      );

      using here = connect(one.url, { transports: ['websocket'] });
      using there = connect(other.url, { transports: ['websocket'] });
      const heard: unknown[] = [];

      there.on('follower', (name) => heard.push(name));
      await there.emitWithAck('follow', 'Tom');

      // The package subscribes after the start, and tells nobody when it is done
      // oxlint-disable-next-line no-await-in-loop -- asks until then
      while (heard.length === 0) await here.emitWithAck('follow', 'Tom');

      expect(heard[0]).toBe('Tom');
    });
  });
});
