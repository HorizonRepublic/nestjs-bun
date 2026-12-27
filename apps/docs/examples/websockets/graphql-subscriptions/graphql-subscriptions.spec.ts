import { NestFactory } from '@nestjs/core';

import { createClient } from 'graphql-ws';

import { BunAdapter } from '@nestjs-bun/platform';
import { BunWsAdapter } from '@nestjs-bun/platform-ws';

import { RunningApp } from '../../support/running-app.ts';
import { RunningExample } from '../../support/running-example.ts';
import { shakeHands } from '../support/ws-client.ts';
import { AppModule } from './users/app.module.ts';

const addCat = async (url: string): Promise<unknown> => {
  const response = await fetch(`${url}/graphql`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: 'mutation { addCat(name: "Leo") }' }),
  });

  return response.json();
};

const waitForCat = async (url: string): Promise<unknown> => {
  const client = createClient({
    url: `${url.replace('http', 'ws')}/graphql`,
    retryAttempts: 0,
  });

  const cats = client.iterate({ query: 'subscription { catAdded }' });
  const seen: unknown[] = [];

  void cats.next().then(({ value }) => seen.push(value));

  // Nobody tells when the subscription has begun
  // oxlint-disable-next-line no-await-in-loop -- asks until then
  while (seen.length === 0) await addCat(url);

  await client.dispose();

  return seen[0];
};

describe('WebSockets / GraphQL subscriptions', () => {
  it.each([
    'websockets/graphql-subscriptions/main.ts',
    'websockets/graphql-subscriptions/socket-io/main.ts',
  ])('send a new cat from %s', async (main) => {
    await using app = await RunningExample.start(main);

    expect(await waitForCat(app.url)).toEqual({ data: { catAdded: 'Leo' } });
    expect(
      (await shakeHands(`${app.url}/graphql`, { Origin: 'https://evil.example' }))
        .status,
    ).toBe(403);
  });

  it('let in only who has a session', async () => {
    const nest = await NestFactory.create(AppModule, new BunAdapter(), {
      logger: false,
    });

    nest.useWebSocketAdapter(new BunWsAdapter(nest));

    await using app = await RunningApp.start(nest);

    expect((await shakeHands(`${app.url}/graphql`)).status).toBe(401);
    expect(
      (await shakeHands(`${app.url}/graphql`, { Cookie: 'session=a1b2c3' }))
        .status,
    ).toBe(101);
  });
});
