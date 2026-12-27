import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

import { RunningApp } from '../../support/running-app.ts';
import { RunningExample } from '../../support/running-example.ts';
import { WsClient, shakeHands } from '../support/ws-client.ts';
import { SessionWsAdapter } from './session-ws.adapter.ts';
import { AppModule } from './sign-out/app.module.ts';
import { CatsGateway } from './sign-out/cats.gateway.ts';

const Cookie = 'session=a1b2c3';

describe('WebSockets / Authentication', () => {
  it('checks a client in the options of the gateway', async () => {
    await using app = await RunningExample.start(
      'websockets/authentication/simple/main.ts',
    );

    expect((await shakeHands(`${app.url}/cats`)).status).toBe(401);
    expect((await shakeHands(`${app.url}/cats`, { Cookie })).status).toBe(101);

    const refused = await shakeHands(`${app.url}/callback`);

    expect(refused.status).toBe(401);
    expect(await refused.text()).toBe('Sign in first');
    expect((await shakeHands(`${app.url}/callback`, { Cookie })).status).toBe(
      101,
    );
  });

  it('checks a client with a provider, page by page', async () => {
    await using app = await RunningExample.start(
      'websockets/authentication/origins/main.ts',
    );
    const ask = async (headers: Record<string, string>): Promise<number> =>
      (await shakeHands(`${app.url}/cats`, headers)).status;

    expect(await ask({})).toBe(401);
    expect(await ask({ Cookie: 'session=guess' })).toBe(401);
    expect(await ask({ Cookie })).toBe(101);
    expect(await ask({ Cookie, Origin: 'https://app.example.com' })).toBe(101);
    expect(await ask({ Cookie, Origin: 'http://localhost:5173' })).toBe(101);
    expect(
      await ask({ Cookie, Origin: 'https://app.example.com.evil.example' }),
    ).toBe(403);
  });

  it('gives the user of the request to the handlers', async () => {
    await using app = await RunningExample.start(
      'websockets/authentication/main.ts',
    );
    await using client = await WsClient.connect(`${app.url}/cats`, {
      headers: { Cookie },
    });

    expect(await client.ask('whoami')).toEqual({ event: 'user', data: 'Ann' });
  });

  it('reads the session of express-session, and leaves it as it is', async () => {
    await using app = await RunningExample.start(
      'websockets/authentication/express-session/main.ts',
      { SESSION_SECRET: 'some secret' },
    );
    const login = await app.fetch('/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'tom', password: 'purr-purr-purr' }),
    });
    const [signed = ''] = login.headers.getSetCookie()[0]?.split(';') ?? [];
    const url = `${app.url}/cats`;

    expect((await shakeHands(url)).status).toBe(401);
    expect((await shakeHands(url, { Cookie: `${signed}x` })).status).toBe(401);

    const accepted = await shakeHands(url, { Cookie: signed });

    expect(accepted.status).toBe(101);
    expect(accepted.headers.getSetCookie()).toEqual([]);

    await using client = await WsClient.connect(url, {
      headers: { Cookie: signed },
    });

    expect(await client.ask('whoami')).toEqual({ event: 'user', data: 'tom' });

    await app.fetch('/logout', { method: 'POST', headers: { Cookie: signed } });
    expect((await shakeHands(url, { Cookie: signed })).status).toBe(401);
  });

  it('closes the connections of a user who signs out', async () => {
    const nest = await NestFactory.create(AppModule, new BunAdapter(), {
      logger: false,
    });

    nest.useWebSocketAdapter(new SessionWsAdapter(nest));

    await using app = await RunningApp.start(nest);
    await using client = await WsClient.connect(`${app.url}/cats`, {
      headers: { Cookie },
    });

    const closing = client.waitForClose();

    nest.get(CatsGateway).signOut('Bob');
    expect(await Promise.race([closing, Bun.sleep(50)])).toBeUndefined();

    nest.get(CatsGateway).signOut('Ann');

    expect(await client.waitForClose()).toBe(4001);
  });
});
