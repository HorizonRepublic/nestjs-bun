import { promisify } from 'node:util';

import {
  Body,
  Controller,
  Get,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';

import type { BunHttpRequest } from '@nestjs-bun/platform';

import { SignedInGuard } from './signed-in.guard.ts';
import { isUser } from './users.ts';

interface Credentials {
  readonly name: string;
  readonly password: string;
}

@Controller()
export class LoginController {
  @Post('login')
  async login(
    @Body() { name, password }: Credentials,
    @Req() request: BunHttpRequest,
  ) {
    if (!(await isUser(name, password))) throw new UnauthorizedException();

    await promisify(request.session.regenerate.bind(request.session))();
    request.session.user = name;

    return { name };
  }

  @Get('me')
  @UseGuards(SignedInGuard)
  whoami(@Req() { session }: BunHttpRequest) {
    return { user: session.user };
  }

  @Post('logout')
  async logout(@Req() { session }: BunHttpRequest) {
    await promisify(session.destroy.bind(session))();
  }
}
