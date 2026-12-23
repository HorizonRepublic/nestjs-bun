import {
  Controller,
  HttpStatus,
  Injectable,
  Module,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { AuthGuard, PassportModule, PassportStrategy } from '@nestjs/passport';

import { Strategy } from 'passport-local';

import { TestApp } from './testing/test-app.ts';

@Injectable()
class LocalStrategy extends PassportStrategy(Strategy) {
  public validate(name: string, password: string): object {
    if (password !== 'right') throw new UnauthorizedException();

    return { name };
  }
}

@Controller()
class LoginController {
  @Post('login')
  @UseGuards(AuthGuard('local'))
  public login(@Req() request: { user: object }): object {
    return request.user;
  }
}

@Module({
  imports: [PassportModule],
  controllers: [LoginController],
  providers: [LocalStrategy],
})
class LoginModule {}

describe.each(TestApp.adapters)('Passport on %s', (_name, createAdapter) => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await TestApp.start(LoginModule, createAdapter());
  });

  afterAll(async () => {
    await app.close();
  });

  it('gives the handler the user of the strategy', async () => {
    // When
    const response = await TestApp.post(app, '/login', { username: 'ann', password: 'right' });

    // Then
    expect(response.status).toBe(HttpStatus.CREATED);
    expect(await response.json()).toEqual({ name: 'ann' });
  });

  it.each([{ username: 'ann', password: 'wrong' }, {}])('refuses %j', async (body) => {
    expect((await TestApp.post(app, '/login', body)).status).toBe(HttpStatus.UNAUTHORIZED);
  });
});
