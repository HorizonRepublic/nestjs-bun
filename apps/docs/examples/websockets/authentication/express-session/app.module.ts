import { Module } from '@nestjs/common';

import { LoginController } from '../../../http/cookies-and-sessions/login.controller.ts';
import { CatsGateway } from './cats.gateway.ts';

@Module({ controllers: [LoginController], providers: [CatsGateway] })
export class AppModule {}
