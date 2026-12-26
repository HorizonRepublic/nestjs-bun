import { Controller, Get, HttpStatus, Injectable, Module, Req, UseGuards } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { AuthGuard, PassportModule, PassportStrategy } from '@nestjs/passport';

import { ExtractJwt, Strategy } from 'passport-jwt';

import { Crowd } from './testing/crowd.ts';
import { TestApp } from './testing/test-app.ts';

interface TokenPayload {
  readonly sub: string;
}

const secret = 'secret of the test';
const crowd = new Crowd();

@Injectable()
class TokenStrategy extends PassportStrategy(Strategy) {
  constructor() {
    super({ jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(), secretOrKey: secret });
  }

  public async validate({ sub }: TokenPayload): Promise<object> {
    await crowd.gather();

    return { name: sub };
  }
}

@Controller()
class ProfileController {
  @Get('profile')
  @UseGuards(AuthGuard('jwt'))
  public show(@Req() request: { user: object }): object {
    return request.user;
  }
}

@Module({
  imports: [PassportModule, JwtModule.register({ secret, signOptions: { expiresIn: '1h' } })],
  controllers: [ProfileController],
  providers: [TokenStrategy],
})
class ProfileModule {}

describe.each(TestApp.adapters)('@nestjs/jwt with passport-jwt on %s', (_name, createAdapter) => {
  let app: INestApplication;
  let tokens: JwtService;

  const askWith = async (token: string): Promise<Response> =>
    TestApp.get(app, '/profile', { authorization: `Bearer ${token}` });

  beforeAll(async () => {
    app = await TestApp.start(ProfileModule, createAdapter());
    tokens = app.get(JwtService);
  });

  afterAll(async () => {
    await app.close();
  });

  it('gives each of the requests at once the user of its token', async () => {
    // When
    const answers = await crowd.send(async (index) => {
      const response = await askWith(await tokens.signAsync({ sub: `user ${index}` }));

      return response.json();
    });

    // Then
    expect(answers).toEqual(answers.map((_, index) => ({ name: `user ${index}` })));
  });

  it.each([
    ['is old', { expiresIn: -1 }],
    ['has another signature', { secret: 'another secret' }],
  ])('refuses a token that %s', async (_reason, options) => {
    // When
    const response = await askWith(await tokens.signAsync({ sub: 'Ann' }, options));

    // Then
    expect(response.status).toBe(HttpStatus.UNAUTHORIZED);
  });

  it('refuses a request without a token', async () => {
    expect((await TestApp.get(app, '/profile')).status).toBe(HttpStatus.UNAUTHORIZED);
  });
});
