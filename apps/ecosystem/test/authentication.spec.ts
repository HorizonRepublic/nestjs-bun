import {
  AuthenticationContext,
  AuthenticationModule,
  AuthenticationRegistry,
  CurrentUser,
  Public,
  SessionCookieProvider,
  SignInService,
} from '@nestjs/authentication';
import type { SessionRecord } from '@nestjs/authentication';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Injectable,
  Module,
  Post,
} from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';

import { Meeting } from './testing/meeting.ts';
import { TestApp } from './testing/test-app.ts';
import { TestBrowser } from './testing/test-browser.ts';

interface NamedUser {
  readonly name: string;
}

let meeting = new Meeting();

@Injectable()
class SessionAuth extends SessionCookieProvider<NamedUser> {
  constructor(registry: AuthenticationRegistry) {
    super();
    registry.registerProvider(this);
  }

  protected validate({ userId }: SessionRecord): NamedUser {
    return { name: userId };
  }
}

@Controller()
class AccountController {
  constructor(
    private readonly signInService: SignInService,
    private readonly context: AuthenticationContext,
  ) {}

  @Public()
  @Post('sign-in')
  @HttpCode(HttpStatus.NO_CONTENT)
  public async signIn(@Body('name') name: string): Promise<void> {
    await this.signInService.signIn(name);
  }

  @Post('sign-out')
  @HttpCode(HttpStatus.NO_CONTENT)
  public async signOut(): Promise<void> {
    await this.signInService.signOut();
  }

  @Get('me')
  public async tell(@CurrentUser() user: NamedUser): Promise<object> {
    await meeting.join();

    return { user, sameInContext: Object.is(this.context.user, user) };
  }
}

@Module({
  imports: [AuthenticationModule.forRoot({ session: {} })],
  controllers: [AccountController],
  providers: [SessionAuth],
})
class AccountModule {}

describe.each(TestApp.adapters)('@nestjs/authentication on %s', (_name, createAdapter) => {
  let app: INestApplication;
  let origin: string;

  beforeAll(async () => {
    app = await TestApp.start(AccountModule, createAdapter());
    origin = await app.getUrl();
  });

  beforeEach(() => {
    meeting = new Meeting();
  });

  afterAll(async () => {
    await app.close();
  });

  it('signs in with a cookie that the guard takes', async () => {
    // Given
    const browser = new TestBrowser(origin);

    // When
    const response = await browser.post('/sign-in', { name: 'ann' });

    // Then
    expect(response.headers.getSetCookie()).toEqual([
      expect.stringMatching(/^__Host-sid=[^;]+;.*HttpOnly/i),
    ]);

    expect(await (await browser.ask('/me')).json()).toEqual({
      user: { name: 'ann' },
      sameInContext: true,
    });
  });

  it('refuses a request without a session, and one after the end of it', async () => {
    // Given
    const browser = new TestBrowser(origin);

    await browser.post('/sign-in', { name: 'ann' });

    const { cookie } = browser;

    expect((await browser.ask('/me')).status).toBe(HttpStatus.OK);

    // When
    await browser.post('/sign-out');

    // Then
    expect(browser.cookie).toBe('');
    expect((await browser.ask('/me')).status).toBe(HttpStatus.UNAUTHORIZED);

    const stolen = await fetch(`${origin}/me`, { headers: { cookie } });

    expect(stolen.status).toBe(HttpStatus.UNAUTHORIZED);
  });

  it('refuses to sign in from a page of another origin', async () => {
    // When
    const statuses = await Promise.all(
      ['https://evil.example', origin].map(async (page) => {
        const response = await TestApp.post(app, '/sign-in', { name: 'ann' }, { origin: page });

        return response.status;
      }),
    );

    // Then
    expect(statuses).toEqual([HttpStatus.FORBIDDEN, HttpStatus.NO_CONTENT]);
  });

  it('keeps the users of requests that run at once apart', async () => {
    // Given
    const names = Array.from({ length: 20 }, (_, index) => `user-${index}`);
    const browsers = names.map(() => new TestBrowser(origin));

    await Promise.all(
      browsers.map((browser, index) => browser.post('/sign-in', { name: names[index] })),
    );

    meeting = new Meeting(names.length);

    // When
    const answers = await Promise.all(
      browsers.map(async (browser) => (await browser.ask('/me')).json()),
    );

    // Then
    expect(answers).toEqual(names.map((name) => ({ user: { name }, sameInContext: true })));
  });
});
