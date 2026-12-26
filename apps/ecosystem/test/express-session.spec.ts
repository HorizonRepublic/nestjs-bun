import { Body, Controller, Get, Module, Post, Redirect, Req } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';

import session from 'express-session';
import type { Session, SessionData } from 'express-session';

import { Meeting } from './testing/meeting.ts';
import { TestApp } from './testing/test-app.ts';
import { TestBrowser } from './testing/test-browser.ts';

interface UserRequest {
  readonly session: Session & { user?: string };
}

// A store on the network answers later, and the answer has to wait for it
class SlowStore extends session.MemoryStore {
  public override set(id: string, data: SessionData, done?: (error?: unknown) => void): void {
    setTimeout(() => {
      super.set(id, data, done);
    }, 5);
  }
}

let meeting = new Meeting();

@Controller()
class LoginController {
  @Post('visit')
  @Redirect('/me')
  public visit(@Req() request: UserRequest): void {
    request.session.user = 'guest';
  }

  @Post('login')
  public async login(@Req() request: UserRequest, @Body('name') name: string): Promise<object> {
    await meeting.join();

    const { promise, resolve, reject } = Promise.withResolvers<void>();

    request.session.regenerate((error: unknown) => {
      if (error) reject(error);
      else resolve();
    });

    await promise;
    request.session.user = name;

    return { name };
  }

  @Get('me')
  public tell(@Req() { session: { user } }: UserRequest): object {
    return { user: user ?? null };
  }

  @Post('logout')
  public logout(@Req() { session: current }: UserRequest): Promise<void> {
    const { promise, resolve, reject } = Promise.withResolvers<void>();

    current.destroy((error: unknown) => {
      if (error) reject(error);
      else resolve();
    });

    return promise;
  }
}

@Module({ controllers: [LoginController] })
class LoginModule {}

describe.each(TestApp.adapters)('express-session on %s', (_name, createAdapter) => {
  let app: INestApplication;
  let origin: string;

  const askWith = async (cookie: string): Promise<unknown> =>
    (await fetch(`${origin}/me`, { headers: { cookie } })).json();

  beforeAll(async () => {
    app = await TestApp.start(LoginModule, createAdapter(), (created) => {
      created.use(
        session({
          secret: 'some secret',
          resave: false,
          saveUninitialized: false,
          store: new SlowStore(),
        }),
      );
    });

    origin = await app.getUrl();
  });

  beforeEach(() => {
    meeting = new Meeting();
  });

  afterAll(async () => {
    await app.close();
  });

  it('has saved the session when a redirect ends', async () => {
    // Given
    const browser = new TestBrowser(origin);

    // When
    const response = await browser.post('/visit');

    // Then
    expect([response.status, response.headers.get('location')]).toEqual([302, '/me']);
    expect(await askWith(browser.cookie)).toEqual({ user: 'guest' });
  });

  it('gives a new id at login, and the old one is worth nothing', async () => {
    // Given
    const browser = new TestBrowser(origin);

    await browser.post('/visit');

    const before = browser.cookie;

    // When
    await browser.post('/login', { name: 'ann' });

    // Then
    expect(await askWith(browser.cookie)).toEqual({ user: 'ann' });
    expect(await askWith(before)).toEqual({ user: null });
  });

  it('ends the session at logout', async () => {
    // Given
    const browser = new TestBrowser(origin);

    await browser.post('/login', { name: 'ann' });
    expect(await askWith(browser.cookie)).toEqual({ user: 'ann' });

    // When
    await browser.post('/logout');

    // Then
    expect(await askWith(browser.cookie)).toEqual({ user: null });
  });

  it('keeps the users of requests that run at once apart', async () => {
    // Given
    const names = Array.from({ length: 20 }, (_, index) => `user-${index}`);
    const browsers = names.map(() => new TestBrowser(origin));

    meeting = new Meeting(names.length);

    // When
    await Promise.all(
      browsers.map((browser, index) => browser.post('/login', { name: names[index] })),
    );

    const answers = await Promise.all(browsers.map(({ cookie }) => askWith(cookie)));

    // Then
    expect(answers).toEqual(names.map((user) => ({ user })));
  });
});
