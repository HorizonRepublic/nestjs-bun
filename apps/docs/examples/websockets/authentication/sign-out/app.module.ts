import { Module } from '@nestjs/common';

import { SessionsService } from '../sessions.service.ts';
import { CatsGateway } from './cats.gateway.ts';

@Module({ providers: [CatsGateway, SessionsService] })
export class AppModule {}
