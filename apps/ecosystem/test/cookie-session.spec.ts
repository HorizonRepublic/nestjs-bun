import { Controller, Get, Module, Param, Post, Req } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';

import cookieSession from 'cookie-session';

import { Meeting } from './testing/meeting.ts';
import { TestApp } from './testing/test-app.ts';
import { TestBrowser } from './testing/test-browser.ts';

interface VisitRequest {
  session: { visits?: number; name?: string } | null;
}

let meeting = new Meeting();

@Controller()
class VisitController {
  @Post('visits')
  public visit(@Req() { session }: VisitRequest): object {
    const visits = (session?.visits ?? 0) + 1;

    if (session !== null) session.visits = visits;

    return { visits };
  }

  @Post('names/:name')
  public async rename(@Req() request: VisitRequest, @Param('name') name: string): Promise<void> {
    await meeting.join();
    if (request.session !== null) request.session.name = name;
  }

  @Get('name')
  public tell(@Req() { session }: VisitRequest): object {
    return { name: session?.name ?? null };
  }

  @Post('logout')
  public logout(@Req() request: VisitRequest): void {
    request.session = null;
  }
}

@Module({ controllers: [VisitController] })
class VisitModule {}

describe.each(TestApp.adapters)('cookie-session on %s', (_name, createAdapter) => {
  let app: INestApplication;
  let origin: string;

  beforeAll(async () => {
    app = await TestApp.start(VisitModule, createAdapter(), (created) => {
      created.use(cookieSession({ name: 'visitor', keys: ['some key'] }));
    });

    origin = await app.getUrl();
  });

  beforeEach(() => {
    meeting = new Meeting();
  });

  afterAll(async () => {
    await app.close();
  });

  it('keeps a session in the cookies of the answer', async () => {
    // Given
    const browser = new TestBrowser(origin);

    // When
    const first = await browser.post('/visits');
    const second = await browser.post('/visits');

    // Then
    expect(first.headers.getSetCookie()).toEqual([
      expect.stringMatching(/^visitor=[^;]+; path=\/; httponly$/),
      expect.stringMatching(/^visitor\.sig=[^;]+; path=\/; httponly$/),
    ]);

    expect([await first.json(), await second.json()]).toEqual([{ visits: 1 }, { visits: 2 }]);
  });

  it('clears the cookie at logout', async () => {
    // Given
    const browser = new TestBrowser(origin);

    await browser.post('/visits');
    expect(browser.cookie).toContain('visitor=');

    // When
    await browser.post('/logout');

    // Then
    expect(browser.cookie).not.toContain('visitor=');
    expect(await (await browser.post('/visits')).json()).toEqual({ visits: 1 });
  });

  it('starts anew when somebody has changed the cookie', async () => {
    // Given
    const browser = new TestBrowser(origin);

    await browser.post('/visits');

    const forged = browser.cookie.replace(/visitor=[^;]+/, `visitor=${btoa('{"visits":41}')}`);

    // When
    const response = await fetch(`${origin}/visits`, {
      method: 'POST',
      headers: { cookie: forged },
    });

    // Then
    expect(await response.json()).toEqual({ visits: 1 });
  });

  it('gives requests that run at once a session each', async () => {
    // Given
    const names = Array.from({ length: 20 }, (_, index) => `user-${index}`);
    const browsers = names.map(() => new TestBrowser(origin));

    meeting = new Meeting(names.length);

    // When
    await Promise.all(browsers.map((browser, index) => browser.post(`/names/${names[index]}`)));

    const answers = await Promise.all(
      browsers.map(async (browser) => (await browser.ask('/name')).json()),
    );

    // Then
    expect(answers).toEqual(names.map((name) => ({ name })));
  });
});
