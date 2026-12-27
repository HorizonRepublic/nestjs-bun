import { Module } from '@nestjs/common';

import { CatsGateway } from './cats.gateway.ts';
import { SessionsService } from './sessions.service.ts';

@Module({ providers: [CatsGateway, SessionsService] })
export class AppModule {}
