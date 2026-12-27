import { Controller, Get, Module, Res } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';
import type { BunHttpResponse } from '@nestjs-bun/platform';

import { RunningApp } from '../../support/running-app.ts';
import { RunningExample } from '../../support/running-example.ts';

const { REDIS_URL: redisUrl = '' } = process.env;
const https = { 'X-Forwarded-Proto': 'https' };

const login = async (
  app: RunningExample,
  headers: Record<string, string> = {},
  password = 'purr-purr-purr',
): Promise<Response> =>
  app.fetch('/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ name: 'tom', password }),
  });

const readCookie = ({ headers }: Response): string =>
  headers.getSetCookie()[0]?.split(';')[0] ?? '';

describe('HTTP / Cookies and sessions', () => {
  let app: RunningExample;

  const whoami = async (Cookie: string): Promise<unknown> =>
    (await app.fetch('/me', { headers: { Cookie } })).json();

  beforeAll(async () => {
    app = await RunningExample.start('http/cookies-and-sessions/main.ts', {
      SESSION_SECRET: 'some secret',
    });
  });

  afterAll(async () => {
    await app[Symbol.asyncDispose]();
  });

  it('sets a cookie, and reads it', async () => {
    const saved = await app.fetch('/preferences/dark', { method: 'PUT' });
    const read = await app.fetch('/preferences', {
      headers: { Cookie: readCookie(saved) },
    });

    expect(saved.headers.getSetCookie()).toEqual([
      expect.stringMatching(
        /^theme=dark; Max-Age=2592000; Expires=.+; Path=\/; SameSite=Lax$/,
      ),
    ]);

    expect(await read.json()).toEqual({ theme: 'dark' });
    expect(await (await app.fetch('/preferences')).json()).toEqual({
      theme: 'light',
    });
  });

  it('keeps a user signed in until the logout', async () => {
    const response = await login(app);
    const cookie = readCookie(response);

    expect(response.headers.getSetCookie()[0]).toEndWith(
      '; Path=/; HttpOnly; SameSite=Lax',
    );
    expect(await whoami(cookie)).toEqual({ user: 'tom' });

    await app.fetch('/logout', { method: 'POST', headers: { Cookie: cookie } });
    expect(await whoami(cookie)).toEqual({
      message: 'Unauthorized',
      statusCode: 401,
    });
  });

  it('gives a new session at each login', async () => {
    const before = readCookie(await login(app));
    const after = readCookie(await login(app, { Cookie: before }));

    expect(after).not.toBe(before);
    expect(await whoami(before)).toEqual({
      message: 'Unauthorized',
      statusCode: 401,
    });
    expect(await whoami(after)).toEqual({ user: 'tom' });
  });

  it('gives no session for a wrong password', async () => {
    const response = await login(app, {}, 'meow');

    expect(response.status).toBe(401);
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  describe.skipIf(redisUrl === '')('with Redis', () => {
    it('keeps sessions in Redis, and its cookie for HTTPS', async () => {
      const env = { SESSION_SECRET: 'some secret', REDIS_URL: redisUrl };

      await using first = await RunningExample.start(
        'http/cookies-and-sessions/production.ts',
        env,
      );
      await using second = await RunningExample.start(
        'http/cookies-and-sessions/production.ts',
        env,
      );

      const response = await login(first, https);
      const headers = { ...https, Cookie: readCookie(response) };

      expect(response.headers.getSetCookie()[0]).toContain(
        '; HttpOnly; Secure; SameSite=Lax',
      );
      expect(await (await second.fetch('/me', { headers })).json()).toEqual({
        user: 'tom',
      });
      expect((await login(first)).headers.getSetCookie()).toEqual([]);
    });
  });

  it('refuses a name that would break the header, and signs only with cookie-parser', async () => {
    @Controller()
    class BadController {
      @Get('name')
      name(@Res({ passthrough: true }) response: BunHttpResponse) {
        response.cookie('a b', 'x');
      }

      @Get('signed')
      sign(@Res({ passthrough: true }) response: BunHttpResponse) {
        response.cookie('a', 'b', { signed: true });
      }
    }

    @Module({ controllers: [BadController] })
    class BadModule {}

    await using bad = await RunningApp.start(
      await NestFactory.create(BadModule, new BunAdapter(), {
        logger: false,
        cookies: { secret: 'some secret' },
      }),
    );

    expect((await bad.fetch('/name')).status).toBe(500);
    expect((await bad.fetch('/signed')).status).toBe(500);
  });
});
