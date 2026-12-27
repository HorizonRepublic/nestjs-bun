import { Controller, Module, Post, Session } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';
import { BunIoAdapter } from '@nestjs-bun/platform-socket.io';

import { readSession } from './session.ts';
import { UsersGateway } from './users.gateway.ts';
import type { UserSession } from './users.gateway.ts';

@Controller('sign-in')
class SignInController {
  @Post()
  signIn(@Session() session: UserSession) {
    session.user = 'Ann';
  }
}

@Module({ controllers: [SignInController], providers: [UsersGateway] })
class AppModule {}

const app = await NestFactory.create(AppModule, new BunAdapter());

// #region use
app.use(readSession);
app.useWebSocketAdapter(new BunIoAdapter(app));
// #endregion
await app.listen(3000);
