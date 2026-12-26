import { Controller, Get, Injectable, Module, Req, UseGuards } from '@nestjs/common';
import { AuthGuard, PassportModule, PassportStrategy } from '@nestjs/passport';

import { ExtractJwt, Strategy } from 'passport-jwt';

import { BenchCredentials } from './bench-credentials.ts';
import type { BenchApp } from './types/bench-app.ts';

@Injectable()
class TokenStrategy extends PassportStrategy(Strategy) {
  public constructor() {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKey: BenchCredentials.secret,
    });
  }

  public validate({ sub }: { sub: string }): object {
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
  imports: [PassportModule],
  controllers: [ProfileController],
  providers: [TokenStrategy],
})
class ProfileModule {}

export const app: BenchApp = { module: ProfileModule };
