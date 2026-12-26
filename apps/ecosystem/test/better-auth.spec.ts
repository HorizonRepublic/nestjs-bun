import { Body, Controller, Get, HttpStatus, Module, Post } from '@nestjs/common';
import type { INestApplication, Type } from '@nestjs/common';

import { AllowAnonymous, AuthModule, Session } from '@thallesp/nestjs-better-auth';
import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';

import { TestApp } from './testing/test-app.ts';

const user = { name: 'Ann', email: 'ann@example.test', password: 'password of Ann' };

@Controller()
class ProfileController {
  @Get('profile')
  public show(@Session() session: { user: { email: string } }): object {
    return { email: session.user.email };
  }

  @Post('echo')
  @AllowAnonymous()
  public echo(@Body() body: object): object {
    return body;
  }
}

const createModule = (): Type => {
  const auth = betterAuth({
    secret: 'a secret for tests that is long enough',
    database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    emailAndPassword: { enabled: true },
    baseURL: { allowedHosts: ['127.0.0.1:*'] },
    telemetry: { enabled: false },
    logger: { disabled: true },
    advanced: { disableOriginCheck: false }, // The package skips the check in tests
  });

  @Module({ imports: [AuthModule.forRoot({ auth })], controllers: [ProfileController] })
  class ProfileModule {}

  return ProfileModule;
};

describe.each(TestApp.adapters)('better-auth on %s', (_name, createAdapter) => {
  let app: INestApplication;
  let origin: string;
  let cookie: string;

  beforeAll(async () => {
    app = await TestApp.start(createModule(), createAdapter(), undefined, { bodyParser: false });
    origin = await app.getUrl();

    const response = await TestApp.post(app, '/api/auth/sign-up/email', user, { origin });

    cookie = response.headers
      .getSetCookie()
      .map((line) => line.split(';')[0])
      .join('; ');
  });

  afterAll(async () => {
    await app.close();
  });

  it('lets in the session of the cookie, and nobody else', async () => {
    // When
    const known = await TestApp.get(app, '/profile', { cookie });
    const unknown = await TestApp.get(app, '/profile');

    // Then
    expect(await known.json()).toEqual({ email: user.email });
    expect(unknown.status).toBe(HttpStatus.UNAUTHORIZED);
  });

  it('refuses a wrong password', async () => {
    // When
    const response = await TestApp.post(
      app,
      '/api/auth/sign-in/email',
      { email: user.email, password: 'a wrong password' },
      { origin },
    );

    // Then
    expect(response.status).toBe(HttpStatus.UNAUTHORIZED);
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it('refuses a page of another site', async () => {
    // When
    const response = await TestApp.post(
      app,
      '/api/auth/sign-out',
      {},
      { cookie, origin: 'https://other.example' },
    );

    // Then
    expect(response.status).toBe(HttpStatus.FORBIDDEN);
  });

  it('leaves the bodies of other routes to the application', async () => {
    // When
    const response = await TestApp.post(app, '/echo', { text: 'hello' });

    // Then
    expect(await response.json()).toEqual({ text: 'hello' });
  });

  it('ends a session', async () => {
    // When
    const response = await TestApp.post(app, '/api/auth/sign-out', {}, { cookie, origin });

    // Then
    expect(response.status).toBe(HttpStatus.OK);
    expect((await TestApp.get(app, '/profile', { cookie })).status).toBe(HttpStatus.UNAUTHORIZED);
  });
});
